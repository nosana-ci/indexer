import { describe, expect, it, vi } from "vitest";
import { backfillFailureCauses } from "../../../src/tasks/backfill-failure-causes";

describe("backfillFailureCauses", () => {
  it("walks every id range up to the last job and stores each range's causes", async () => {
    const byRange = new Map<number, { id: number; jobResult: unknown }[]>([
      [0, [{ id: 3, jobResult: { errors: ["disk full"] } }]],
      [20_000, [{ id: 25_001, jobResult: null }]],
    ]);
    const repository = {
      lastJobId: vi.fn(async () => 25_001),
      failedWithoutCause: vi.fn(
        async (afterId: number, _throughId: number) => byRange.get(afterId) ?? [],
      ),
      storeCauses: vi.fn(async () => {}),
    };

    expect(await backfillFailureCauses(repository)).toBe(2);

    expect(repository.failedWithoutCause.mock.calls).toEqual([
      [0, 10_000],
      [10_000, 20_000],
      [20_000, 30_000],
    ]);
    expect(repository.storeCauses.mock.calls).toEqual([
      [[{ id: 3, cause: "disk full", kind: "node" }]],
      [[]],
      [[{ id: 25_001, cause: null, kind: "unknown" }]],
    ]);
  });

  it("reads nothing with no jobs", async () => {
    const repository = {
      lastJobId: vi.fn(async () => 0),
      failedWithoutCause: vi.fn(async () => []),
      storeCauses: vi.fn(async () => {}),
    };

    expect(await backfillFailureCauses(repository)).toBe(0);
    expect(repository.failedWithoutCause).not.toHaveBeenCalled();
  });
});
