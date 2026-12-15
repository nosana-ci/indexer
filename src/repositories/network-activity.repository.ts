import { and, asc, count, eq, gt, gte, inArray, min, sql } from "drizzle-orm";
import { getDb } from "../db/client";
import { jobs } from "../db/tables/jobs";
import { jobColumns, matching, type JobFilter } from "./job-filter";
import {
  countWhere,
  failedWithin,
  finishedWithin,
  isRunning,
  spanEndAt,
  spansReaching,
  type TimeWindow,
} from "./job-windows";

/** Jobs finished and failed and GPU hours over a window. A job is one GPU. */
export type WindowCounts = { finished: number; failed: number; gpuHours: number };

/** What jobs did over a window, and how many run at its end. */
export type ActivityCounts = WindowCounts & { running: number };

/** Activity of one market or one poster (the job's `project`). */
export type GroupActivity = ActivityCounts & { group: string };

/** Jobs queued for a node now, per market and poster. */
export type WaitingJobs = { market: string; poster: string; jobs: number; oldestListedAt: number };

/** Jobs a node finished over a window, and how many of them failed. */
export type NodeOutcomes = { node: string; finished: number; failed: number };

/** Jobs a node finished in one market over a window, failed ones included. */
export type NodeFinished = { node: string; market: string; finished: number };

export type ActivityGroup = "market" | "poster";

// A queued job leaves the table only when its market account changes on-chain,
// so a stale entry can linger: one listed over a day ago counts as abandoned.
const WAITING_MAX_AGE_SECONDS = 24 * 3600;

/**
 * Network activity counted the way the Grafana network alerts and /jobs/outcomes
 * count it: a finished job has state 2 and a result status, a failure is one
 * of JOB_ERROR_STATUSES, and GPU time runs over the span of `jobSpanEnd`.
 */
export default class NetworkActivityRepository {
  private get db() {
    return getDb();
  }

  /** Finished and failed jobs and GPU hours over the window and jobs running at its end, per group. */
  async activityBy(
    group: ActivityGroup,
    window: TimeWindow,
    filter?: JobFilter,
  ): Promise<GroupActivity[]> {
    const column = jobColumns[group];
    return this.db
      .select({
        group: column,
        ...windowCounts(window),
        running: countWhere(isRunning(window.until)),
      })
      .from(jobs)
      .where(and(spansReaching(window.since), matching(filter)))
      .groupBy(column);
  }

  /** The counts of {@link activityBy} for all jobs together, without running jobs. */
  async windowTotals(window: TimeWindow, filter?: JobFilter): Promise<WindowCounts> {
    const [row] = await this.db
      .select(windowCounts(window))
      .from(jobs)
      .where(and(spansReaching(window.since), matching(filter)));
    return row;
  }

  /** When the first job started, or null without any; queued jobs have no start yet. */
  async firstJobStart(filter?: JobFilter): Promise<number | null> {
    const [row] = await this.db
      .select({ start: min(jobs.timeStart) })
      .from(jobs)
      .where(and(gt(jobs.timeStart, 0), matching(filter)));
    return row?.start ?? null;
  }

  /** Every node with a running job, in address order. */
  async runningNodes(now: number, filter?: JobFilter): Promise<string[]> {
    const rows = await this.db
      .selectDistinct({ node: jobs.node })
      .from(jobs)
      .where(and(isRunning(now), matching(filter)))
      .orderBy(asc(jobs.node));
    return rows.map((row) => row.node);
  }

  /**
   * Jobs queued for a node: state 0, which has no start time, so its age is
   * `listed_at`. A job whose listing time is still unknown is left out.
   */
  async waiting(now: number, filter?: JobFilter): Promise<WaitingJobs[]> {
    const rows = await this.db
      .select({
        market: jobs.market,
        poster: jobs.project,
        jobs: count(),
        oldestListedAt: min(jobs.listedAt),
      })
      .from(jobs)
      .where(
        and(eq(jobs.state, 0), gte(jobs.listedAt, now - WAITING_MAX_AGE_SECONDS), matching(filter)),
      )
      .groupBy(jobs.market, jobs.project);
    return rows.map((row) => ({ ...row, oldestListedAt: Number(row.oldestListedAt) }));
  }

  /** Every node that finished a job within the window, in address order. */
  async outcomesByNode(window: TimeWindow): Promise<NodeOutcomes[]> {
    return this.db
      .select({
        node: jobs.node,
        finished: count(),
        failed: countWhere(failedWithin(window)),
      })
      .from(jobs)
      .where(finishedWithin(window))
      .groupBy(jobs.node)
      .orderBy(asc(jobs.node));
  }

  /** Jobs each of `nodes` finished within the window, per market. */
  async finishedByNode(
    nodes: string[],
    window: TimeWindow,
    filter?: JobFilter,
  ): Promise<NodeFinished[]> {
    if (!nodes.length) return [];
    return this.db
      .select({ node: jobs.node, market: jobs.market, finished: count() })
      .from(jobs)
      .where(and(finishedWithin(window), inArray(jobs.node, nodes), matching(filter)))
      .groupBy(jobs.node, jobs.market);
  }
}

/** Finished and failed jobs and GPU hours over the window. */
function windowCounts(window: TimeWindow) {
  const spanEnd = spanEndAt(window.until);
  return {
    finished: countWhere(finishedWithin(window)),
    failed: countWhere(failedWithin(window)),
    gpuHours:
      sql<number>`coalesce(sum(greatest(0, ${spanEnd} - greatest(${jobs.timeStart}, ${window.since}::bigint))), 0) / 3600.0`.mapWith(
        Number,
      ),
  };
}
