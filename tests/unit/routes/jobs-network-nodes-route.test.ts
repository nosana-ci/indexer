import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
import { testTokenIssuer } from "../utils/admin-session-token";

const DAY = 24 * 3600;
const CLIENT_MANAGER_URL = "http://client-manager.test";
const issuer = await testTokenIssuer(CLIENT_MANAGER_URL);

const getWith = (authorization?: string, search = "") =>
  jobsRouter.handle(
    new Request(`http://localhost/jobs/network/nodes${search}`, {
      headers: authorization ? { authorization } : {},
    }),
  );
const get = async (search = "") => getWith(await issuer.adminHeader(), search);

// client-manager's JWKS, served to jose's key fetch.
beforeAll(() => {
  vi.stubEnv("CLIENT_MANAGER_URL", CLIENT_MANAGER_URL);
  vi.stubGlobal("fetch", async (url: URL | string) =>
    String(url) === `${CLIENT_MANAGER_URL}/auth/jwt/jwks.json`
      ? Response.json(issuer.jwks)
      : new Response("not found", { status: 404 }),
  );
});
afterAll(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

let clock = Date.parse("2026-12-11T12:30:00Z");

describe("GET /jobs/network/nodes", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    // Hours on per test, so no range's cached result carries over.
    clock += 2 * 3600_000;
    vi.setSystemTime(new Date(clock));
    activity.outcomesByNode.mockResolvedValue([
      { node: "NodeA", finished: 10, failed: 4 },
      { node: "NodeB", finished: 3, failed: 0 },
    ]);
    failures.failuresByNodeAndPoster.mockResolvedValue([
      { node: "NodeA", poster: "ClientX", market: "MarketM", failed: 1, nodeFailed: 0 },
      { node: "NodeA", poster: "PosterP", market: "MarketN", failed: 1, nodeFailed: 1 },
      { node: "NodeA", poster: "PosterP", market: "MarketM", failed: 2, nodeFailed: 2 },
      { node: "NodeC", poster: "ClientX", market: "MarketM", failed: 9, nodeFailed: 0 },
    ]);
  });

  it("gives every node its finished and failed jobs, its node-kind failures, and its failures per poster and market", async () => {
    const now = Math.floor(Date.now() / 1000);

    const res = await get();

    expect(res.status).toBe(200);
    expect(activity.outcomesByNode).toHaveBeenCalledWith({ since: now - DAY, until: now });
    expect(failures.failuresByNodeAndPoster).toHaveBeenCalledWith(now - DAY);
    expect(await res.json()).toEqual([
      {
        node: "NodeA",
        finished: 10,
        failed: 4,
        nodeFailed: 3,
        failures: [
          { poster: "PosterP", market: "MarketM", failed: 2, nodeFailed: 2 },
          { poster: "ClientX", market: "MarketM", failed: 1, nodeFailed: 0 },
          { poster: "PosterP", market: "MarketN", failed: 1, nodeFailed: 1 },
        ],
      },
      { node: "NodeB", finished: 3, failed: 0, nodeFailed: 0, failures: [] },
    ]);
  });

  it("counts over the range asked for", async () => {
    const now = Math.floor(Date.now() / 1000);

    expect((await get("?range=7d")).status).toBe(200);

    expect(activity.outcomesByNode).toHaveBeenCalledWith({ since: now - 7 * DAY, until: now });
    expect(failures.failuresByNodeAndPoster).toHaveBeenCalledWith(now - 7 * DAY);
    expect((await get("?range=2y")).status).toBe(422);
  });

  it("counts all from the first job on", async () => {
    const now = Math.floor(Date.now() / 1000);
    activity.firstJobStart.mockResolvedValue(1_668_000_000);

    expect((await get("?range=all")).status).toBe(200);

    expect(activity.firstJobStart).toHaveBeenCalledWith();
    expect(activity.outcomesByNode).toHaveBeenCalledWith({ since: 1_668_000_000, until: now });
  });

  it("caches each range on its own", async () => {
    await get("?range=24h");
    await get("?range=30d");
    await get("?range=30d");
    expect(activity.outcomesByNode).toHaveBeenCalledTimes(2);

    vi.advanceTimersByTime(30_001);
    await get("?range=30d");
    expect(activity.outcomesByNode).toHaveBeenCalledTimes(2);
  });

  it("serves one result to callers within 30 seconds, then reads again", async () => {
    await get();
    await get();
    expect(activity.outcomesByNode).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30_001);
    await get();
    expect(activity.outcomesByNode).toHaveBeenCalledTimes(2);
  });

  it("answers 401 without a token and 403 without the read scope, without reading anything", async () => {
    vi.useRealTimers();
    const token = await issuer.sign({ adminScopes: ["admin:client-manager:read"] });

    expect((await getWith(undefined)).status).toBe(401);
    expect((await getWith(`Bearer ${token}`)).status).toBe(403);
    expect(activity.outcomesByNode).not.toHaveBeenCalled();
  });
});
