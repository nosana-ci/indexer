import type { GroupActivity, WaitingJobs } from "../../repositories/network-activity.repository";
import type { BucketGpuSeconds, BucketOutcomes } from "../../repositories/job-series.repository";
import { sumOf } from "./network-markets";

/** One series bucket, by its start in unix seconds. */
export type Point = { start: number; finished: number; failed: number; gpuHours: number };

/** A poster (the job's `project`), or with `poster: null` every poster outside the top list. */
export type PosterActivity = {
  poster: string | null;
  finished: number;
  failed: number;
  running: number;
  waiting: number;
  gpuHours: number;
  series: Point[];
};

export type PosterSources = {
  activity: GroupActivity[];
  waiting: WaitingJobs[];
  outcomes: BucketOutcomes[];
  gpuSeconds: BucketGpuSeconds[];
};

export const TOP_POSTERS = 10;
const HOUR_SECONDS = 3600;

/**
 * The top posters by GPU hours over the range, then one entry summing
 * everyone else; each with a point for every bucket in `starts`.
 */
export function posterActivity(sources: PosterSources, starts: number[]): PosterActivity[] {
  const ranked = postersIn(sources)
    .map((poster) => activityOf(poster, sources, starts))
    .sort(
      (a, b) =>
        b.gpuHours - a.gpuHours ||
        b.finished - a.finished ||
        String(a.poster).localeCompare(String(b.poster)),
    );
  return [...ranked.slice(0, TOP_POSTERS), sumRest(ranked.slice(TOP_POSTERS), starts)];
}

/** The rows summed per bucket over every poster, zero for a bucket without any. */
export function seriesPoints(
  outcomes: BucketOutcomes[],
  gpuSeconds: BucketGpuSeconds[],
  starts: number[],
): Point[] {
  return starts.map((start) => {
    const outcomesInBucket = outcomes.filter((row) => row.start === start);
    return {
      start,
      finished: sumOf(outcomesInBucket, (row) => row.finished),
      failed: sumOf(outcomesInBucket, (row) => row.failed),
      gpuHours:
        sumOf(
          gpuSeconds.filter((row) => row.start === start),
          (row) => row.seconds,
        ) / HOUR_SECONDS,
    };
  });
}

function postersIn({ activity, waiting, outcomes, gpuSeconds }: PosterSources) {
  return [
    ...new Set([
      ...activity.map((row) => row.group),
      ...waiting.map((row) => row.poster),
      ...outcomes.map((row) => row.poster),
      ...gpuSeconds.map((row) => row.poster),
    ]),
  ];
}

function activityOf(poster: string, sources: PosterSources, starts: number[]): PosterActivity {
  const counts = sources.activity.find((row) => row.group === poster);
  return {
    poster,
    finished: counts?.finished ?? 0,
    failed: counts?.failed ?? 0,
    running: counts?.running ?? 0,
    waiting: sumOf(
      sources.waiting.filter((row) => row.poster === poster),
      (row) => row.jobs,
    ),
    gpuHours: counts?.gpuHours ?? 0,
    series: seriesPoints(
      sources.outcomes.filter((row) => row.poster === poster),
      sources.gpuSeconds.filter((row) => row.poster === poster),
      starts,
    ),
  };
}

function sumRest(rest: PosterActivity[], starts: number[]): PosterActivity {
  return {
    poster: null,
    finished: sumOf(rest, (p) => p.finished),
    failed: sumOf(rest, (p) => p.failed),
    running: sumOf(rest, (p) => p.running),
    waiting: sumOf(rest, (p) => p.waiting),
    gpuHours: sumOf(rest, (p) => p.gpuHours),
    series: starts.map((start, i) => ({
      start,
      finished: sumOf(rest, (p) => p.series[i].finished),
      failed: sumOf(rest, (p) => p.series[i].failed),
      gpuHours: sumOf(rest, (p) => p.series[i].gpuHours),
    })),
  };
}
