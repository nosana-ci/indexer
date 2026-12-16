import {
  and,
  count,
  countDistinct,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  max,
  sql,
} from "drizzle-orm";
import { getDb } from "../db/client";
import { jobs } from "../db/tables/jobs";
import type { FailureCause, FailureKind } from "../indexer/failure-cause";
import { matching, type JobField, type JobFilter } from "./job-filter";
import { JOB_ERROR_STATUSES } from "./job-outcomes.repository";

export type { FailureKind };

/** Failed jobs sharing one cause. */
export type FailureCauseCount = { cause: string; kind: FailureKind; jobs: number; nodes: number };

/** Failed jobs with one cause in one market, of one poster or on one node. */
export type FailureCauseShare = { cause: string; kind: FailureKind; address: string; jobs: number };

/** One node's failed jobs of one poster, and how many of those were of kind "node". */
export type NodePosterFailures = {
  node: string;
  poster: string;
  market: string;
  failed: number;
  nodeFailed: number;
};

/** A failed job by its address, with its cause. */
export type FailureCauseExample = { cause: string; kind: FailureKind; job: string };

/** A failed job whose result is stored but whose cause is not yet. */
export type FailedWithoutCause = { id: number; jobResult: unknown };

// A failed job without a stored result, or whose cause was never stored, says nothing.
const NO_REASON = "no reason recorded";

export default class FailureCausesRepository {
  private get db() {
    return getDb();
  }

  /** The `limit` causes with the most failed jobs since `since`, most first. */
  async topCauses(since: number, limit: number, filter?: JobFilter): Promise<FailureCauseCount[]> {
    const failures = this.failuresSince(since, filter);
    const jobsCount = count();
    return this.db
      .select({
        cause: failures.cause,
        kind: failures.kind,
        jobs: jobsCount,
        nodes: countDistinct(failures.node),
      })
      .from(failures)
      .groupBy(failures.cause, failures.kind)
      .orderBy(desc(jobsCount), failures.cause)
      .limit(limit);
  }

  /** Failed jobs since `since` with one of `causes`, per cause and market, poster or node. */
  async sharesBy(
    field: JobField,
    since: number,
    causes: string[],
    filter?: JobFilter,
  ): Promise<FailureCauseShare[]> {
    const failures = this.failuresSince(since, filter);
    return this.db
      .select({
        cause: failures.cause,
        kind: failures.kind,
        address: failures[field],
        jobs: count(),
      })
      .from(failures)
      .where(inArray(failures.cause, causes))
      .groupBy(failures.cause, failures.kind, failures[field]);
  }

  /** Failed jobs since `since` per node, poster and market, with the "node"-kind part. */
  async failuresByNodeAndPoster(since: number): Promise<NodePosterFailures[]> {
    const failures = this.failuresSince(since, undefined);
    return this.db
      .select({
        node: failures.node,
        poster: failures.poster,
        market: failures.market,
        failed: count(),
        nodeFailed: sql<number>`count(*) FILTER (WHERE ${failures.kind} = 'node')`.mapWith(Number),
      })
      .from(failures)
      .groupBy(failures.node, failures.poster, failures.market);
  }

  /** Up to `perCause` failed jobs since `since` for each of `causes`, newest first. */
  async examples(
    since: number,
    causes: string[],
    perCause: number,
    filter?: JobFilter,
  ): Promise<FailureCauseExample[]> {
    const failures = this.failuresSince(since, filter);
    const ranked = this.db
      .select({
        cause: failures.cause,
        kind: failures.kind,
        job: failures.job,
        timeEnd: failures.timeEnd,
        rank: sql<number>`row_number() OVER (
          PARTITION BY ${failures.cause}, ${failures.kind}
          ORDER BY ${failures.timeEnd} DESC, ${failures.job}
        )`.as("rank"),
      })
      .from(failures)
      .where(inArray(failures.cause, causes))
      .as("ranked");
    return this.db
      .select({ cause: ranked.cause, kind: ranked.kind, job: ranked.job })
      .from(ranked)
      .where(lte(ranked.rank, perCause))
      .orderBy(desc(ranked.timeEnd), ranked.job);
  }

  /** The highest job id, 0 with no jobs. */
  async lastJobId(): Promise<number> {
    const [row] = await this.db.select({ id: max(jobs.id) }).from(jobs);
    return row?.id ?? 0;
  }

  /** The failed jobs with ids in (`afterId`, `throughId`] that have a result but no cause stored. */
  async failedWithoutCause(afterId: number, throughId: number): Promise<FailedWithoutCause[]> {
    return this.db
      .select({ id: jobs.id, jobResult: jobs.jobResult })
      .from(jobs)
      .where(
        and(
          gt(jobs.id, afterId),
          lte(jobs.id, throughId),
          eq(jobs.state, 2),
          inArray(jobs.jobStatus, JOB_ERROR_STATUSES),
          isNotNull(jobs.jobResult),
          isNull(jobs.failureKind),
        ),
      );
  }

  /** Stores each job's failure cause and kind, in one statement. */
  async storeCauses(rows: (FailureCause & { id: number })[]): Promise<void> {
    if (rows.length === 0) return;
    const values = sql.join(
      rows.map(({ id, cause, kind }) => sql`(${id}::int, ${cause}::varchar, ${kind}::varchar)`),
      sql`, `,
    );
    await this.db.execute(sql`
      UPDATE ${jobs} SET failure_cause = v.cause, failure_kind = v.kind
      FROM (VALUES ${values}) AS v(id, cause, kind)
      WHERE ${jobs.id} = v.id
    `);
  }

  /** Each failed job since `since` with its address, end, market, node, poster, cause and kind. */
  private failuresSince(since: number, filter: JobFilter | undefined) {
    return this.db
      .select({
        job: jobs.address,
        timeEnd: jobs.timeEnd,
        market: jobs.market,
        node: jobs.node,
        poster: jobs.project,
        cause: sql<string>`coalesce(${jobs.failureCause}, ${NO_REASON})`.as("cause"),
        kind: sql<FailureKind>`coalesce(${jobs.failureKind}, 'unknown')`.as("kind"),
      })
      .from(jobs)
      .where(
        and(
          eq(jobs.state, 2),
          gte(jobs.timeEnd, since),
          inArray(jobs.jobStatus, JOB_ERROR_STATUSES),
          matching(filter),
        ),
      )
      .as("failures");
  }
}
