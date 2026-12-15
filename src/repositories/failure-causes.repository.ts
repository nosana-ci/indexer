import { and, count, countDistinct, desc, eq, gte, inArray, lte, sql, type SQL } from "drizzle-orm";
import { getDb } from "../db/client";
import { jobs } from "../db/tables/jobs";
import { matching, type JobField, type JobFilter } from "./job-filter";
import { JOB_ERROR_STATUSES } from "./job-outcomes.repository";

/**
 * Who a failure points at: "node" when the result carries error text (the node
 * could not run or report the job), "program" when an operation exited with a
 * code (the job's own program failed), "unknown" otherwise. A failed operation
 * with only an error message stays "unknown": the node or the poster's image
 * may be at fault.
 */
export type FailureKind = "node" | "program" | "unknown";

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

const NO_REASON = "no reason recorded";
// Error text can carry whole stack traces; the cause is a label, so it is cut short.
const CAUSE_MAX_LENGTH = 200;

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

  /** Each failed job since `since` with its address, end, market, node, poster, cause and kind. */
  private failuresSince(since: number, filter: JobFilter | undefined) {
    const reasons = this.db
      .select({
        job: jobs.address,
        timeEnd: jobs.timeEnd,
        market: jobs.market,
        node: jobs.node,
        poster: jobs.project,
        errorText: causeText(sql`${result}->'errors'->>0`).as("error_text"),
        exitText: sql<string | null>`(
          SELECT 'exit ' || (op->>'exitCode') || ' in ' || coalesce(op->>'operationId', '?')
          FROM jsonb_array_elements(${opStates}) WITH ORDINALITY AS ops(op, position)
          WHERE op->>'status' = 'failed' AND op->>'exitCode' IS NOT NULL
          ORDER BY position
          LIMIT 1
        )`.as("exit_text"),
        opErrorText: causeText(sql`(
          SELECT coalesce(op->'errors'->0->>'message', op->'error'->>'message')
          FROM jsonb_array_elements(${opStates}) WITH ORDINALITY AS ops(op, position)
          WHERE op->>'status' = 'failed'
          ORDER BY position
          LIMIT 1
        )`).as("op_error_text"),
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
      .as("reasons");
    return this.db
      .select({
        job: reasons.job,
        timeEnd: reasons.timeEnd,
        market: reasons.market,
        node: reasons.node,
        poster: reasons.poster,
        cause: sql<string>`coalesce(
          ${reasons.errorText}, ${reasons.exitText}, ${reasons.opErrorText}, ${NO_REASON}
        )`.as("cause"),
        kind: sql<FailureKind>`CASE
          WHEN ${reasons.errorText} IS NOT NULL THEN 'node'
          WHEN ${reasons.exitText} IS NOT NULL THEN 'program'
          ELSE 'unknown'
        END`.as("kind"),
      })
      .from(reasons)
      .as("failures");
  }
}

// The result as an object: it may also be stored as a JSON string holding one.
const result = sql`(CASE WHEN jsonb_typeof(${jobs.jobResult}) = 'string'
  THEN (${jobs.jobResult} #>> '{}')::jsonb ELSE ${jobs.jobResult} END)`;

// jsonb_array_elements fails on anything but an array, and one malformed result must not fail them all.
const opStates = sql`(CASE WHEN jsonb_typeof(${result}->'opStates') = 'array'
  THEN ${result}->'opStates' ELSE '[]'::jsonb END)`;

/** Error text as a cause: its first line, cut short; null when there is none. */
function causeText(text: SQL) {
  return sql<string | null>`nullif(left(split_part(${text}, E'\n', 1), ${CAUSE_MAX_LENGTH}), '')`;
}
