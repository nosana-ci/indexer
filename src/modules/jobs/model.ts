import { t } from "elysia";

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

export type BaseAggregates = {
  completed: number;
  duration: number;
  price: number;
  usdReward: number | null;
};

export type StatsSeriesBucket = BaseAggregates & {
  time: string;
  projects?: Array<
    BaseAggregates & {
      project: string;
    }
  >;
  markets?: Array<
    BaseAggregates & {
      market: string;
      name: string | null;
    }
  >;
};

export type StatsTotals = {
  completed: number;
  duration: string;
  price: string;
  usdReward: string;
  retrieved: number;
};

export type StatsByProject = {
  retrieved: number;
  completed: number;
  duration: number;
  price: number;
  usdReward: number | null;
  projects: Array<
    BaseAggregates & {
      project: string;
    }
  >;
};

export type StatsByMarket = {
  retrieved: number;
  completed: number;
  duration: number;
  price: number;
  usdReward: number | null;
  markets: Array<
    BaseAggregates & {
      market: string;
      name: string | null;
    }
  >;
};

export type StatsTimeSeries = {
  retrieved: number;
  series: StatsSeriesBucket[];
};

export type StatsType = StatsTotals | StatsByProject | StatsByMarket | StatsTimeSeries;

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
