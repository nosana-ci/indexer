import { and, eq, gt, gte, inArray, isNotNull, lte, or, sql, type SQL } from "drizzle-orm";
import { jobs } from "../db/tables/jobs";
import { JOB_ERROR_STATUSES } from "./job-outcomes.repository";
import { jobSpanEnd } from "./job-span";

/**
 * A stretch of time in unix seconds, `since` to `until`. `until` may lie in
 * the past: the jobs' states are today's, but every count is cut off there.
 */
export type TimeWindow = { since: number; until: number };

/** State 2, ended within the window; the partial index on time_end serves the bounds. */
export function endedWithin({ since, until }: TimeWindow) {
  return and(eq(jobs.state, 2), gte(jobs.timeEnd, since), lte(jobs.timeEnd, until));
}

/** Ended in the window with a result status: the jobs counted as finished. */
export function finishedWithin(window: TimeWindow) {
  return and(endedWithin(window), isNotNull(jobs.jobStatus));
}

/** Ended in the window with one of JOB_ERROR_STATUSES: the jobs counted as failed. */
export function failedWithin(window: TimeWindow) {
  return and(endedWithin(window), inArray(jobs.jobStatus, JOB_ERROR_STATUSES));
}

/** State 1 and within its timeout; a job past it never reported its end. */
export function isRunning(now: number) {
  return and(eq(jobs.state, 1), gt(sql`${jobs.timeStart} + ${jobs.timeout}`, now));
}

/**
 * Jobs whose span may reach past `since`. Finished ones are bounded by the
 * partial index on time_end; the running side reads every state-1 job, stuck
 * ones included, since `time_start + timeout` is not indexed.
 */
export function spansReaching(since: number) {
  return or(
    and(eq(jobs.state, 2), gte(jobs.timeEnd, since)),
    and(eq(jobs.state, 1), gte(sql`${jobs.timeStart} + ${jobs.timeout}`, since)),
  );
}

/** Where a job's span ends when counted up to `until`; see {@link jobSpanEnd}. */
export function spanEndAt(until: number): SQL<number> {
  return jobSpanEnd(sql`${until}::bigint`);
}

export function countWhere(condition: SQL | undefined) {
  return sql<number>`count(*) filter (where ${condition})`.mapWith(Number);
}
