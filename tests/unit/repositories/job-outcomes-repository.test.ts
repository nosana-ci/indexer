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

import JobOutcomesRepository from "../../../src/repositories/job-outcomes.repository";

describe("JobOutcomesRepository.countSince", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns finished and failed as numbers", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [["120", "9"]] });

    const result = await new JobOutcomesRepository().countSince({ since: 1000 });

    expect(result).toEqual({ finished: 120, failed: 9 });
  });

  it("counts finished jobs with a status since the cutoff, failures by the error statuses", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [["0", "0"]] });

    await new JobOutcomesRepository().countSince({ since: 1000, market: "MarketA" });

    const [{ text }, params] = mockClientQuery.mock.calls[0] as [{ text: string }, unknown[]];
    const sqlText = text.replace(/\s+/g, " ");
    expect(sqlText).toContain('"jobs"."state" = $');
    expect(sqlText).toContain('"jobs"."time_end" >= $');
    expect(sqlText).toContain('"jobs"."job_status" is not null');
    expect(sqlText).toContain('count(*) filter (where "jobs"."job_status" in (');
    expect(sqlText).toContain('"jobs"."market" = $');
    expect(sqlText).not.toContain('"jobs"."node" = $');
    expect(params).toEqual(
      expect.arrayContaining([
        2,
        1000,
        "MarketA",
        "failed",
        "init error",
        "logistics-error",
        "validation-error",
      ]),
    );
  });

  it("filters a node by the node column and a poster by the project column", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [["0", "0"]] });

    await new JobOutcomesRepository().countSince({ since: 1000, node: "NodeB", poster: "PosterC" });

    const [{ text }, params] = mockClientQuery.mock.calls[0] as [{ text: string }, unknown[]];
    const sqlText = text.replace(/\s+/g, " ");
    expect(sqlText).toMatch(/"jobs"\."node" = \$(\d+)/);
    expect(sqlText).toMatch(/"jobs"\."project" = \$(\d+)/);
    expect(sqlText).not.toContain('"jobs"."payer"');
    expect(sqlText).not.toContain('"jobs"."market" = $');
    const placeholder = (column: string) =>
      Number(sqlText.match(new RegExp(`"jobs"\\."${column}" = \\$(\\d+)`))?.[1]) - 1;
    expect(params[placeholder("node")]).toBe("NodeB");
    expect(params[placeholder("project")]).toBe("PosterC");
  });

  it("returns zeros when the database returns no row", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [] });

    const result = await new JobOutcomesRepository().countSince({ since: 1000 });

    expect(result).toEqual({ finished: 0, failed: 0 });
  });
});
