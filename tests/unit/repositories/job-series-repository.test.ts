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

import JobSeriesRepository from "../../../src/repositories/job-series.repository";

const NOW = 1_800_000_000;
const DAY_WINDOW = { since: NOW - 86400, until: NOW };
const HOURS = { seconds: 3600, offsetSeconds: 0 };

describe("JobSeriesRepository", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns bucketed GPU seconds as numbers", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [["PosterA", "1799996400", "5400"]] });

    const result = await new JobSeriesRepository().gpuSeconds(DAY_WINDOW, HOURS);

    expect(result).toEqual([{ poster: "PosterA", start: 1_799_996_400, seconds: 5400 }]);
  });

  it("writes the bucket into the query, so GROUP BY matches the selected start", async () => {
    mockClientQuery.mockResolvedValueOnce({ rows: [] });

    await new JobSeriesRepository().outcomes(DAY_WINDOW, {
      seconds: 604800,
      offsetSeconds: 345600,
    });

    const [{ text }] = mockClientQuery.mock.calls[0] as [{ text: string }];
    expect(text).toContain('(("jobs"."time_end") - 345600) / 604800 * 604800 + 345600');
  });

  it("refuses a bucket that is not in whole seconds", async () => {
    await expect(
      new JobSeriesRepository().outcomes(DAY_WINDOW, { seconds: 0.5, offsetSeconds: 0 }),
    ).rejects.toThrow();
    expect(mockClientQuery).not.toHaveBeenCalled();
  });
});
