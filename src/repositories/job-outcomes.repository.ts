import { and, count, eq, gte, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "../db/client";
import { jobs } from "../db/tables/jobs";

/**
 * Result statuses that mean a job failed. Finished jobs also carry in-between
 * statuses (running, init, stopped, waiting-for-result) when the node never
 * reported a final one, so "not success" would overcount. The Grafana network
 * alerts use the same set.
 */
export const JOB_ERROR_STATUSES = ["failed", "init error", "logistics-error", "validation-error"];

export type JobOutcomeFilters = { since: number; market?: string; node?: string; poster?: string };

export type JobOutcomes = { finished: number; failed: number };

export default class JobOutcomesRepository {
  private get db() {
    return getDb();
  }

  /**
   * Jobs that finished since `since` (unix seconds) with a result status, and
   * how many of those failed. Jobs whose result has not been fetched yet have
   * no status and are left out rather than counted as successes.
   */
  async countSince({ since, market, node, poster }: JobOutcomeFilters): Promise<JobOutcomes> {
    // state = 2 and a time_end bound let the partial index on time_end serve this.
    const conditions: SQL[] = [
      eq(jobs.state, 2),
      gte(jobs.timeEnd, since),
      isNotNull(jobs.jobStatus),
    ];
    if (market) conditions.push(eq(jobs.market, market));
    if (node) conditions.push(eq(jobs.node, node));
    if (poster) conditions.push(eq(jobs.project, poster));

    const [row] = await this.db
      .select({
        finished: count(),
        failed:
          sql<number>`count(*) filter (where ${inArray(jobs.jobStatus, JOB_ERROR_STATUSES)})`.mapWith(
            Number,
          ),
      })
      .from(jobs)
      .where(and(...conditions))
      .execute();
    return { finished: row?.finished ?? 0, failed: row?.failed ?? 0 };
  }
}
