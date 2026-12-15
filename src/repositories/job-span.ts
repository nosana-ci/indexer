import { sql, type SQL } from "drizzle-orm";
import { jobs } from "../db/tables/jobs";

/**
 * Where a job's effective span ends, in unix seconds; the span starts at
 * `time_start`. A finished job (state 2) ends at `time_end`, a running one at
 * `now`, and neither past `now` or its timeout: jobs whose end was never
 * recorded stay in state 1 for good, and a node is paid for at most the
 * timeout. Every GPU-time figure uses this, so they cannot drift apart.
 */
export function jobSpanEnd(now: SQL): SQL<number> {
  return sql<number>`least(
    CASE WHEN ${jobs.state} = 2 THEN ${jobs.timeEnd} ELSE ${now} END,
    ${now},
    ${jobs.timeStart} + ${jobs.timeout}
  )`;
}
