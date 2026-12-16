import { initEnv } from "./plugins/env.js";
import { createApp } from "./app.js";
import { runMigrations } from "./db/migrate.js";
import { closePool } from "./db/client.js";
import { runStartupTasks } from "./tasks/index.js";
import { Indexer } from "./indexer/indexer.js";
import { JobProcessor } from "./indexer/job-processor.js";
import { ProgramSignaturePoller } from "./events/signature-poller.js";
import { ProgramSignatureBackfiller } from "./events/signature-backfiller.js";
import { TransactionProcessor } from "./events/transaction-processor.js";
import { ProgramLogSubscriber } from "./events/log-subscriber.js";
import { createNosanaClient, type NosanaNetwork, type PartialClientConfig } from "@nosana/kit";
import { createKeyPairSignerFromBytes } from "@solana/kit";
import { cron } from "@elysiajs/cron";
import { StatsService } from "./modules/stats/index.js";
import JobCleanerService from "./services/job-cleaner.service.js";
import JobStatsHourlyRepository from "./repositories/job-stats-hourly.repository.js";
import logger from "./logger.js";
import { getAppMode, shouldRunApi, shouldRunIndexer, shouldRunCron } from "./config/mode.js";
import { createMetrics } from "./metrics/index.js";
import { backfillFailureCauses } from "./tasks/backfill-failure-causes.js";

initEnv();

const mode = getAppMode();
logger.info({ mode }, "Starting in mode");

await runMigrations();

if (shouldRunCron(mode)) {
  // runStartupTasks() only runs when mode is "cron" or "all",
  // avoiding the race condition from multiple instances executing
  // the same unguarded check-then-insert. Either remove the startup
  // tasks all together or implement a distributed lock
  await runStartupTasks();
}

// Create NosanaClient when needed (all modes except api)
let nosanaClient: ReturnType<typeof createNosanaClient> | null = null;

if (shouldRunIndexer(mode) || shouldRunCron(mode)) {
  const config: PartialClientConfig = {
    solana: {
      priorityFees: { type: "fixed", microLamports: 50 },
    },
  };

  if (process.env.SOLANA_RPC) {
    config.solana!.rpcEndpoint = process.env.SOLANA_RPC;
  }

  if (process.env.SOLANA_WS) {
    config.solana!.wsEndpoint = process.env.SOLANA_WS;
  }

  nosanaClient = createNosanaClient(
    (process.env.SOLANA_NETWORK || "mainnet") as NosanaNetwork,
    config,
  );
}

// JobProcessor — only in cron mode (indexer mode gets it via Indexer)
let jobProcessor: JobProcessor | null = null;
if (shouldRunCron(mode) && !shouldRunIndexer(mode) && nosanaClient) {
  jobProcessor = new JobProcessor(nosanaClient);
}

// Create StatsService in all/api/cron modes
// API mode: pass null (only reads from DB)
// cron/all modes: pass the client for refreshStats
let statsService: StatsService | null = null;

if (shouldRunApi(mode) || shouldRunCron(mode)) {
  statsService = new StatsService(nosanaClient);
}

// Create JobCleanerService only in all/cron modes
let jobCleanerService: JobCleanerService | null = null;

if (shouldRunCron(mode) && nosanaClient) {
  if (process.env.CLEAN_ADMIN_PRIVATE_KEY) {
    try {
      const keyBytes = new Uint8Array(JSON.parse(process.env.CLEAN_ADMIN_PRIVATE_KEY));
      const adminSigner = await createKeyPairSignerFromBytes(keyBytes);
      jobCleanerService = new JobCleanerService(nosanaClient, adminSigner);
      logger.info({ adminAddress: adminSigner.address }, "Job cleaner enabled");
    } catch (error) {
      logger.error({ err: error }, "Failed to initialize job cleaner");
    }
  } else {
    logger.warn("CLEAN_ADMIN_PRIVATE_KEY is not set; job cleaner is disabled");
  }
}

const metrics = createMetrics(mode, statsService);

// Indexer (WebSocket monitor) — only in all/indexer modes, with metrics wired in
let indexer: Indexer | null = null;
if (shouldRunIndexer(mode) && nosanaClient) {
  indexer = new Indexer(nosanaClient, metrics.indexer);
}

// Program logs subscription — low-latency signature ingestion. Lives in cron
// mode alongside the poll/backfill/processor so the whole event pipeline is
// self-contained in one mode (the cron poll is its reliable backstop).
let programLogSubscriber: ProgramLogSubscriber | null = null;
if (shouldRunCron(mode) && nosanaClient) {
  programLogSubscriber = new ProgramLogSubscriber(nosanaClient, { metrics: metrics.events });
}

// Resolve the processor for cron jobs (either from Indexer or standalone)
const processor = indexer?.jobProcessor ?? jobProcessor;

// Create the app — full routes in api/all modes, bare app otherwise
const app = shouldRunApi(mode)
  ? createApp({ statsService: statsService ?? undefined })
  : createApp();

// Mount HTTP metrics plugin before routes so all traffic is captured
if (shouldRunApi(mode) && metrics.http) {
  app.use(metrics.http.plugin);
}

// Mount /metrics endpoint
app.use(metrics.mountRoute);

// Health endpoint is always present
app.get("/health", () => {
  if (indexer) {
    const health = indexer.healthStatus;
    const timeSinceLastActivity = Date.now() - health.lastActivity.getTime();

    return {
      status: health.isRunning ? "healthy" : "unhealthy",
      timestamp: new Date().toISOString(),
      mode,
      indexer: {
        isRunning: health.isRunning,
        lastActivity: health.lastActivity.toISOString(),
        startTime: health.startTime?.toISOString() || null,
        uptime: health.uptime / 1000,
        timeSinceLastActivity,
      },
    };
  }

  // api and cron modes — no indexer, always healthy (liveness = process is up)
  return {
    status: "healthy",
    timestamp: new Date().toISOString(),
    mode,
  };
});

// All cron jobs: only in all/cron modes
const wrapCron =
  metrics.cron?.wrap ??
  ((opts: {
    name: string;
    pattern: string;
    run: (...args: unknown[]) => unknown;
    [k: string]: unknown;
  }) => opts);

if (shouldRunCron(mode) && processor) {
  const proc = processor;
  app
    .use(
      cron(
        wrapCron({
          name: "jobs-gpa",
          pattern: "*/5 * * * *",
          protect: true,
          async run() {
            logger.info("Running Jobs GPA and Markets GPA");
            try {
              await proc.jobsGPA();
              logger.info("Jobs GPA completed successfully");
              await proc.marketsGPA();
              logger.info("Markets GPA completed successfully");
            } catch (error) {
              logger.error({ err: error }, "Jobs GPA or Markets GPA failed");
            }
          },
        }),
      ),
    )
    .use(
      cron(
        wrapCron({
          name: "job-processing",
          pattern: "*/2 * * * *",
          protect: true,
          async run() {
            logger.info("Running Job Processing");
            try {
              await proc.processJobs();
              logger.info("Job Processing completed successfully");
            } catch (error) {
              logger.error({ err: error }, "Job Processing failed");
            }
          },
        }),
      ),
    );
}

// Program-level event indexing: ingest program tx signatures (go-forward poll
// + historical backfill), then decode them into job events. Cron mode only.
// Every minute by default; the scenario stack runs it every few seconds
// (EVENT_PIPELINE_CRON) so events are indexed without minute-long waits.
const eventPipelinePattern = process.env.EVENT_PIPELINE_CRON ?? "* * * * *";
if (shouldRunCron(mode) && nosanaClient) {
  const signaturePoller = new ProgramSignaturePoller(nosanaClient, { metrics: metrics.events });
  const signatureBackfiller = new ProgramSignatureBackfiller(nosanaClient, {
    metrics: metrics.events,
  });
  const transactionProcessor = new TransactionProcessor(nosanaClient, { metrics: metrics.events });
  app
    .use(
      cron(
        wrapCron({
          name: "program-signatures-poll",
          pattern: eventPipelinePattern,
          protect: true,
          async run() {
            try {
              await signaturePoller.poll();
            } catch (error) {
              logger.error({ err: error }, "Program signature poll failed");
            }
          },
        }),
      ),
    )
    .use(
      cron(
        wrapCron({
          name: "program-signatures-backfill",
          pattern: eventPipelinePattern,
          protect: true,
          async run() {
            try {
              await signatureBackfiller.backfill();
            } catch (error) {
              logger.error({ err: error }, "Program signature backfill failed");
            }
          },
        }),
      ),
    )
    .use(
      cron(
        wrapCron({
          name: "process-transactions",
          pattern: eventPipelinePattern,
          protect: true,
          async run() {
            try {
              await transactionProcessor.process();
            } catch (error) {
              logger.error({ err: error }, "Transaction processing failed");
            }
          },
        }),
      ),
    );
}

if (shouldRunCron(mode) && statsService) {
  const svc = statsService;
  app.use(
    cron(
      wrapCron({
        name: "refresh-stats",
        pattern: "*/5 * * * *",
        protect: true,
        async run() {
          logger.info("Refreshing stats");
          try {
            await svc.refreshStats();
            logger.info("Refresh stats completed successfully");
          } catch (error) {
            logger.error({ err: error }, "Refresh stats failed");
          }
        },
      }),
    ),
  );
}

// Job time series rollup: every 5 minutes recompute the last 48 hours (running,
// finishing and late-indexed jobs change recent hours; the first run on an
// empty table builds every hour), and rebuild it all at 03:40 to correct jobs
// indexed later than that.
if (shouldRunCron(mode)) {
  const jobStatsRepo = new JobStatsHourlyRepository();
  const refreshJobStats = (name: string, pattern: string, windowHours: number | null) =>
    cron(
      wrapCron({
        name,
        pattern,
        protect: true,
        async run() {
          try {
            const hours = await jobStatsRepo.refresh(windowHours);
            logger.info({ hours, windowHours }, "Job stats hourly rollup refreshed");
          } catch (error) {
            logger.error({ err: error, windowHours }, "Job stats hourly rollup refresh failed");
          }
        },
      }),
    );
  app
    .use(refreshJobStats("refresh-job-stats-hourly", "*/5 * * * *", 48))
    .use(refreshJobStats("rebuild-job-stats-hourly", "40 3 * * *", null));
}

// Failure causes for failed jobs stored without one: those from before the columns existed, and
// any an older pod stored during a rollout. At start, not awaited since it can outlast the
// liveness probe, then daily.
if (shouldRunCron(mode)) {
  const fillFailureCauses = async () => {
    try {
      logger.info({ stored: await backfillFailureCauses() }, "Failure causes backfilled");
    } catch (error) {
      logger.error({ err: error }, "Failure cause backfill failed");
    }
  };
  void fillFailureCauses();
  app.use(
    cron(
      wrapCron({
        name: "backfill-failure-causes",
        pattern: "20 4 * * *",
        protect: true,
        run: fillFailureCauses,
      }),
    ),
  );
}

if (shouldRunCron(mode) && jobCleanerService) {
  const cleaner = jobCleanerService;
  app.use(
    cron(
      wrapCron({
        name: "job-cleaner",
        pattern: "*/5 * * * *", // every 5th minute
        protect: true,
        async run() {
          logger.info("Running Job Cleaner");
          try {
            await cleaner.cleanJobs();
            logger.info("Job Cleaner completed successfully");
          } catch (error) {
            logger.error({ err: error }, "Job Cleaner failed");
          }
        },
      }),
    ),
  );
}

app.listen(Number(process.env.PORT) || 3000);

logger.info(
  { host: app.server?.hostname, port: app.server?.port },
  "Blockchain Indexer is running",
);

// WebSocket monitoring: only in all/indexer modes
if (indexer) {
  try {
    logger.info("Starting indexer WebSocket monitoring");
    await indexer.start();
    logger.info("Indexer WebSocket monitoring started");
  } catch (error) {
    logger.error({ err: error }, "Failed to start indexer WebSocket monitoring");
    logger.info("API server will continue running");
  }
}

// Program logs subscription: low-latency signature ingestion (all/cron modes)
if (programLogSubscriber) {
  programLogSubscriber.start();
  logger.info("Program logs subscription started");
}

const SHUTDOWN_TIMEOUT_MS = 30_000;
const CRON_POLL_INTERVAL_MS = 500;

const shutdown = async () => {
  logger.info("Shutting down gracefully");

  const forceExit = setTimeout(() => {
    logger.warn("Shutdown timed out, forcing exit");
    process.exit(1);
  }, SHUTDOWN_TIMEOUT_MS);

  try {
    // Stop indexer WebSocket monitoring
    if (indexer) {
      indexer.stop();
    }
    if (programLogSubscriber) {
      programLogSubscriber.stop();
    }

    // Stop cron scheduling and wait for in-flight jobs to complete
    const crons = (app.store as Record<string, unknown>).cron as
      | Record<string, { stop: () => void; isBusy: () => boolean }>
      | undefined;

    if (crons) {
      for (const [name, job] of Object.entries(crons)) {
        job.stop();
        logger.info({ cron: name }, "Stopped cron scheduling");
      }

      const busyJobNames = () =>
        Object.entries(crons)
          .filter(([, job]) => job.isBusy())
          .map(([name]) => name);

      let busy = busyJobNames();
      while (busy.length > 0) {
        logger.info({ jobs: busy }, "Waiting for in-flight cron jobs to complete");
        await new Promise((resolve) => setTimeout(resolve, CRON_POLL_INTERVAL_MS));
        busy = busyJobNames();
      }
    }

    // Stop gauge refresh intervals
    metrics.cleanupGauges?.();

    // Stop HTTP server and close DB pool
    app.server?.stop(true);
    await closePool();
    logger.info("Shutdown complete");
  } catch (error) {
    logger.error({ err: error }, "Error during shutdown");
  } finally {
    clearTimeout(forceExit);
    process.exit(0);
  }
};

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

if (indexer) {
  indexer.onFatalError = shutdown;
}
