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
const HOURS = { seconds: HOUR, offsetSeconds: 0 };

const counts = (group: string, scale: number) => ({
  group,
  finished: 100 * scale,
  failed: 2 * scale,
  running: 5 * scale,
  gpuHours: 90 * scale,
});

const marketRow = (market: string, scale: number, waiting: number, longest: number | null) => {
  const { group: _group, ...activityCounts } = counts(market, scale);
  return { market, ...activityCounts, waiting, waitingLongestSeconds: longest };
};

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

describe("GET /jobs/network", () => {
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

  it("returns markets with their waiting jobs, totals, running nodes and posters", async () => {
    const now = Math.floor(Date.now() / 1000);
    activity.waiting.mockResolvedValue([
      { market: "MarketB", poster: "PosterA", jobs: 2, oldestListedAt: now - 300 },
      { market: "MarketB", poster: "PosterB", jobs: 1, oldestListedAt: now - 900 },
      { market: "MarketC", poster: "PosterB", jobs: 4, oldestListedAt: now - 60 },
    ]);

    const res = await get();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.asOf).toBe(now);
    expect(body.range).toBe("24h");
    expect(activity.activityBy).toHaveBeenCalledWith(
      "market",
      { since: now - DAY, until: now },
      undefined,
    );
    expect(body.markets).toEqual([
      marketRow("MarketA", 1, 0, null),
      marketRow("MarketB", 2, 3, 900),
      marketRow("MarketC", 0, 4, 60),
    ]);
    expect(body.totals).toEqual({
      finished: 300,
      failed: 6,
      running: 15,
      waiting: 7,
      gpuHours: 270,
    });
    expect(body.runningNodes).toEqual(["NodeA"]);
    expect(body.posters.map((p: { poster: string | null }) => p.poster)).toEqual([
      "PosterA",
      "PosterB",
      null,
    ]);
  });

  it("starts the 24h series 24 full hours before the current one, in hourly buckets", async () => {
    const now = Math.floor(Date.now() / 1000);
    const firstHour = now - (now % HOUR) - 24 * HOUR;

    const body = await (await get()).json();

    expect(body.bucketSeconds).toBe(HOUR);
    expect(series.outcomes).toHaveBeenCalledWith(
      { since: firstHour, until: now },
      HOURS,
      undefined,
    );
    expect(series.gpuSeconds).toHaveBeenCalledWith(
      { since: firstHour, until: now },
      HOURS,
      undefined,
    );
    expect(body.posters[0].series[0].start).toBe(firstHour);
    expect(body.posters[0].series).toHaveLength(25);
  });

  it("gives each top failure cause its posters, nodes, markets and newest jobs", async () => {
    const now = Math.floor(Date.now() / 1000);
    const exit = { cause: "exit 1 in run", kind: "program" };
    const other = { cause: "other", kind: "node" };
    failures.topCauses.mockResolvedValue([{ ...exit, jobs: 5, nodes: 2 }]);
    failures.sharesBy.mockImplementation(
      async (field: string) =>
        ({
          poster: [
            { ...exit, address: "PosterA", jobs: 1 },
            { ...exit, address: "PosterB", jobs: 4 },
            { ...other, address: "PosterA", jobs: 9 },
          ],
          node: [
            { ...exit, address: "NodeA", jobs: 2 },
            { ...exit, address: "NodeB", jobs: 3 },
          ],
          market: [{ ...exit, address: "MarketA", jobs: 5 }],
        })[field],
    );
    failures.examples.mockResolvedValue([
      { ...exit, job: "JobNew" },
      { ...other, job: "JobOther" },
      { ...exit, job: "JobOld" },
    ]);

    const body = await (await get()).json();

    expect(failures.topCauses).toHaveBeenCalledWith(now - DAY, 5, undefined);
    expect(failures.examples).toHaveBeenCalledWith(now - DAY, 3, undefined);
    expect(body.failureCauses).toEqual([
      {
        ...exit,
        jobs: 5,
        nodes: 2,
        posters: [
          { poster: "PosterB", jobs: 4 },
          { poster: "PosterA", jobs: 1 },
        ],
        nodeAddresses: ["NodeB", "NodeA"],
        markets: [{ market: "MarketA", jobs: 5 }],
        exampleJobs: ["JobNew", "JobOld"],
      },
    ]);
  });

  it("lists the nodes with the most node-kind failures with their finished jobs and markets", async () => {
    const now = Math.floor(Date.now() / 1000);
    failures.sharesBy.mockImplementation(async (field: string) =>
      field === "node"
        ? [
            { cause: "disk full", kind: "node", address: "NodeA", jobs: 2 },
            { cause: "no gpu", kind: "node", address: "NodeA", jobs: 1 },
            { cause: "disk full", kind: "node", address: "NodeB", jobs: 4 },
            { cause: "exit 1 in run", kind: "program", address: "NodeC", jobs: 50 },
          ]
        : [],
    );
    activity.finishedByNode.mockResolvedValue([
      { node: "NodeA", market: "MarketB", finished: 3 },
      { node: "NodeA", market: "MarketA", finished: 7 },
      { node: "NodeB", market: "MarketA", finished: 4 },
    ]);

    const body = await (await get()).json();

    expect(activity.finishedByNode).toHaveBeenCalledWith(
      ["NodeB", "NodeA"],
      { since: now - DAY, until: now },
      undefined,
    );
    expect(body.failingNodes).toEqual([
      { node: "NodeB", failed: 4, finished: 4, markets: ["MarketA"] },
      { node: "NodeA", failed: 3, finished: 10, markets: ["MarketA", "MarketB"] },
    ]);
  });

  it("sums every poster into one series", async () => {
    const now = Math.floor(Date.now() / 1000);
    const lastHour = now - (now % HOUR);
    series.outcomes.mockResolvedValue([
      { poster: "PosterA", start: lastHour, finished: 2, failed: 1 },
      { poster: "PosterB", start: lastHour, finished: 3, failed: 0 },
    ]);
    series.gpuSeconds.mockResolvedValue([
      { poster: "PosterA", start: lastHour, seconds: 1800 },
      { poster: "PosterB", start: lastHour, seconds: 3600 },
    ]);

    const body = await (await get()).json();

    expect(body.series).toHaveLength(25);
    expect(body.series[24]).toEqual({ start: lastHour, finished: 5, failed: 1, gpuHours: 1.5 });
    expect(body.series[0]).toEqual({
      start: lastHour - 24 * HOUR,
      finished: 0,
      failed: 0,
      gpuHours: 0,
    });
  });

  it("compares 24h with the same window exactly a week earlier", async () => {
    const now = Math.floor(Date.now() / 1000);
    const weekAgo = now - 7 * DAY;
    const firstHourLastWeek = now - (now % HOUR) - DAY - 7 * DAY;
    const previousSeries = { since: firstHourLastWeek, until: weekAgo };
    series.outcomes.mockImplementation(async (window: { since: number }) =>
      window.since === firstHourLastWeek
        ? [{ poster: "PosterA", start: firstHourLastWeek, finished: 4, failed: 2 }]
        : [],
    );

    const body = await (await get()).json();

    expect(activity.windowTotals).toHaveBeenCalledWith(
      { since: weekAgo - DAY, until: weekAgo },
      undefined,
    );
    expect(series.outcomes).toHaveBeenCalledWith(previousSeries, HOURS, undefined);
    expect(series.gpuSeconds).toHaveBeenCalledWith(previousSeries, HOURS, undefined);
    expect(body.seriesPrevious).toHaveLength(25);
    expect(body.seriesPrevious[0]).toEqual({
      start: firstHourLastWeek,
      finished: 4,
      failed: 2,
      gpuHours: 0,
    });
    expect(body.series[0].finished).toBe(0);
    expect(body.totalsPrevious).toEqual({
      finished: 100,
      failed: 2,
      running: 0,
      waiting: 0,
      gpuHours: 90,
    });
  });

  it("restricts every query to the one filter given", async () => {
    const now = Math.floor(Date.now() / 1000);
    const filter = { field: "node", address: "NodeA" };
    failures.sharesBy.mockImplementation(async (field: string) =>
      field === "node" ? [{ cause: "disk full", kind: "node", address: "NodeA", jobs: 1 }] : [],
    );

    expect((await get("?node=NodeA")).status).toBe(200);

    const calls = [
      ...Object.values(activity).flatMap((mock) => mock.mock.calls),
      ...Object.values(failures).flatMap((mock) => mock.mock.calls),
      ...Object.values(series).flatMap((mock) => mock.mock.calls),
    ];
    expect(calls).toHaveLength(15);
    for (const args of calls) expect(args[args.length - 1]).toEqual(filter);
    expect(activity.windowTotals).toHaveBeenCalledWith(
      { since: now - 8 * DAY, until: now - 7 * DAY },
      filter,
    );
  });

  it("answers 400 for more than one filter, without reading anything", async () => {
    const res = await get("?market=MarketA&poster=PosterA");

    expect(res.status).toBe(400);
    expect((await res.json()).message).toContain("market, poster");
    expect(activity.runningNodes).not.toHaveBeenCalled();
  });
});
