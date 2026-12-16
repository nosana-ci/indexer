import { failureCause } from "../indexer/failure-cause";
import FailureCausesRepository from "../repositories/failure-causes.repository";

const BATCH_SIZE = 500;

/**
 * Stores the cause and kind of every failed job that has a result but no cause
 * yet, oldest first, and returns how many it stored. Safe to stop and rerun: a
 * job is picked up again only while its cause is missing.
 */
export async function backfillFailureCauses(
  repository: Pick<
    FailureCausesRepository,
    "failedWithoutCause" | "storeCauses"
  > = new FailureCausesRepository(),
): Promise<number> {
  let afterId = 0;
  let stored = 0;
  for (;;) {
    const batch = await repository.failedWithoutCause(afterId, BATCH_SIZE);
    if (batch.length === 0) return stored;
    await repository.storeCauses(
      batch.map(({ id, jobResult }) => ({ id, ...failureCause(jobResult) })),
    );
    stored += batch.length;
    afterId = batch[batch.length - 1].id;
  }
}
