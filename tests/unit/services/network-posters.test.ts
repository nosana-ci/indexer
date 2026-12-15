import { describe, expect, it } from "vitest";

import { posterActivity } from "../../../src/modules/jobs/network-posters";

const HOUR = 3600;
const FIRST_HOUR = 1_800_000_000 - (1_800_000_000 % HOUR);
const LAST_HOUR = FIRST_HOUR + 24 * HOUR;
const STARTS = Array.from({ length: 25 }, (_, i) => FIRST_HOUR + i * HOUR);

const activity = (poster: string, gpuHours: number) => ({
  group: poster,
  finished: 2,
  failed: 1,
  running: 1,
  gpuHours,
});

const empty = { activity: [], waiting: [], outcomes: [], gpuSeconds: [] };

describe("posterActivity", () => {
  it("ranks the top ten posters by GPU hours and sums the rest into one entry", () => {
    const posters = Array.from({ length: 12 }, (_, i) => activity(`Poster${i}`, i));

    const result = posterActivity({ ...empty, activity: posters }, STARTS);

    expect(result.map((entry) => entry.poster)).toEqual([
      "Poster11",
      "Poster10",
      "Poster9",
      "Poster8",
      "Poster7",
      "Poster6",
      "Poster5",
      "Poster4",
      "Poster3",
      "Poster2",
      null,
    ]);
    expect(result[result.length - 1]).toMatchObject({
      finished: 4,
      failed: 2,
      running: 2,
      gpuHours: 1,
    });
  });

  it("gives every entry a point for each of the 25 hours, zero where nothing happened", () => {
    const result = posterActivity(
      {
        ...empty,
        activity: [activity("PosterA", 5)],
        outcomes: [{ poster: "PosterA", start: LAST_HOUR, finished: 3, failed: 1 }],
        gpuSeconds: [{ poster: "PosterA", start: FIRST_HOUR, seconds: 1800 }],
      },
      STARTS,
    );

    const [posterA, rest] = result;
    expect(posterA.series).toHaveLength(25);
    expect(posterA.series[0]).toEqual({ start: FIRST_HOUR, finished: 0, failed: 0, gpuHours: 0.5 });
    expect(posterA.series[24]).toEqual({ start: LAST_HOUR, finished: 3, failed: 1, gpuHours: 0 });
    expect(rest.poster).toBeNull();
    expect(rest.series).toHaveLength(25);
    expect(rest.series.every((point) => point.finished === 0 && point.gpuHours === 0)).toBe(true);
  });

  it("includes posters that only have waiting jobs, with their waiting count", () => {
    const result = posterActivity(
      {
        ...empty,
        waiting: [
          { market: "MarketA", poster: "PosterQ", jobs: 2, oldestListedAt: 0 },
          { market: "MarketB", poster: "PosterQ", jobs: 3, oldestListedAt: 0 },
        ],
      },
      STARTS,
    );

    expect(result[0]).toMatchObject({ poster: "PosterQ", waiting: 5, gpuHours: 0 });
  });

  it("sums the hourly points of everyone outside the top list", () => {
    const posters = Array.from({ length: 12 }, (_, i) => activity(`Poster${i}`, 100 - i));
    const gpu = ["Poster10", "Poster11"].map((poster) => ({
      poster,
      start: FIRST_HOUR,
      seconds: HOUR,
    }));

    const result = posterActivity({ ...empty, activity: posters, gpuSeconds: gpu }, STARTS);

    expect(result[result.length - 1]?.series[0].gpuHours).toBe(2);
  });
});
