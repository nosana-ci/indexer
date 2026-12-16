import { beforeEach, describe, expect, it, vi } from "vitest";

const activity = vi.hoisted(() => ({ outcomesByNode: vi.fn(), firstJobStart: vi.fn() }));
const failures = vi.hoisted(() => ({ failuresByNodeAndPoster: vi.fn() }));

vi.mock("../../../src/repositories/network-activity.repository", () => ({
  default: class {
    outcomesByNode = activity.outcomesByNode;
    firstJobStart = activity.firstJobStart;
  },
}));
vi.mock("../../../src/repositories/failure-causes.repository", () => ({
  default: class {
    failuresByNodeAndPoster = failures.failuresByNodeAndPoster;
  },
}));

import jobsRouter from "../../../src/modules/jobs/route";

const DAY = 24 * 3600;
const get = () => jobsRouter.handle(new Request("http://localhost/jobs/node-outcomes"));

describe("GET /jobs/node-outcomes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    activity.outcomesByNode.mockResolvedValue([
      { node: "NodeA", finished: 10, failed: 4 },
      { node: "NodeB", finished: 3, failed: 0 },
    ]);
    failures.failuresByNodeAndPoster.mockResolvedValue([
      { node: "NodeA", poster: "PosterP", market: "MarketM", failed: 3, nodeFailed: 2 },
      { node: "NodeA", poster: "ClientX", market: "MarketM", failed: 1, nodeFailed: 0 },
    ]);
  });

  it("gives every node's counts over 7 days without a token and without posters", async () => {
    const now = Math.floor(Date.now() / 1000);

    const res = await get();

    expect(res.status).toBe(200);
    expect(activity.outcomesByNode).toHaveBeenCalledWith({ since: now - 7 * DAY, until: now });
    expect(await res.json()).toEqual([
      { node: "NodeA", finished: 10, failed: 4, nodeFailed: 2 },
      { node: "NodeB", finished: 3, failed: 0, nodeFailed: 0 },
    ]);
  });
});
