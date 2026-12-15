import { eq, type SQL } from "drizzle-orm";
import { jobs } from "../db/tables/jobs";

/** What a job can be selected or grouped by; a poster is the job's `project`. */
export type JobField = "market" | "poster" | "node";

/** Jobs of one market, one poster or one node. */
export type JobFilter = { field: JobField; address: string };

export const jobColumns = { market: jobs.market, poster: jobs.project, node: jobs.node };

/** The condition selecting the filter's jobs; undefined (every job) without a filter. */
export function matching(filter: JobFilter | undefined): SQL | undefined {
  return filter && eq(jobColumns[filter.field], filter.address);
}
