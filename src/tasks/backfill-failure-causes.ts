import { failureCause } from "../indexer/failure-cause";
import FailureCausesRepository from "../repositories/failure-causes.repository";

// Jobs are read by fixed id ranges, so each read is a primary-key range scan whatever the planner
// knows, and a range where every job failed still holds only this many results in memory.
const ID_RANGE = 10_000;

/**
 * Stores the cause and kind of every failed job that has a result but no cause
 * yet, and returns how many it stored. Safe to stop and rerun: a job is picked
 * up again only while its cause is missing.
 */
export async function backfillFailureCauses(
  repository: Pick<
    FailureCausesRepository,
    "lastJobId" | "failedWithoutCause" | "storeCauses"
  > = new FailureCausesRepository(),
): Promise<number> {
  const lastId = await repository.lastJobId();
  let stored = 0;
  for (let afterId = 0; afterId < lastId; afterId += ID_RANGE) {
    const batch = await repository.failedWithoutCause(afterId, afterId + ID_RANGE);
    await repository.storeCauses(
      batch.map(({ id, jobResult }) => ({ id, ...failureCause(jobResult) })),
    );
    stored += batch.length;
  }
  return stored;
}
