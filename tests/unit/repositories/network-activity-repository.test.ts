import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockClientQuery } = vi.hoisted(() => ({
  mockClientQuery: vi.fn(),
}));

vi.mock("../../../src/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const schema = await import("../../../src/db/schema");

  const db = drizzle({ client: { query: mockClientQuery } as never, schema });

  return {
    getDb: () => db,
  };
});

import NetworkActivityRepository from "../../../src/repositories/network-activity.repository";

const NOW = 1_800_000_000;
const DAY_WINDOW = { since: NOW - 86400, until: NOW };

describe("NetworkActivityRepository", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns every activity count as a number, per group", async () => {
    // Postgres returns count(*) as bigint and divisions as numeric, both as strings.
    mockClientQuery.mockResolvedValueOnce({
      rows: [["MarketA", "300", "9", "910.25", "40"]],
    });

    const result = await new NetworkActivityRepository().activityBy("market", DAY_WINDOW);

    expect(result).toEqual([
      { group: "MarketA", finished: 300, failed: 9, gpuHours: 910.25, running: 40 },
    ]);
  });

  it("restricts the jobs to a filter's column", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [] });

    await new NetworkActivityRepository().activityBy("market", DAY_WINDOW, {
      field: "poster",
      address: "PosterA",
    });

    const [{ text }, params] = mockClientQuery.mock.calls[0] as [{ text: string }, unknown[]];
    expect(text).toMatch(/"jobs"\."project" = \$\d+/);
    expect(params).toContain("PosterA");
  });

  it("returns the window totals as numbers, without a running count", async () => {
    mockClientQuery.mockResolvedValueOnce({
      rows: [["300", "9", "910.25"]],
    });

    const result = await new NetworkActivityRepository().windowTotals(DAY_WINDOW);

    expect(result).toEqual({ finished: 300, failed: 9, gpuHours: 910.25 });
  });

  it("returns each node's finished and failed jobs as numbers", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [["NodeA", "10", "4"]] });

    const result = await new NetworkActivityRepository().outcomesByNode(DAY_WINDOW);

    expect(result).toEqual([{ node: "NodeA", finished: 10, failed: 4 }]);
  });

  it("does not query finished jobs for no nodes", async () => {
    expect(await new NetworkActivityRepository().finishedByNode([], DAY_WINDOW)).toEqual([]);
    expect(mockClientQuery).not.toHaveBeenCalled();
  });
});
