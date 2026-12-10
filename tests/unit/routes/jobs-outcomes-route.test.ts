import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCountSince } = vi.hoisted(() => ({ mockCountSince: vi.fn() }));

vi.mock("../../../src/repositories/job-outcomes.repository", () => ({
  default: class {
    countSince = mockCountSince;
  },
}));

import jobsRouter from "../../../src/modules/jobs/route";

const HOUR = 3600;

describe("GET /jobs/outcomes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T12:00:00Z"));
  });

  it("counts the last 24 hours by default and passes the filters on", async () => {
    mockCountSince.mockResolvedValueOnce({ finished: 40, failed: 3 });
    const now = Math.floor(Date.now() / 1000);

    const res = await jobsRouter.handle(
      new Request("http://localhost/jobs/outcomes?market=MarketA&node=NodeB"),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ since: now - 24 * HOUR, finished: 40, failed: 3 });
    expect(mockCountSince).toHaveBeenCalledWith({
      since: now - 24 * HOUR,
      market: "MarketA",
      node: "NodeB",
      poster: undefined,
    });
  });

  it("uses the hours given", async () => {
    mockCountSince.mockResolvedValueOnce({ finished: 0, failed: 0 });
    const now = Math.floor(Date.now() / 1000);

    await jobsRouter.handle(new Request("http://localhost/jobs/outcomes?hours=1"));

    expect(mockCountSince).toHaveBeenCalledWith(expect.objectContaining({ since: now - HOUR }));
  });

  it("rejects a window over a week", async () => {
    const res = await jobsRouter.handle(new Request("http://localhost/jobs/outcomes?hours=200"));

    expect(res.status).toBe(422);
    expect(mockCountSince).not.toHaveBeenCalled();
  });

  it("rejects a fractional number of hours", async () => {
    const res = await jobsRouter.handle(new Request("http://localhost/jobs/outcomes?hours=1.5"));

    expect(res.status).toBe(422);
    expect(mockCountSince).not.toHaveBeenCalled();
  });
});
