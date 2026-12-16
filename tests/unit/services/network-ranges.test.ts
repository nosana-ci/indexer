import { describe, expect, it, vi } from "vitest";

import {
  NETWORK_RANGES,
  rangeCacheTtlMs,
  rangePlan,
  type NetworkRange,
} from "../../../src/modules/jobs/network-ranges";

const at = (iso: string) => Date.parse(iso) / 1000;
const iso = (seconds: number) => new Date(seconds * 1000).toISOString();
const AS_OF = at("2026-12-11T13:20:00Z");
const noFirstJob = vi.fn(async () => null);
const plan = (range: NetworkRange, asOf = AS_OF) => rangePlan(range, asOf, noFirstJob);

describe("rangePlan", () => {
  it("aligns 3-hour buckets to UTC midnight and compares with the same window a week earlier", async () => {
    const result = await plan("3d");

    expect(result.window).toEqual({ since: at("2026-12-08T13:20:00Z"), until: AS_OF });
    expect(iso(result.starts[0])).toBe("2026-12-08T12:00:00.000Z");
    expect(iso(result.starts[1])).toBe("2026-12-08T15:00:00.000Z");
    expect(iso(result.starts[result.starts.length - 1])).toBe("2026-12-11T12:00:00.000Z");
    expect(result.starts).toHaveLength(25);
    expect(iso(result.previous!.window.until)).toBe("2026-12-04T13:20:00.000Z");
    expect(iso(result.previous!.starts[0])).toBe("2026-12-01T12:00:00.000Z");
  });

  it("buckets 30 days by UTC day and compares with the 30 days before", async () => {
    const result = await plan("30d");

    expect(result.bucket).toEqual({ seconds: 86400, offsetSeconds: 0 });
    expect(iso(result.starts[0])).toBe("2026-11-11T00:00:00.000Z");
    expect(iso(result.starts[result.starts.length - 1])).toBe("2026-12-11T00:00:00.000Z");
    expect(result.previous!.window).toEqual({
      since: at("2026-10-12T13:20:00Z"),
      until: at("2026-11-11T13:20:00Z"),
    });
    expect(iso(result.previous!.starts[0])).toBe("2026-10-12T00:00:00.000Z");
    expect(result.previous!.starts).toHaveLength(result.starts.length);
  });

  it("keeps 7-day buckets on 00, 06, 12 and 18 UTC", async () => {
    const result = await plan("7d", at("2026-12-11T05:59:59Z"));

    expect(result.starts.map((start) => new Date(start * 1000).getUTCHours() % 6)).toEqual(
      result.starts.map(() => 0),
    );
    expect(iso(result.starts[result.starts.length - 1])).toBe("2026-12-11T00:00:00.000Z");
  });

  it("buckets a year by week from Monday 00:00 UTC, without a comparison", async () => {
    // 2026-12-11 is a Friday; its week began Monday 2026-12-07.
    const result = await plan("1y");

    expect(result.bucket.seconds).toBe(7 * 86400);
    expect(result.previous).toBeNull();
    expect(result.window.since).toBe(AS_OF - 365 * 86400);
    expect(iso(result.starts[result.starts.length - 1])).toBe("2026-12-07T00:00:00.000Z");
    expect(iso(result.starts[0])).toBe("2025-12-08T00:00:00.000Z");
    for (const start of result.starts) expect(new Date(start * 1000).getUTCDay()).toBe(1);
    expect(noFirstJob).not.toHaveBeenCalled();
  });

  it("starts all at the first job's week, without a comparison", async () => {
    const firstJob = at("2022-11-17T08:00:00Z");

    const result = await rangePlan("all", AS_OF, async () => firstJob);

    expect(result.window).toEqual({ since: firstJob, until: AS_OF });
    expect(iso(result.starts[0])).toBe("2022-11-14T00:00:00.000Z");
    expect(iso(result.starts[result.starts.length - 1])).toBe("2026-12-07T00:00:00.000Z");
    expect(result.previous).toBeNull();
  });

  it("covers just now for all when there is no job yet", async () => {
    const result = await plan("all");

    expect(result.window).toEqual({ since: AS_OF, until: AS_OF });
    expect(result.starts).toEqual([at("2026-12-07T00:00:00Z")]);
  });

  it("caches longer ranges longer", () => {
    expect(NETWORK_RANGES.map(rangeCacheTtlMs)).toEqual([
      30_000, 300_000, 300_000, 3_600_000, 3_600_000, 3_600_000, 3_600_000,
    ]);
  });
});
