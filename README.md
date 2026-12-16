# Blockchain Indexer

A **Bun + Elysia** service that indexes [Nosana](https://nosana.com) job, market, and run accounts from Solana into PostgreSQL and exposes them via a REST API.

## Observability / Metrics

This service exposes Prometheus metrics on `GET /metrics` (same port as `/health`):
- Port: 3000 (default; overridden by `PORT` env var)
- Content-Type: text/plain; version=0.0.4; charset=utf-8

Constant labels on every metric:
- `service="blockchain-indexer"`
- `app_mode="<all|api|indexer|cron>"` (from `APP_MODE` env var)

### Metrics by mode

| Metric family | api | indexer | cron | all |
|---|:-:|:-:|:-:|:-:|
| `process_*`, `nodejs_*` (defaults) | ✓ | ✓ | ✓ | ✓ |
| `http_requests_total`, `http_request_duration_seconds` | ✓ | — | — | ✓ |
| `cron_runs_total{job,status}`, `cron_run_duration_seconds{job}` | — | — | ✓ | ✓ |
| `indexer_events_total{event_type}`, `indexer_event_duration_seconds{event_type}`, `indexer_event_errors_total{event_type}` | — | ✓ | — | ✓ |
| `indexer_websocket_connected`, `indexer_reconnect_attempts_total{reason}`, `indexer_last_activity_timestamp_seconds` | — | ✓ | — | ✓ |
| `job_event_signatures_ingested_total{source}`, `job_event_transactions_processed_total`, `job_events_inserted_total`, `job_event_process_errors_total`, `job_event_pending_transactions`, `job_event_logs_connected` | — | — | ✓ | ✓ |
| `nosana_stats_nos_staked`, `nosana_stats_xnos_staked`, `nosana_stats_stakers_count`, `nosana_stats_nos_price_usd`, etc. | ✓ (read) | — | ✓ (read) | ✓ (read) |

### Local scrape

```bash
curl http://localhost:3000/metrics
```

### Wiring it to Prometheus

This service is currently NOT scraped — a follow-up MR will add a ServiceMonitor / Pod annotation in `apps/platform/k8s/`.

### Recommended alerts (event pipeline)

Once scraped, add these to the monitoring config (`apps/platform/k8s/`). Job-event
metrics are only present in `cron`/`all` modes:

- **Logs subscription down** — `job_event_logs_connected == 0` for > 5m (ingestion falls back to the poll; not critical, but worth knowing).
- **Decode backlog growing** — `job_event_pending_transactions` trending up over 30m (processor not keeping up, or a stuck signature).
- **Processing errors** — `rate(job_event_process_errors_total[10m]) > 0` sustained (RPC/decoder trouble).
- **Ingestion stalled** — `rate(job_event_signatures_ingested_total[15m]) == 0` while the program is active (both logs and poll are failing).

## What it does

- **Live indexing**: Connects to Nosana via WebSocket (`monitorDetailed`) and writes job, market, and run account updates to the database as they happen on-chain. A market update whose job type carries the restricted flag also fetches the market's settings account, so `GET /markets` reports its `settingsAddress` and the NFT collection (`projectAccessKey`) a restricted market requires, both `null` for a market open to all projects.
- **Batch sync**: Runs periodic “GPA” (get program accounts) for all jobs and markets to backfill and catch up.
- **Job processing**: Fetches IPFS job definitions and results, resolves `listedAt` from chain history, and computes USD reward per hour using NOS price.
- **Program events**: Ingests every Nosana Jobs program transaction signature into `program_transactions` — live via a `logsNotifications` subscription, a periodic `getSignaturesForAddress` poll as the reliable backstop, and a historical backfill that walks the whole program history. The poll tracks its own watermark in `indexer_cursors` rather than reading the newest stored signature, so a signature the subscription lands after downtime cannot make it skip the outage window; a descent too large for one poll resumes where it stopped. A processor then decodes each transaction into `program_events`: one row per instruction with its `type` and whichever of `job_address` / `node_address` / `market_address` it references (job lifecycle — list, delist, work/pickup, extend, end/stop, finish, complete — plus node-queue and market ops), so per-job, per-node and per-market questions are plain queries. Run-bearing instructions also record `run_address` from their accounts, so a pickup whose run account has since closed still gets its job and node filled in from the other events on that run. A job's timeline is exposed at `GET /jobs/:address/events`. Every ingest path archives signatures older than the two-week decode window, so they are stored but never queued for decoding; a signature the RPC cannot serve is retried a few times and then parked as `unavailable` rather than blocking the queue behind it.
- **Daily aggregates**: Maintains `daily_earnings` (per node/market) and `daily_job_spend` (per project/market) for completed jobs.
- **Stats**: Refreshes platform stats (staking, volume, etc.) and serves spending/earning history for projects and nodes.
- **Optional job cleaner**: When configured, can clean stuck jobs using an admin signer.

The database is managed with **Drizzle** migrations. Interactive API docs are available at **`/swagger`** (Scalar UI).

---

## API routes

Base URL is the server root (e.g. `http://localhost:3000`). All job and stats endpoints are rate-limited.

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/health` | Health check and indexer status (running, last activity, uptime). |
| `GET` | `/swagger` | OpenAPI docs (Scalar). |

### Jobs (`/jobs`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/jobs` | List jobs. Query: `limit`, `offset`, `state`, `market`, `node`, `poster`, `payer`, `timeStart`, `timeEnd`, `groupBy`, `timeSeriesInterval`, etc. |
| `GET` | `/jobs/running` | Running job count per market. |
| `GET` | `/jobs/running-nodes` | Running node addresses for a market. Query: `market` (required). |
| `GET` | `/jobs/long-running` | Jobs running longer than their timeout. Query: `market`, `payer`. |
| `GET` | `/jobs/stats` | Aggregated job statistics (grouping, time series). Query: `market`, `node`, `poster`, `payer`, `timeStart`, `timeEnd`, `groupBy`, `timeSeriesInterval`, etc. |
| `GET` | `/jobs/stats/timestamps` | Job timestamps for a period. Query: `period` (seconds). |
| `GET` | `/jobs/count` | Total job count and counts per state (QUEUED, RUNNING, COMPLETED, STOPPED). Query: `market`, `node`, `project`, `payer`. |
| `POST` | `/jobs/batch` | Get multiple jobs by address. Body: `{ "addresses": string[], "limit"?: number }` (max 100 addresses; returns subset of fields, no `jobDefinition`/`jobResult`). |
| `GET` | `/jobs/:address` | Get a single job by address (full details). |
| `GET` | `/jobs/:address/events` | Decoded program-event timeline for a job, oldest first. |

### Stats (`/stats`)

| Method | Path | Description |
|--------|------|-------------|
| `GET` | `/stats` | Latest platform statistics. |
| `GET` | `/stats/price` | NOS price (USD). Query: optional `timestamp` (Unix seconds) or `date` (YYYY-MM-DD)—defaults to now; optional `maxAgeMinutes`. |
| `GET` | `/stats/spending-history` | Spending history for an address. Query: `address`, `start_date`, `end_date`, `group_by`. |
| `GET` | `/stats/earning-history` | Earning history for a node (same query shape). |
| `GET` | `/stats/daily-earnings` | Completed-job USD earnings per day, node and market. Query: `nodes` (required, 1–100 comma-separated), `markets` (optional, up to 100 comma-separated), `start_date` and `end_date` (required, `YYYY-MM-DD`, inclusive, at most 366 days). Returns `{ "results": [{ "date", "node", "market", "totalEarnedUsd" }] }` ordered by date, node, market; days without earnings are omitted. |
| `GET` | `/stats/earnings-totals` | All-time completed-job USD earnings per node. Query: `nodes` (required, 1–100 comma-separated). Returns `{ "results": [{ "node", "totalEarnedUsd" }] }`, every distinct node asked for once in the order asked, `0` for a node that has not earned. |

---

## Development

### Prerequisites

- **Bun**
- **Docker** (optional, for full stack)

### Environment

Environment variables are loaded in this order:

1. `.env` (if present)
2. `.env.${APP_ENV}` (overrides `.env`, where `APP_ENV` is e.g. `local`, `development`)

Key variables:

| Variable | Description | Default |
|----------|-------------|---------|
| `SOLANA_NETWORK` | Solana cluster (`mainnet` or `devnet`) | `mainnet` |
| `DATABASE_URL` | PostgreSQL connection string | — |
| `SOLANA_RPC` | RPC endpoint | defaults for network |
| `PORT` | Server port | `3000` |
| `CLIENT_MANAGER_URL` | Client-manager base URL; admin session tokens are verified against its `/auth/jwt/jwks.json` with issuer `<url>/auth`. Required by the admin-only `GET /jobs/network` (API mode); unset, that route answers 401 | — |

> **No env files are baked into the Docker image.** Previously `.env.prd` and `.env.dev` were
> copied into the image and tracked in git. This was removed because baking env files into images
> risks leaking secrets if credentials are ever added, couples the image to a specific environment,
> and requires rebuilding to change configuration. Instead, `SOLANA_NETWORK` defaults to `mainnet`
> in the Dockerfile and should be overridden at runtime for other environments (see
> [Deployment](#deployment) below).

For local development, the Docker Compose setup passes all variables directly. For running
outside Docker, create a `.env` file:

```bash
cp .env.development .env
```

Edit as needed — `.env` is gitignored.

### Run with Docker Compose (recommended)

Starts the indexer, Postgres, and Adminer:

```bash
docker compose -f docker/docker-compose.yml up
```

- **Indexer**: http://localhost:3003 (or `PORT` from env)
- **Adminer**: http://localhost:8084
- **Postgres**: internal

One-command restart:

```bash
./scripts/restart-docker.sh
```

### Run locally

1. Start Postgres (or use a cloud DB) and set `DATABASE_URL`.
2. Apply migrations:

   ```bash
   bun run db:migrate
   ```

3. Start the app:

   ```bash
   bun run dev
   ```

The server listens on `PORT` (default 3000). The indexer starts WebSocket monitoring on startup; cron jobs run jobs/markets GPA, job processing, and stats refresh.

By default, the application uses the `pino` logging package to produce JSON logs.
With JOSN logs we cna add structured data to each log message.
That data then gets parsed by log ingestion tools and can be used to query the logs more efficiently.
However, for development, JSON logs aren't the nicest thing to look at.
To make that better, we can use the [`pino-pretty` package](https://github.com/pinojs/pino-pretty?tab=readme-ov-file#install).
The [docker-compose.yml](docker/docker-compose.yml) file is already configured to use `pino-pretty` in development,
so if you're running with docker compose, you will already see pretty logs by default.

### Database (Drizzle)

- **Config**: `config/drizzle.config.ts`
- **Schema**: `src/db/schema.ts`
- **Migrations**: `drizzle/`

Generate a migration after schema changes:

```bash
bun run db:generate
```

Apply migrations:

```bash
bun run db:migrate
```

Open Drizzle Studio:

```bash
bun run db:studio
```

### Tests

```bash
bun run test           # run once
bun run test:watch     # watch mode
bun run test:coverage  # with coverage
```

### Scenario tests

Scenario tests run end-to-end against a live blockchain-indexer instance. They execute sequentially and use a skip-on-failure pattern — if a step fails, subsequent steps in the same flow are skipped.

#### Dev environment lifecycle

The scenario tests automatically manage the Docker Compose dev environment via a vitest `globalSetup` hook (`tests/scenario/global-setup.ts`):

1. **Not running** — `docker compose up -d --build --wait` starts the stack, and it is torn down after tests complete.
2. **Already running** — the stack is rebuilt in-place (`--build`) to pick up code changes, and left running after tests complete.

The health endpoint is polled (up to 120 s) before any test file executes.

This means you can simply run:

```bash
bun run test:scenarios
```

without starting Docker Compose first. By default this targets `http://localhost:3003`. Override with:

```bash
BACKEND_URL=https://indexer.example.com bun run test:scenarios
```

> When `BACKEND_URL` points to a remote instance, the global setup still rebuilds the local Docker stack. To skip that, ensure the local stack is already running.

#### Targeting specific scenarios

Pass a scenario name to run only that group:

```bash
bun run test:scenarios jobs      # all job scenarios
bun run test:scenarios stats     # all stats scenarios
bun run test:scenarios health    # health endpoint only
bun run test:scenarios errors    # validation error scenarios
```

Target a specific flow within a scenario:

```bash
bun run test:scenarios jobs list-jobs
bun run test:scenarios jobs get-job
```

#### Available scenarios

| Scenario | Flows | What it tests |
|----------|-------|---------------|
| `health` | — | `/health` status and indexer details |
| `jobs` | `list-jobs`, `get-job`, `running-jobs`, `job-stats` | Listing, filtering, single job lookup, running counts, and statistics |
| `stats` | `price`, `overview` | NOS price (current and historical) and aggregated stats |
| `errors` | `validation` | Invalid addresses, bad date params, missing required params |

---

## Deployment

The Docker image does not contain any environment files. All environment-specific configuration
must be injected at runtime.

### Docker

```bash
docker run -e SOLANA_NETWORK=devnet -e DATABASE_URL=... -p 3000:3000 blockchain-indexer
```

### Kubernetes

Set environment variables in the pod spec or Helm values:

```yaml
env:
  - name: SOLANA_NETWORK
    value: "devnet"
  - name: DATABASE_URL
    valueFrom:
      secretKeyRef:
        name: blockchain-indexer
        key: database-url
```

`SOLANA_NETWORK` defaults to `mainnet` in the image, so production deployments only need to set
it explicitly if targeting a different network.
