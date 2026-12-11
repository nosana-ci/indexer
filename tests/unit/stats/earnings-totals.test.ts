import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockClientQuery } = vi.hoisted(() => ({
  mockClientQuery:
    vi.fn<(query: { text: string } | string, params?: unknown[]) => Promise<unknown>>(),
}));

vi.mock("../../../src/db/client", async () => {
  const { drizzle } = await import("drizzle-orm/node-postgres");
  const schema = await import("../../../src/db/schema");
  const db = drizzle({ client: { query: mockClientQuery } as never, schema });
  return { getDb: () => db };
});

import StatsService from "../../../src/modules/stats/service";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("StatsService.getEarningsTotals", () => {
  it("lists every node asked for once, in order, with 0 for one that never earned", async () => {
    mockClientQuery.mockResolvedValueOnce({
      rows: [
        ["node-c", "7.25"],
        ["node-a", "120.5"],
      ],
    });

    const totals = await new StatsService().getEarningsTotals([
      "node-a",
      "node-b",
      "node-c",
      "node-a",
    ]);

    expect(totals).toEqual({
      results: [
        { node: "node-a", totalEarnedUsd: 120.5 },
        { node: "node-b", totalEarnedUsd: 0 },
        { node: "node-c", totalEarnedUsd: 7.25 },
      ],
    });
  });
});
