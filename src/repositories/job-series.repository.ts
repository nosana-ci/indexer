import { and, gt, inArray, isNotNull, sql, type SQL, type SQLWrapper } from "drizzle-orm";
import { getDb } from "../db/client";
import { jobs } from "../db/tables/jobs";
import { JOB_ERROR_STATUSES } from "./job-outcomes.repository";
import { matching, type JobFilter } from "./job-filter";
import { countWhere, endedWithin, spanEndAt, spansReaching, type TimeWindow } from "./job-windows";
import type { TimeBucket } from "./time-bucket";

/** Per poster, per bucket (start, unix seconds): jobs finished and failed. */
export type BucketOutcomes = { poster: string; start: number; finished: number; failed: number };

/** Per poster, per bucket (start, unix seconds): GPU seconds in use. */
export type BucketGpuSeconds = { poster: string; start: number; seconds: number };

/** Jobs per poster in time buckets, counted with the rules of job-windows.ts. */
export default class JobSeriesRepository {
  private get db() {
    return getDb();
  }

  /** Jobs finished and failed per poster and bucket, by when they ended within the window. */
  async outcomes(
    window: TimeWindow,
    bucket: TimeBucket,
    filter?: JobFilter,
  ): Promise<BucketOutcomes[]> {
    const start = bucketStart(jobs.timeEnd, bucket).mapWith(Number);
    return this.db
      .select({
        poster: jobs.project,
        start,
        finished: countWhere(isNotNull(jobs.jobStatus)),
        failed: countWhere(inArray(jobs.jobStatus, JOB_ERROR_STATUSES)),
      })
      .from(jobs)
      .where(and(endedWithin(window), matching(filter)))
      .groupBy(jobs.project, start);
  }

  /**
   * GPU seconds per poster and bucket within the window, each job's span
   * split across the buckets it overlaps.
   */
  async gpuSeconds(
    window: TimeWindow,
    bucket: TimeBucket,
    filter?: JobFilter,
  ): Promise<BucketGpuSeconds[]> {
    const size = literal(bucket.seconds);
    const spans = this.db
      .select({
        poster: jobs.project,
        s: sql<number>`greatest(${jobs.timeStart}, ${window.since}::bigint)`.as("s"),
        e: spanEndAt(window.until).as("e"),
      })
      .from(jobs)
      .where(and(spansReaching(window.since), matching(filter)))
      .as("spans");
    // One row per bucket a span overlaps; `e - 1` keeps a span ending on a boundary out of the next one.
    const slices = this.db
      .select({
        poster: spans.poster,
        s: spans.s,
        e: spans.e,
        start: sql<number>`generate_series(
          ${bucketStart(spans.s, bucket)}, ${bucketStart(sql`${spans.e} - 1`, bucket)}, ${size}
        )`.as("start"),
      })
      .from(spans)
      .where(gt(spans.e, spans.s))
      .as("slices");
    return this.db
      .select({
        poster: slices.poster,
        start: sql<number>`${slices.start}`.mapWith(Number),
        seconds: sql<number>`sum(
          least(${slices.e}, ${slices.start} + ${size}) - greatest(${slices.s}, ${slices.start})
        )`.mapWith(Number),
      })
      .from(slices)
      .groupBy(slices.poster, slices.start);
  }
}

/**
 * The start of the bucket holding `time`, as `bucketStartOf` computes it. The
 * numbers are written into the query, not bound, so GROUP BY matches the
 * selected expression.
 */
function bucketStart(time: SQLWrapper, { seconds, offsetSeconds }: TimeBucket) {
  const size = literal(seconds);
  const offset = literal(offsetSeconds);
  return sql<number>`((${time}) - ${offset}) / ${size} * ${size} + ${offset}`;
}

function literal(seconds: number): SQL {
  if (!Number.isInteger(seconds) || seconds < 0) {
    throw new Error(`Bucket bounds must be whole, non-negative seconds: ${seconds}`);
  }
  return sql.raw(String(seconds));
}
