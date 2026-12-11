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

import DailyEarningsRepository from "../../../src/repositories/daily-earnings.repository";

// The SQL text and params of the first client query.
function firstCall() {
  const [query, params] = mockClientQuery.mock.calls[0];
  const text = typeof query === "string" ? query : query.text;
  return { sql: text.replace(/\s+/g, " "), params: params ?? [] };
}

const FILTER = {
  nodes: ["node-a", "node-b"],
  startDate: "2026-11-01",
  endDate: "2026-11-30",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("DailyEarningsRepository.findMany", () => {
  it("reads the nodes over the inclusive date range, ordered by date, node, market", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [] });

    await new DailyEarningsRepository().findMany(FILTER);

    const { sql, params } = firstCall();
    expect(sql).toContain('from "daily_earnings"');
    expect(sql).toContain('"daily_earnings"."node" in ($1, $2)');
    expect(sql).toContain('"daily_earnings"."date" >= $3');
    expect(sql).toContain('"daily_earnings"."date" <= $4');
    expect(sql).not.toContain('"daily_earnings"."market" in');
    expect(sql).toContain(
      'order by "daily_earnings"."date" asc, "daily_earnings"."node" asc, "daily_earnings"."market" asc',
    );
    expect(params).toEqual(["node-a", "node-b", "2026-11-01", "2026-11-30"]);
  });

  it("limits to the given markets", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [] });

    await new DailyEarningsRepository().findMany({ ...FILTER, markets: ["market-x"] });

    const { sql, params } = firstCall();
    expect(sql).toContain('"daily_earnings"."market" in ($3)');
    expect(params).toEqual(["node-a", "node-b", "market-x", "2026-11-01", "2026-11-30"]);
  });

  it("returns the numeric total as a number", async () => {
    mockClientQuery.mockResolvedValueOnce({
      rows: [["2026-11-01", "node-a", "market-x", "12.345678"]],
    });

    const rows = await new DailyEarningsRepository().findMany(FILTER);

    expect(rows).toEqual([
      { date: "2026-11-01", node: "node-a", market: "market-x", totalEarnedUsd: 12.345678 },
    ]);
  });
});

describe("DailyEarningsRepository.sumByNode", () => {
  it("sums each node's earnings over all days and markets", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [] });

    await new DailyEarningsRepository().sumByNode(["node-a", "node-b"]);

    const { sql, params } = firstCall();
    expect(sql).toContain('select "node", sum("total_earned_usd") from "daily_earnings"');
    expect(sql).toContain('"daily_earnings"."node" in ($1, $2)');
    expect(sql).toContain('group by "daily_earnings"."node"');
    expect(sql).not.toContain('"daily_earnings"."date"');
    expect(params).toEqual(["node-a", "node-b"]);
  });

  it("returns each total as a number", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [["node-a", "120.5"]] });

    const totals = await new DailyEarningsRepository().sumByNode(["node-a"]);

    expect(totals).toEqual([{ node: "node-a", totalEarnedUsd: 120.5 }]);
  });
});
