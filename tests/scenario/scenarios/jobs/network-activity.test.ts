import { expect } from "vitest";
import { eq } from "drizzle-orm";

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { createFlow } from "../../utils/index.js";
import { testTokenIssuer } from "../../../unit/utils/admin-session-token.js";
import {
  DAY,
  HOUR,
  expectedGpuSeconds,
  expectedGpuSecondsByBucket,
  expectedOutcomesByBucket,
  networkFixtures,
} from "./network-activity.fixtures.js";
import { bucketStartOf } from "../../../../src/repositories/time-bucket.js";

// The scenario stack's database, reached from the test process; DATABASE_URL overrides it.
process.env.DATABASE_URL ??= "postgres://postgres:postgres@localhost:5434/nosana_indexer";

const repositories = async () => {
  const { default: NetworkActivityRepository } =
    await import("../../../../src/repositories/network-activity.repository.js");
  const { default: FailureCausesRepository } =
    await import("../../../../src/repositories/failure-causes.repository.js");
  const { default: JobSeriesRepository } =
    await import("../../../../src/repositories/job-series.repository.js");
  return {
    activity: new NetworkActivityRepository(),
    failures: new FailureCausesRepository(),
    series: new JobSeriesRepository(),
  };
};

const jobsTable = async () => {
  const { getDb } = await import("../../../../src/db/client.js");
  const { jobs } = await import("../../../../src/db/tables/jobs.js");
  return { db: getDb(), jobs };
};

createFlow("Network activity counts each job in its windows", (step) => {
  const now = Math.floor(Date.now() / 1000);
  const firstHour = now - (now % HOUR) - 24 * HOUR;
  const lastDay = { since: now - DAY, until: now };
  const hours = { seconds: HOUR, offsetSeconds: 0 };
  const fixtures = networkFixtures(now, String(now));
  const { market, poster, nodeA, nodeB, diskFull, imagePull } = fixtures;
  const ofMarket = { field: "market" as const, address: market };

  // 1800 + 600 + 600 + 3600 seconds
  const lastHourSeconds = 6600;
  // 5400 + 2 × 3600 + 600 + 3600 + 600 + 86400 + 79200 + 3600 + 1800 + 1800 seconds
  const lastDaySeconds = 190200;
  const counts = {
    finished: 7,
    failed: 5,
    running: 2,
    gpuHours: expect.closeTo(lastDaySeconds / HOUR, 6),
  };

  step("seed jobs on both sides of the hour and day windows", async () => {
    const { db, jobs } = await jobsTable();
    await db.insert(jobs).values(fixtures.jobs);
  });

  step("stores each failed job's cause once, and finds nothing left on a second run", async () => {
    const { backfillFailureCauses } =
      await import("../../../../src/tasks/backfill-failure-causes.js");
    const { db, jobs } = await jobsTable();

    expect(await backfillFailureCauses()).toBeGreaterThanOrEqual(5);
    expect(await backfillFailureCauses()).toBe(0);
    const [stored] = await db
      .select({ cause: jobs.failureCause, kind: jobs.failureKind })
      .from(jobs)
      .where(eq(jobs.address, `${market}-past-timeout`));
    expect(stored).toEqual({ cause: "exit 137 in train", kind: "program" });
  });

  step("counts finished, failed and running jobs and GPU hours per market and poster", async () => {
    const { activity } = await repositories();
    const [byMarket, byPoster] = await Promise.all([
      activity.activityBy("market", lastDay),
      activity.activityBy("poster", lastDay),
    ]);

    expect(byMarket.find((row) => row.group === market)).toEqual({ group: market, ...counts });
    expect(byPoster.find((row) => row.group === poster)).toEqual({ group: poster, ...counts });
  });

  step("counts over whatever window it is given, such as the last hour", async () => {
    const { activity } = await repositories();
    const totals = await activity.windowTotals({ since: now - HOUR, until: now }, ofMarket);

    expect(totals).toEqual({
      finished: 1,
      failed: 0,
      gpuHours: expect.closeTo(lastHourSeconds / HOUR, 6),
    });
  });

  step("finds when the first of a market's jobs started, queued ones aside", async () => {
    const { activity } = await repositories();

    // finished-long-ago and long-running both started 30 hours ago; queued jobs have no start.
    expect(await activity.firstJobStart(ofMarket)).toBe(now - 30 * HOUR);
  });

  step("lists the nodes running a job within its timeout", async () => {
    const { activity } = await repositories();
    const nodes = await activity.runningNodes(now);

    expect(nodes.filter((node) => node.includes(String(now)))).toEqual([nodeA, nodeB]);
  });

  step("counts only jobs queued within the last day as waiting", async () => {
    const { activity } = await repositories();
    const waiting = await activity.waiting(now);

    expect(waiting.filter((row) => row.market === market)).toEqual([
      { market, poster, jobs: 1, oldestListedAt: now - 900 },
    ]);
  });

  // Hours for 24h; three hours for 3d, which also reaches the job that ended 25 hours ago;
  // weeks from Monday for 1y, whose buckets are offset from the epoch.
  for (const [name, bucket, length] of [
    ["hourly", { seconds: HOUR, offsetSeconds: 0 }, DAY],
    ["3-hour", { seconds: 3 * HOUR, offsetSeconds: 0 }, 3 * DAY],
    ["weekly", { seconds: 7 * DAY, offsetSeconds: 4 * DAY }, 365 * DAY],
  ] as const) {
    step(`splits finished jobs and GPU time over ${name} buckets`, async () => {
      const { series } = await repositories();
      const window = { since: bucketStartOf(now - length, bucket), until: now };
      const [outcomes, gpu] = await Promise.all([
        series.outcomes(window, bucket),
        series.gpuSeconds(window, bucket),
      ]);
      const ours = <T extends { poster: string; start: number }>(rows: T[]) =>
        rows
          .filter((row) => row.poster === poster)
          .sort((a, b) => a.start - b.start)
          .map(({ poster: _poster, ...row }) => row);

      expect(ours(outcomes)).toEqual(expectedOutcomesByBucket(fixtures.jobs, window, bucket));
      expect(ours(gpu)).toEqual(expectedGpuSecondsByBucket(fixtures.jobs, window, bucket));
      for (const row of gpu) expect(bucketStartOf(row.start, bucket)).toBe(row.start);
    });
  }

  step("cuts every window off at an earlier reference time, as for last week", async () => {
    const { activity, series } = await repositories();
    const then = now - 2 * HOUR;
    const hourBefore = { since: then - HOUR, until: then };
    const dayBefore = { since: then - DAY, until: then };
    const seriesWindow = { since: firstHour, until: then };
    const [hourTotals, dayTotals, outcomes, gpu] = await Promise.all([
      activity.windowTotals(hourBefore, ofMarket),
      activity.windowTotals(dayBefore, ofMarket),
      series.outcomes(seriesWindow, hours, ofMarket),
      series.gpuSeconds(seriesWindow, hours, ofMarket),
    ]);
    const withoutPoster = <T extends { poster: string; start: number }>(rows: T[]) =>
      rows.sort((a, b) => a.start - b.start).map(({ poster: _poster, ...row }) => row);

    // Ended within the hour up to `then`: both disk-full failures, started-yesterday;
    // within the day also finished-long-ago (failed).
    expect(hourTotals).toEqual({
      finished: 3,
      failed: 2,
      gpuHours: expect.closeTo(expectedGpuSeconds(fixtures.jobs, hourBefore) / HOUR, 6),
    });
    expect(dayTotals).toEqual({
      finished: 4,
      failed: 3,
      gpuHours: expect.closeTo(expectedGpuSeconds(fixtures.jobs, dayBefore) / HOUR, 6),
    });
    expect(withoutPoster(outcomes)).toEqual(
      expectedOutcomesByBucket(fixtures.jobs, seriesWindow, hours),
    );
    expect(withoutPoster(gpu)).toEqual(
      expectedGpuSecondsByBucket(fixtures.jobs, seriesWindow, hours),
    );
  });

  step("restricts the counts to one node's jobs", async () => {
    const { activity, failures } = await repositories();
    const onNodeB = { field: "node" as const, address: nodeB };
    const [running, causes] = await Promise.all([
      activity.runningNodes(now, onNodeB),
      failures.topCauses(now - DAY, 1000, onNodeB),
    ]);

    expect(running).toEqual([nodeB]);
    expect(causes).toEqual([{ cause: diskFull, kind: "node", jobs: 1, nodes: 1 }]);
  });

  step("classifies the last day's failures by cause", async () => {
    const { failures } = await repositories();
    const since = now - DAY;
    const causes = await failures.topCauses(since, 1000);
    const posterShares = await failures.sharesBy(
      "poster",
      since,
      causes.map((row) => row.cause),
    );
    const posters = posterShares.map(({ address, ...row }) => ({ ...row, poster: address }));

    expect(causes.find((row) => row.cause === diskFull)).toEqual({
      cause: diskFull,
      kind: "node",
      jobs: 2,
      nodes: 2,
    });
    expect(
      posters
        .filter((row) => row.poster === poster)
        .sort((a, b) => a.kind.localeCompare(b.kind) || a.cause.localeCompare(b.cause)),
    ).toEqual([
      { cause: diskFull, kind: "node", poster, jobs: 2 },
      { cause: "exit 137 in train", kind: "program", poster, jobs: 1 },
      { cause: imagePull, kind: "unknown", poster, jobs: 1 },
      { cause: "no reason recorded", kind: "unknown", poster, jobs: 1 },
    ]);
  });

  step("counts each node's failures per poster and market, with the node-kind part", async () => {
    const { failures } = await repositories();

    const rows = await failures.failuresByNodeAndPoster(now - DAY);

    expect(
      rows
        .filter((row) => row.node === nodeA || row.node === nodeB)
        .sort((a, b) => a.node.localeCompare(b.node)),
    ).toEqual([
      // Disk full is the node's; the exit code, no reason and the image pull are not.
      { node: nodeA, poster, market, failed: 4, nodeFailed: 1 },
      { node: nodeB, poster, market, failed: 1, nodeFailed: 1 },
    ]);
  });

  step("names each cause's nodes and markets and its newest jobs", async () => {
    const { failures } = await repositories();
    const since = now - DAY;
    const causes = [diskFull, imagePull, "exit 137 in train", "no reason recorded"];
    const [nodes, markets, examples, onlyDiskFull] = await Promise.all([
      failures.sharesBy("node", since, causes, ofMarket),
      failures.sharesBy("market", since, causes, ofMarket),
      failures.examples(since, causes, 1, ofMarket),
      failures.sharesBy("market", since, [diskFull], ofMarket),
    ]);
    const node = { cause: diskFull, kind: "node" };

    expect(
      nodes
        .filter((row) => row.cause === diskFull)
        .sort((a, b) => a.address.localeCompare(b.address)),
    ).toEqual([
      { ...node, address: nodeA, jobs: 1 },
      { ...node, address: nodeB, jobs: 1 },
    ]);
    expect(markets.find((row) => row.cause === diskFull)).toEqual({
      ...node,
      address: market,
      jobs: 2,
    });
    expect(onlyDiskFull.map((row) => row.cause)).toEqual([diskFull]);
    // Newest first, one per cause; the two disk-full failures end together, so by address.
    expect(examples).toEqual([
      { cause: "exit 137 in train", kind: "program", job: `${market}-past-timeout` },
      { cause: "no reason recorded", kind: "unknown", job: `${market}-no-reason` },
      { cause: imagePull, kind: "unknown", job: `${market}-op-error` },
      { ...node, job: `${market}-failed-a` },
    ]);
  });

  step("counts every node's finished and failed jobs over the last day", async () => {
    const { activity } = await repositories();
    const rows = await activity.outcomesByNode(lastDay);

    // nodeA failed: failed-a, past-timeout, no-reason, op-error.
    expect(rows.filter((row) => row.node === nodeA || row.node === nodeB)).toEqual([
      { node: nodeA, finished: 6, failed: 4 },
      { node: nodeB, finished: 1, failed: 1 },
    ]);
  });

  step(
    "serves it all from GET /jobs/network to an admin, and nothing without a token",
    async () => {
      // client-manager's JWKS, served on a local port for the in-process app.
      const jwksServer = createServer();
      await new Promise<void>((resolve) => jwksServer.listen(0, "127.0.0.1", resolve));
      const clientManagerUrl = `http://127.0.0.1:${(jwksServer.address() as AddressInfo).port}`;
      const issuer = await testTokenIssuer(clientManagerUrl);
      jwksServer.on("request", (_request, response) => {
        response.setHeader("content-type", "application/json");
        response.end(JSON.stringify(issuer.jwks));
      });
      process.env.CLIENT_MANAGER_URL = clientManagerUrl;
      try {
        const { createApp } = await import("../../../../src/app.js");
        const app = createApp();
        const request = (headers: Record<string, string>, search = "") =>
          app.handle(new Request(`http://localhost/jobs/network${search}`, { headers }));

        expect((await request({})).status).toBe(401);
        const res = await request({ authorization: await issuer.adminHeader() });
        expect(res.status).toBe(200);
        const network = await res.json();

        expect(
          network.markets.find((row: { market: string }) => row.market === market),
        ).toMatchObject({
          waiting: 1,
          waitingLongestSeconds: expect.any(Number),
        });
        expect(network.runningNodes).toEqual(expect.arrayContaining([nodeA, nodeB]));
        expect(network.posters[network.posters.length - 1]?.poster).toBeNull();
        for (const entry of network.posters) expect(entry.series).toHaveLength(25);
        expect(network).toMatchObject({ range: "24h", bucketSeconds: HOUR });
        expect(network.series).toHaveLength(25);
        expect(network.seriesPrevious).toHaveLength(25);
        // From the server's own clock: a run can cross the hour after the fixtures were placed.
        const serverFirstHour = network.asOf - (network.asOf % HOUR) - 24 * HOUR;
        expect(network.seriesPrevious[0].start).toBe(serverFirstHour - 7 * DAY);

        const admin = { authorization: await issuer.adminHeader() };
        const filtered = await (await request(admin, `?market=${market}`)).json();
        expect(filtered.markets.map((row: { market: string }) => row.market)).toEqual([market]);
        expect(filtered.totals).toMatchObject({ finished: 7, failed: 5, running: 2 });

        // 3d also counts finished-long-ago, which failed 25 hours ago; running stays now.
        const threeDays = await (await request(admin, `?market=${market}&range=3d`)).json();
        expect(threeDays).toMatchObject({ range: "3d", bucketSeconds: 3 * HOUR });
        expect(threeDays.totals).toMatchObject({ finished: 8, failed: 6, running: 2, waiting: 1 });

        const all = await (await request(admin, `?market=${market}&range=all`)).json();
        expect(all).toMatchObject({
          range: "all",
          bucketSeconds: 7 * DAY,
          totalsPrevious: null,
          seriesPrevious: null,
        });
        expect(all.totals).toMatchObject({ finished: 8, failed: 6, running: 2 });
        expect(all.series[0].start).toBe(
          bucketStartOf(now - 30 * HOUR, { seconds: 7 * DAY, offsetSeconds: 4 * DAY }),
        );
        expect((await request(admin, `?market=${market}&node=${nodeA}`)).status).toBe(400);

        const nodesRequest = (headers: Record<string, string>) =>
          app.handle(new Request("http://localhost/jobs/network/nodes", { headers }));
        expect((await nodesRequest({})).status).toBe(401);
        const nodes = await (await nodesRequest(admin)).json();
        expect(nodes.find((row: { node: string }) => row.node === nodeA)).toEqual({
          node: nodeA,
          finished: 6,
          failed: 4,
          nodeFailed: 1,
          failures: [{ poster, market, failed: 4, nodeFailed: 1 }],
        });
      } finally {
        delete process.env.CLIENT_MANAGER_URL;
        jwksServer.close();
      }
    },
  );

  step("clean up", async () => {
    const { db, jobs } = await jobsTable();
    await db.delete(jobs).where(eq(jobs.market, market));
  });
});
