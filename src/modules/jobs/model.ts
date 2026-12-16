import { t } from "elysia";
import { DEFAULT_NETWORK_RANGE, NETWORK_RANGES } from "./network-ranges";

export const getByAddressParams = t.Object({
  address: t.String(),
});

export const jobBatchItemResponse = t.Object({
  id: t.Number(),
  address: t.String(),
  ipfsJob: t.Nullable(t.String()),
  ipfsResult: t.Nullable(t.String()),
  market: t.String(),
  node: t.String(),
  payer: t.String(),
  price: t.Number(),
  project: t.String(),
  state: t.Number(),
  type: t.Nullable(t.String()),
  jobStatus: t.Nullable(t.String()),
  timeEnd: t.Number(),
  timeStart: t.Number(),
  timeout: t.Number(),
  usdRewardPerHour: t.Nullable(t.Number()),
  listedAt: t.Nullable(t.Number()),
});

export const jobResponse = t.Intersect([
  jobBatchItemResponse,
  t.Object({
    jobDefinition: t.Nullable(t.Any()),
    jobResult: t.Nullable(t.Any()),
  }),
]);

export const jobEventResponse = t.Object({
  jobAddress: t.Nullable(t.String()),
  nodeAddress: t.Nullable(t.String()),
  marketAddress: t.Nullable(t.String()),
  runAddress: t.Nullable(t.String()),
  type: t.String({
    description:
      'Instruction type (List, Delist, Work, Extend, End, Finish, Complete, ...). "Work" isn\'t always a real on-chain instruction: a job matched instantly against an already-queued node has none, so one is synthesized — see `data.synthetic`.',
  }),
  signature: t.String(),
  instructionIndex: t.Number(),
  slot: t.Nullable(t.Number()),
  blockTime: t.Nullable(t.Number()),
  data: t.Nullable(t.Any(), {
    description:
      "Typed per-event fields (e.g. Extend -> { timeout }). A synthesized Work event (see `type`) carries { synthetic: true } here instead of real instruction data.",
  }),
});

export const jobEventsResponse = t.Array(jobEventResponse);

export type GetJobByIdParams = typeof getByAddressParams.static;
export type JobResponse = typeof jobResponse.static;
export type JobBatchItemResponse = typeof jobBatchItemResponse.static;
export type JobEventResponse = typeof jobEventResponse.static;

export enum JobState {
  QUEUED = "QUEUED",
  RUNNING = "RUNNING",
  COMPLETED = "COMPLETED",
  STOPPED = "STOPPED",
}

export const jobStateMappingReverse: Record<string, number> = {
  QUEUED: 0,
  RUNNING: 1,
  COMPLETED: 2,
  STOPPED: 3,
};

export enum GroupBy {
  Project = "project",
  Market = "market",
}

export enum TimeSeriesInterval {
  Day = "day",
  Week = "week",
  Month = "month",
}

const statsAggregates = {
  completed: t.Number(),
  duration: t.Number(),
  price: t.Number(),
  usdReward: t.Number(),
};

const StatsProject = t.Object({ project: t.String(), ...statsAggregates });

const StatsMarket = t.Object({
  market: t.String(),
  name: t.Nullable(t.String()),
  ...statsAggregates,
});

export const StatsTotalsResponse = t.Object({
  completed: t.Number(),
  duration: t.String(),
  price: t.String(),
  usdReward: t.String(),
  retrieved: t.Number(),
});

export const StatsByMarketResponse = t.Object({
  retrieved: t.Number(),
  ...statsAggregates,
  markets: t.Array(StatsMarket),
});

export const StatsByProjectResponse = t.Object({
  retrieved: t.Number(),
  ...statsAggregates,
  projects: t.Array(StatsProject),
});

export const StatsTimeSeriesResponse = t.Object({
  retrieved: t.Number(),
  series: t.Array(
    t.Object({
      time: t.String(),
      ...statsAggregates,
      projects: t.Optional(t.Array(StatsProject)),
      markets: t.Optional(
        t.Array(
          t.Object({
            market: t.String(),
            name: t.Nullable(t.String()),
            completed: t.Number(),
            duration: t.String(),
            price: t.String(),
            usdReward: t.Nullable(t.String()),
          }),
        ),
      ),
    }),
  ),
});

export const JobsStatsResponse = t.Union([
  StatsTotalsResponse,
  StatsByMarketResponse,
  StatsByProjectResponse,
  StatsTimeSeriesResponse,
]);

export type StatsTotals = typeof StatsTotalsResponse.static;
export type StatsByMarket = typeof StatsByMarketResponse.static;
export type StatsByProject = typeof StatsByProjectResponse.static;
export type StatsTimeSeries = typeof StatsTimeSeriesResponse.static;
export type StatsType = typeof JobsStatsResponse.static;

export const JobsListResponse = t.Object({
  jobs: t.Array(jobResponse),
  totalJobs: t.Number(),
  nextCursor: t.Nullable(t.String()),
});

export const RunningJobsResponse = t.Record(t.String(), t.Object({ running: t.Number() }));

export const RunningNodesResponse = t.Array(t.String());

const LongRunningJob = t.Object({
  address: t.String(),
  timeStart: t.Number(),
  timeout: t.Number(),
});

export const LongRunningJobsResponse = t.Union([
  t.Object({ market: t.String(), jobs: t.Array(LongRunningJob) }),
  t.Record(t.String(), t.Array(LongRunningJob)),
]);

export const JobTimestampsResponse = t.Object({
  total: t.Number(),
  data: t.Array(t.Object({ x: t.Number(), y: t.Number() })),
});

// Deep offsets cost O(offset) per request; past this, page with `cursor`.
export const MAX_JOBS_OFFSET = 10_000;

export const GetJobsQuery = t.Object({
  limit: t.Optional(t.Numeric({ minimum: 1, maximum: 50 })),
  offset: t.Optional(
    t.Numeric({
      minimum: 0,
      maximum: MAX_JOBS_OFFSET,
      error: `'offset' must be between 0 and ${MAX_JOBS_OFFSET}; use 'cursor' to page further`,
    }),
  ),
  cursor: t.Optional(t.String()),
  order: t.Optional(t.Union([t.Literal("desc"), t.Literal("asc")])),
  state: t.Optional(
    t.Union([
      t.Literal(JobState.QUEUED),
      t.Literal(JobState.RUNNING),
      t.Literal(JobState.COMPLETED),
      t.Literal(JobState.STOPPED),
    ]),
  ),
  market: t.Optional(t.String()),
  node: t.Optional(t.String()),
  poster: t.Optional(t.String()),
  payer: t.Optional(t.String()),
  timeStart: t.Optional(t.Numeric({ minimum: 0 })),
  timeEnd: t.Optional(t.Numeric({ minimum: 0 })),
  groupBy: t.Optional(t.Union([t.Literal(GroupBy.Project), t.Literal(GroupBy.Market)])),
  timeSeriesInterval: t.Optional(
    t.Union([
      t.Literal(TimeSeriesInterval.Day),
      t.Literal(TimeSeriesInterval.Week),
      t.Literal(TimeSeriesInterval.Month),
    ]),
  ),
  useMultiplier: t.Optional(t.Union([t.Boolean(), t.String()])),
  skipCache: t.Optional(t.Union([t.Boolean(), t.String()])),
});

export const GetLongRunningJobsQuery = t.Object({
  market: t.Optional(t.String()),
  payer: t.Optional(t.String()),
});

export const GetJobsCountQuery = t.Object({
  market: t.Optional(t.String()),
  node: t.Optional(t.String()),
  poster: t.Optional(t.String()),
  payer: t.Optional(t.String()),
});

export const JobsCountResponse = t.Object({
  total: t.Number(),
  byState: t.Object({
    QUEUED: t.Number(),
    RUNNING: t.Number(),
    COMPLETED: t.Number(),
    STOPPED: t.Number(),
  }),
});

export const GetJobOutcomesQuery = t.Object({
  market: t.Optional(t.String()),
  node: t.Optional(t.String()),
  poster: t.Optional(t.String()),
  // Whole hours: the window start is compared with the integer time_end column.
  hours: t.Optional(t.Integer({ minimum: 1, maximum: 168, default: 24 })),
});

export const JobOutcomesResponse = t.Object({
  since: t.Number({ description: "Start of the window, unix seconds." }),
  finished: t.Number({ description: "Jobs that finished in the window with a result status." }),
  failed: t.Number({
    description:
      "Of those, jobs whose status is failed, init error, logistics-error or validation-error.",
  }),
});

const activityCounts = {
  finished: t.Number({
    description: "Jobs finished over the range with a result status.",
  }),
  failed: t.Number({
    description:
      "Of those, jobs whose status is failed, init error, logistics-error or validation-error.",
  }),
  running: t.Number({
    description:
      "Jobs in state 1 that are still within their timeout. Unlike /jobs/running, a job past " +
      "its timeout is left out: it never reported its end.",
  }),
  waiting: t.Number({
    description: "Jobs queued for a node now, listed within the last 24 hours.",
  }),
  gpuHours: t.Number({
    description:
      "GPU hours in use over the range; a job is one GPU, and never counts past its timeout.",
  }),
};

const Point = t.Object({
  start: t.Number({ description: "Start of the UTC-aligned bucket, unix seconds." }),
  finished: t.Number(),
  failed: t.Number(),
  gpuHours: t.Number(),
});

const PosterActivity = t.Object({
  poster: t.Nullable(t.String(), {
    description: "The jobs' project; null sums every poster outside the top list.",
  }),
  ...activityCounts,
  series: t.Array(Point, {
    description: "Every bucket of the range, oldest first, every bucket present.",
  }),
});

const FailureCause = t.Object({
  cause: t.String({
    description:
      'The result\'s first error message, or "exit <code> in <operation id>", or the failed ' +
      'operation\'s error message (first line), or "no reason recorded".',
  }),
  kind: t.Union([t.Literal("node"), t.Literal("program"), t.Literal("unknown")], {
    description:
      "node: the result carries error text; program: an operation exited with a code; " +
      "unknown: anything else, including an operation that failed with only a message.",
  }),
  jobs: t.Number(),
  nodes: t.Number({ description: "Distinct nodes that ran these jobs." }),
  posters: t.Array(t.Object({ poster: t.String(), jobs: t.Number() }), {
    description: "Who posted the failed jobs, most first.",
  }),
  nodeAddresses: t.Array(t.String(), {
    description: "Up to 10 nodes that ran these jobs, most failures first.",
  }),
  markets: t.Array(t.Object({ market: t.String(), jobs: t.Number() }), {
    description: "The markets of the failed jobs, most first.",
  }),
  exampleJobs: t.Array(t.String(), {
    description: "Up to 3 of the failed jobs' addresses, newest first.",
  }),
});

const NetworkRangeQuery = t.Optional(
  t.UnionEnum(NETWORK_RANGES, {
    default: DEFAULT_NETWORK_RANGE,
    description:
      "How far back range-dependent figures look: 24h (hourly buckets), 3d (3 hours), " +
      "7d (6 hours), 30d or 90d (daily), 1y or all (weeks from Monday 00:00 UTC; all " +
      "starts at the first job's week).",
  }),
);

export const GetNetworkActivityQuery = t.Object({
  range: NetworkRangeQuery,
  market: t.Optional(t.String({ minLength: 1, description: "Only this market's jobs." })),
  poster: t.Optional(t.String({ minLength: 1, description: "Only jobs posted by this project." })),
  node: t.Optional(t.String({ minLength: 1, description: "Only jobs run by this node." })),
});

export const GetNetworkNodesQuery = t.Object({ range: NetworkRangeQuery });

export const NetworkActivityResponse = t.Object({
  asOf: t.Number({ description: "When the numbers were taken, unix seconds." }),
  since: t.Number({
    description:
      "Where the range starts, unix seconds: `totals`, `markets` and `posters` count from here; " +
      "`series` starts at the bucket holding it.",
  }),
  range: t.UnionEnum(NETWORK_RANGES),
  bucketSeconds: t.Number({ description: "Length of one series bucket." }),
  totals: t.Object(activityCounts),
  totalsPrevious: t.Nullable(t.Object(activityCounts), {
    description:
      "`totals` over the comparison window: the same window 7 days earlier for 24h, 3d and 7d, " +
      "the stretch just before for 30d and 90d; null for 1y and all. `running` and `waiting` " +
      "are 0, since past queue and running states are not kept.",
  }),
  markets: t.Array(
    t.Object({
      market: t.String(),
      ...activityCounts,
      waitingLongestSeconds: t.Nullable(t.Number(), {
        description: "How long the oldest waiting job has waited; null when none waits.",
      }),
    }),
  ),
  runningNodes: t.Array(t.String(), {
    description: "Distinct nodes with a running job, as counted in `running`.",
  }),
  posters: t.Array(PosterActivity, {
    description:
      "The 10 posters with the most GPU hours over the range, then one entry for the rest.",
  }),
  series: t.Array(Point, {
    description:
      "Every poster summed, per bucket from the one holding the range's start to the one " +
      "holding `asOf` (which is partial), oldest first.",
  }),
  seriesPrevious: t.Nullable(t.Array(Point), {
    description:
      "`series` over the comparison window, bucket by bucket, each by its own (earlier) start; " +
      "the last one ends as far into its bucket as `asOf` does. Null for 1y and all.",
  }),
  failureCauses: t.Array(FailureCause, {
    description: "The 5 causes with the most failed jobs over the range.",
  }),
});

export const NetworkNodesResponse = t.Array(
  t.Object({
    node: t.String(),
    finished: t.Number({
      description: "Jobs the node finished over the range with a result status.",
    }),
    failed: t.Number({ description: "Of those, failed jobs as in /jobs/network `totals`." }),
    nodeFailed: t.Number({
      description: 'Of those, failures whose cause is of kind "node" (see `failureCauses`).',
    }),
    failures: t.Array(
      t.Object({
        poster: t.String(),
        market: t.String(),
        failed: t.Number(),
        nodeFailed: t.Number(),
      }),
      {
        description:
          'The failed jobs per poster and market, most first, with their "node"-kind part. For a ' +
          "poster whose jobs are known to work, every failure points at the node.",
      },
    ),
  }),
  { description: "Every node with a job finished over the range, in address order." },
);

export const NetworkFilterErrorResponse = t.Object({
  message: t.String({ description: "Which filters were given; at most one is allowed." }),
});

export const AuthErrorResponse = t.Object({
  message: t.String({
    description: "Unauthorized (no valid admin token) or Forbidden (no scope).",
  }),
});
