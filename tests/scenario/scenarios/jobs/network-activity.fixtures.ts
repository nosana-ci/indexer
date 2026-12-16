import type { InsertJob } from "../../../../src/db/tables/jobs.js";
import { bucketStartOf, type TimeBucket } from "../../../../src/repositories/time-bucket.js";

export const HOUR = 3600;
export const DAY = 24 * HOUR;

/**
 * Jobs of one market and poster, placed on both sides of the hour and day
 * windows, as of `now`. Each comment states what the job must count toward.
 */
export function networkFixtures(now: number, tag: string) {
  const market = `NetAct${tag}`;
  const poster = `NetActPoster${tag}`;
  const nodeA = `NetActNodeA${tag}`;
  const nodeB = `NetActNodeB${tag}`;
  const diskFull = `disk full on ${tag}`;
  const imagePull = `image ${tag} not found`;
  const job = (name: string, fields: Partial<InsertJob>): InsertJob => ({
    address: `${market}-${name}`,
    market,
    node: nodeA,
    payer: poster,
    price: 1,
    project: poster,
    state: 2,
    timeStart: 0,
    timeEnd: 0,
    timeout: 2 * HOUR,
    ...fields,
  });
  const failedOp = { operationId: "train", status: "failed", exitCode: 137 };

  const jobs: InsertJob[] = [
    // Started before the hour, finished inside it: 0.5 GPU-h this hour, 1.5 today.
    job("finished-in-hour", {
      timeStart: now - 2 * HOUR,
      timeEnd: now - HOUR / 2,
      jobStatus: "success",
    }),
    // Failed three hours ago, on two nodes, with error text: one "node" cause.
    ...[nodeA, nodeB].map((node) =>
      job(`failed-${node === nodeA ? "a" : "b"}`, {
        node,
        timeStart: now - 4 * HOUR,
        timeEnd: now - 3 * HOUR,
        jobStatus: "failed",
        jobResult: { status: "failed", errors: [diskFull], opStates: [] },
      }),
    ),
    // Running for 10 minutes, within its timeout.
    job("running", { state: 1, timeStart: now - 600, timeout: HOUR }),
    // Never ended: past its timeout four hours ago, so not running, and its GPU time stops there.
    job("stuck", { state: 1, timeStart: now - 5 * HOUR, timeout: HOUR }),
    // Finished 10 minutes ago with no result yet: uses GPU time but is not a finished job.
    job("no-result", { timeStart: now - 1200, timeEnd: now - 600 }),
    // Started 30 hours ago, still running: only the last 24 hours count.
    job("long-running", { state: 1, node: nodeB, timeStart: now - 30 * HOUR, timeout: 2 * DAY }),
    // Started 26 hours ago, finished two hours ago: 22 GPU-h today.
    job("started-yesterday", {
      timeStart: now - 26 * HOUR,
      timeEnd: now - 2 * HOUR,
      timeout: 2 * DAY,
      jobStatus: "success",
    }),
    // Finished 25 hours ago: counts nowhere, its failure included.
    job("finished-long-ago", {
      timeStart: now - 30 * HOUR,
      timeEnd: now - 25 * HOUR,
      jobStatus: "failed",
      jobResult: { status: "failed", errors: [], opStates: [failedOp] },
    }),
    // Ran two hours on a one-hour timeout: one GPU-h, ending before the last hour.
    // Its result is stored as a JSON string, the way some rows hold it.
    job("past-timeout", {
      timeStart: now - 3 * HOUR - 60,
      timeEnd: now - HOUR - 60,
      timeout: HOUR,
      jobStatus: "failed",
      jobResult: JSON.stringify({ status: "failed", errors: [], opStates: [failedOp] }),
    }),
    // Failed with nothing recorded: half an hour, ending before the last hour.
    job("no-reason", {
      timeStart: now - 2 * HOUR,
      timeEnd: now - 1.5 * HOUR,
      jobStatus: "init error",
    }),
    // A failed operation with only an error message: its first line is the cause, kind unknown.
    job("op-error", {
      timeStart: now - 2 * HOUR,
      timeEnd: now - 1.5 * HOUR,
      jobStatus: "failed",
      jobResult: {
        status: "failed",
        errors: [],
        opStates: [
          {
            operationId: "pull",
            status: "failed",
            exitCode: null,
            errors: [{ event: "pull", message: `${imagePull}\nretried 3 times` }],
          },
        ],
      },
    }),
    // Queued for 15 minutes: waiting.
    job("queued", { state: 0, listedAt: now - 900 }),
    // Queued two days ago and never cleaned up: abandoned, not waiting.
    job("queued-abandoned", { state: 0, listedAt: now - 2 * DAY }),
    // Queued with its listing time unknown: left out.
    job("queued-unlisted", { state: 0, listedAt: null }),
  ];

  return { market, poster, nodeA, nodeB, diskFull, imagePull, jobs };
}

/** A window as the repositories take it: `since` to `until`, unix seconds. */
type Window = { since: number; until: number };

/**
 * GPU seconds per bucket from `since` (a bucket start) up to `until`, computed
 * job by job from the fixtures: an independent check of the query's slicing.
 */
export function expectedGpuSecondsByBucket(
  jobs: InsertJob[],
  { since, until }: Window,
  bucket: TimeBucket,
) {
  const byBucket = new Map<number, number>();
  for (const job of jobs) {
    if (job.state !== 1 && job.state !== 2) continue;
    const end = spanEnd(job, until);
    for (let start = since; start <= until; start += bucket.seconds) {
      const seconds = Math.min(end, start + bucket.seconds) - Math.max(job.timeStart, start);
      if (seconds > 0) byBucket.set(start, (byBucket.get(start) ?? 0) + seconds);
    }
  }
  return [...byBucket].sort(([a], [b]) => a - b).map(([start, seconds]) => ({ start, seconds }));
}

/** GPU seconds within the window, computed job by job from the fixtures. */
export function expectedGpuSeconds(jobs: InsertJob[], { since, until }: Window) {
  return jobs
    .filter((job) => job.state === 1 || job.state === 2)
    .reduce(
      (total, job) => total + Math.max(0, spanEnd(job, until) - Math.max(job.timeStart, since)),
      0,
    );
}

/** Per bucket, the jobs that ended within the window, finished and failed, from the fixtures. */
export function expectedOutcomesByBucket(
  jobs: InsertJob[],
  { since, until }: Window,
  bucket: TimeBucket,
) {
  const ended = jobs.filter(
    (job) => job.state === 2 && job.timeEnd >= since && job.timeEnd <= until,
  );
  const bucketOf = (time: number) => bucketStartOf(time, bucket);
  return [...new Set(ended.map((job) => bucketOf(job.timeEnd)))]
    .sort((a, b) => a - b)
    .map((start) => {
      const inBucket = ended.filter((job) => bucketOf(job.timeEnd) === start);
      return {
        start,
        finished: inBucket.filter((job) => job.jobStatus).length,
        failed: inBucket.filter((job) => job.jobStatus && job.jobStatus !== "success").length,
      };
    });
}

function spanEnd(job: InsertJob, until: number) {
  return Math.min(job.state === 2 ? job.timeEnd : until, until, job.timeStart + job.timeout!);
}
