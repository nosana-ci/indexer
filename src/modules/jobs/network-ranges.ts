import type { TimeWindow } from "../../repositories/job-windows";
import { bucketStartOf, type TimeBucket } from "../../repositories/time-bucket";

/** How far back the network view looks. */
export const NETWORK_RANGES = ["24h", "3d", "7d", "30d", "90d", "1y", "all"] as const;
export type NetworkRange = (typeof NETWORK_RANGES)[number];
export const DEFAULT_NETWORK_RANGE: NetworkRange = "24h";

type RangeSpec = {
  /** Length of the range, or from the first job on. */
  length: { seconds: number } | "sinceFirstJob";
  bucket: TimeBucket;
  /** How far before the range its comparison window lies; null without one. */
  previousOffsetSeconds: number | null;
  cacheTtlMs: number;
};

const HOUR = 3600;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;
const MINUTE_MS = 60_000;
// 1970-01-01 was a Thursday, so weeks starting Monday 00:00 UTC are offset four days.
const MONDAY = { seconds: WEEK, offsetSeconds: 4 * DAY };
const utc = (seconds: number): TimeBucket => ({ seconds, offsetSeconds: 0 });

// Short ranges compare with the same window a week earlier, so weekday patterns
// line up; 30d and 90d with the stretch just before; 1y and all with nothing.
// Longer ranges read more and change less, so they are cached longer.
const RANGE_SPECS: Record<NetworkRange, RangeSpec> = {
  "24h": {
    length: { seconds: DAY },
    bucket: utc(HOUR),
    previousOffsetSeconds: WEEK,
    cacheTtlMs: 30_000,
  },
  "3d": {
    length: { seconds: 3 * DAY },
    bucket: utc(3 * HOUR),
    previousOffsetSeconds: WEEK,
    cacheTtlMs: 5 * MINUTE_MS,
  },
  "7d": {
    length: { seconds: WEEK },
    bucket: utc(6 * HOUR),
    previousOffsetSeconds: WEEK,
    cacheTtlMs: 5 * MINUTE_MS,
  },
  "30d": {
    length: { seconds: 30 * DAY },
    bucket: utc(DAY),
    previousOffsetSeconds: 30 * DAY,
    cacheTtlMs: 60 * MINUTE_MS,
  },
  "90d": {
    length: { seconds: 90 * DAY },
    bucket: utc(DAY),
    previousOffsetSeconds: 90 * DAY,
    cacheTtlMs: 60 * MINUTE_MS,
  },
  "1y": {
    length: { seconds: 365 * DAY },
    bucket: MONDAY,
    previousOffsetSeconds: null,
    cacheTtlMs: 60 * MINUTE_MS,
  },
  all: {
    length: "sinceFirstJob",
    bucket: MONDAY,
    previousOffsetSeconds: null,
    cacheTtlMs: 60 * MINUTE_MS,
  },
};

/** A window with a series bucket start for every bucket it touches. */
export type BucketedWindow = {
  window: TimeWindow;
  /** From the bucket holding `window.since` to the one holding `window.until`. */
  starts: number[];
};

/** What a range covers as of `asOf`: its window, buckets and comparison. */
export type RangePlan = BucketedWindow & {
  range: NetworkRange;
  bucket: TimeBucket;
  /** The comparison window, its starts shifted bucket by bucket; null for ranges without one. */
  previous: BucketedWindow | null;
};

/**
 * The plan of `range` as of `asOf`. `firstJobStart` is read only for a range
 * that starts at the first job; without any job that range is just `asOf`.
 */
export async function rangePlan(
  range: NetworkRange,
  asOf: number,
  firstJobStart: () => Promise<number | null>,
): Promise<RangePlan> {
  const spec = RANGE_SPECS[range];
  const since =
    spec.length === "sinceFirstJob"
      ? ((await firstJobStart()) ?? asOf)
      : asOf - spec.length.seconds;
  const window = { since, until: asOf };
  const starts = bucketStarts(window, spec.bucket);
  const offset = spec.previousOffsetSeconds;
  return {
    range,
    bucket: spec.bucket,
    window,
    starts,
    previous:
      offset === null
        ? null
        : {
            window: { since: since - offset, until: asOf - offset },
            starts: starts.map((start) => start - offset),
          },
  };
}

/** The cache lifetime of a range's results. */
export function rangeCacheTtlMs(range: NetworkRange): number {
  return RANGE_SPECS[range].cacheTtlMs;
}

function bucketStarts({ since, until }: TimeWindow, bucket: TimeBucket): number[] {
  const first = bucketStartOf(since, bucket);
  const count = Math.floor((until - first) / bucket.seconds) + 1;
  return Array.from({ length: count }, (_, i) => first + i * bucket.seconds);
}
