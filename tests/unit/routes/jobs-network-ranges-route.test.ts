import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const activity = vi.hoisted(() => ({
  activityBy: vi.fn(),
  waiting: vi.fn(),
  runningNodes: vi.fn(),
  windowTotals: vi.fn(),
  finishedByNode: vi.fn(),
  firstJobStart: vi.fn(),
}));
const failures = vi.hoisted(() => ({ topCauses: vi.fn(), sharesBy: vi.fn(), examples: vi.fn() }));
const series = vi.hoisted(() => ({ outcomes: vi.fn(), gpuSeconds: vi.fn() }));

vi.mock("../../../src/repositories/network-activity.repository", () => ({
  default: class {
    activityBy = activity.activityBy;
    waiting = activity.waiting;
    runningNodes = activity.runningNodes;
    windowTotals = activity.windowTotals;
    finishedByNode = activity.finishedByNode;
    firstJobStart = activity.firstJobStart;
  },
}));
vi.mock("../../../src/repositories/failure-causes.repository", () => ({
  default: class {
    topCauses = failures.topCauses;
    sharesBy = failures.sharesBy;
    examples = failures.examples;
  },
}));
vi.mock("../../../src/repositories/job-series.repository", () => ({
  default: class {
    outcomes = series.outcomes;
    gpuSeconds = series.gpuSeconds;
  },
}));

import jobsRouter from "../../../src/modules/jobs/route";
import { testTokenIssuer } from "../utils/admin-session-token";

const HOUR = 3600;
const DAY = 24 * HOUR;

const counts = (group: string, scale: number) => ({
  group,
  finished: 100 * scale,
  failed: 2 * scale,
  running: 5 * scale,
  gpuHours: 90 * scale,
});

const CLIENT_MANAGER_URL = "http://client-manager.test";
const issuer = await testTokenIssuer(CLIENT_MANAGER_URL);

const getWith = (authorization?: string, search = "") =>
  jobsRouter.handle(
    new Request(`http://localhost/jobs/network${search}`, {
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

describe("GET /jobs/network ranges", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    // Hours on per test, so no range's cached result carries over.
    clock += 2 * 3600_000;
    vi.setSystemTime(new Date(clock));
    activity.activityBy.mockImplementation(async (group: string) =>
      group === "market" ? [counts("MarketA", 1), counts("MarketB", 2)] : [counts("PosterA", 1)],
    );
    activity.waiting.mockResolvedValue([]);
    activity.runningNodes.mockResolvedValue(["NodeA"]);
    series.outcomes.mockResolvedValue([]);
    series.gpuSeconds.mockResolvedValue([]);
    const { group: _group, running: _running, ...windowCounts } = counts("", 1);
    activity.windowTotals.mockResolvedValue(windowCounts);
    activity.finishedByNode.mockResolvedValue([]);
    failures.topCauses.mockResolvedValue([]);
    failures.sharesBy.mockResolvedValue([]);
    failures.examples.mockResolvedValue([]);
  });

  it.each([
    ["3d", 3 * DAY, 3 * HOUR, 7 * DAY],
    ["7d", 7 * DAY, 6 * HOUR, 7 * DAY],
    ["30d", 30 * DAY, DAY, 30 * DAY],
    ["90d", 90 * DAY, DAY, 90 * DAY],
  ])(
    "covers %s in its own UTC-aligned buckets and comparison window",
    async (range, length, bucket, offset) => {
      const now = Math.floor(Date.now() / 1000);
      const firstStart = now - length - ((now - length) % bucket);

      const body = await (await get(`?range=${range}`)).json();

      expect(body).toMatchObject({ range, bucketSeconds: bucket });
      expect(body.series[0].start).toBe(firstStart);
      expect(body.series[0].start % bucket).toBe(0);
      expect(body.series[body.series.length - 1].start).toBe(now - (now % bucket));
      expect(body.seriesPrevious.map((point: { start: number }) => point.start)).toEqual(
        body.series.map((point: { start: number }) => point.start - offset),
      );
      expect(activity.activityBy).toHaveBeenCalledWith(
        "market",
        { since: now - length, until: now },
        undefined,
      );
      expect(activity.windowTotals).toHaveBeenCalledWith(
        { since: now - length - offset, until: now - offset },
        undefined,
      );
      expect(failures.topCauses).toHaveBeenCalledWith(now - length, 5, undefined);
    },
  );

  it.each([
    ["1y", 365 * DAY],
    ["all", 0],
  ])("covers %s in Monday-aligned weeks, without a comparison", async (range, length) => {
    const now = Math.floor(Date.now() / 1000);
    // A Thursday, two years back: its week began Monday 2024-12-09.
    const firstJob = Date.parse("2024-12-12T08:00:00Z") / 1000;
    activity.firstJobStart.mockResolvedValue(firstJob);
    const since = range === "all" ? firstJob : now - length;

    const body = await (await get(`?range=${range}&market=MarketA`)).json();

    expect(body).toMatchObject({ range, bucketSeconds: 7 * DAY });
    expect(body.totalsPrevious).toBeNull();
    expect(body.seriesPrevious).toBeNull();
    expect(activity.windowTotals).not.toHaveBeenCalled();
    for (const point of body.series) expect(new Date(point.start * 1000).getUTCDay()).toBe(1);
    if (range === "all") {
      expect(body.series[0].start).toBe(Date.parse("2024-12-09T00:00:00Z") / 1000);
      expect(activity.firstJobStart).toHaveBeenCalledWith({ field: "market", address: "MarketA" });
    } else {
      expect(activity.firstJobStart).not.toHaveBeenCalled();
    }
    expect(activity.activityBy).toHaveBeenCalledWith(
      "market",
      { since, until: now },
      { field: "market", address: "MarketA" },
    );
  });

  it("answers 422 for a range outside the table, without reading anything", async () => {
    expect((await get("?range=2y")).status).toBe(422);
    expect(activity.runningNodes).not.toHaveBeenCalled();
  });
});
