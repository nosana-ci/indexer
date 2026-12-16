import { describe, expect, it, vi } from "vitest";
import { backfillFailureCauses } from "../../../src/tasks/backfill-failure-causes";

describe("backfillFailureCauses", () => {
  it("stores every batch's causes and walks on from the last id until none are left", async () => {
    const batches = [
      [
        { id: 3, jobResult: { errors: ["disk full"] } },
        { id: 9, jobResult: { opStates: [{ status: "failed", exitCode: 1, operationId: "run" }] } },
      ],
      [{ id: 12, jobResult: null }],
      [],
    ];
    const repository = {
      failedWithoutCause: vi.fn(async (_afterId: number, _limit: number) => batches.shift() ?? []),
      storeCauses: vi.fn(async () => {}),
    };

    expect(await backfillFailureCauses(repository)).toBe(3);

    expect(repository.failedWithoutCause.mock.calls.map(([afterId]) => afterId)).toEqual([
      0, 9, 12,
    ]);
    expect(repository.storeCauses.mock.calls).toEqual([
      [
        [
          { id: 3, cause: "disk full", kind: "node" },
          { id: 9, cause: "exit 1 in run", kind: "program" },
        ],
      ],
      [[{ id: 12, cause: null, kind: "unknown" }]],
    ]);
  });
});
