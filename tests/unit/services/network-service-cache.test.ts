import { beforeEach, describe, expect, it, vi } from "vitest";

import { NetworkActivityService } from "../../../src/modules/jobs/network.service";
import type NetworkActivityRepository from "../../../src/repositories/network-activity.repository";
import type FailureCausesRepository from "../../../src/repositories/failure-causes.repository";
import type JobSeriesRepository from "../../../src/repositories/job-series.repository";

const activity = {
  activityBy: vi.fn(),
  waiting: vi.fn(),
  runningNodes: vi.fn(),
  windowTotals: vi.fn(),
  finishedByNode: vi.fn(),
};
const failures = { topCauses: vi.fn(), sharesBy: vi.fn(), examples: vi.fn() };
const series = { outcomes: vi.fn(), gpuSeconds: vi.fn() };

const newService = () =>
  new NetworkActivityService(
    activity as unknown as NetworkActivityRepository,
    failures as unknown as FailureCausesRepository,
    series as unknown as JobSeriesRepository,
  );
const market = (address: string) => ({ field: "market" as const, address });

describe("NetworkActivityService cache", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    for (const mock of [
      ...Object.values(activity),
      ...Object.values(failures),
      ...Object.values(series),
    ]) {
      mock.mockResolvedValue([]);
    }
    activity.windowTotals.mockResolvedValue({});
  });

  it("serves one result to callers within 30 seconds, then reads again", async () => {
    const service = newService();
    await service.over("24h");
    await service.over("24h");
    expect(activity.runningNodes).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(30_001);
    await service.over("24h");
    expect(activity.runningNodes).toHaveBeenCalledTimes(2);
  });

  it("does not keep a failed load: the next request reads again", async () => {
    const service = newService();
    activity.runningNodes.mockRejectedValueOnce(new Error("connection reset"));

    await expect(service.over("24h")).rejects.toThrow("connection reset");
    await service.over("24h");

    expect(activity.runningNodes).toHaveBeenCalledTimes(2);
  });

  it("keeps a newer load when an older one fails after it", async () => {
    const service = newService();
    let failOldLoad = (_error: Error) => {};
    activity.runningNodes.mockReturnValueOnce(
      new Promise((_resolve, reject) => (failOldLoad = reject)),
    );

    const oldLoad = service.over("24h");
    vi.advanceTimersByTime(30_001);
    await service.over("24h");
    failOldLoad(new Error("connection reset"));
    await expect(oldLoad).rejects.toThrow("connection reset");
    await service.over("24h");

    expect(activity.runningNodes).toHaveBeenCalledTimes(2);
  });

  it("caches each filter on its own", async () => {
    const service = newService();
    await service.over("24h");
    await service.over("24h", market("X"));
    await service.over("24h", market("X"));
    await service.over("24h", { field: "poster", address: "X" });
    await service.over("24h");

    expect(activity.runningNodes.mock.calls.map(([, filter]) => filter)).toEqual([
      undefined,
      market("X"),
      { field: "poster", address: "X" },
    ]);
  });

  it("caches each range on its own, for that range's lifetime", async () => {
    const service = newService();
    await service.over("24h");
    await service.over("3d");
    await service.over("30d");
    expect(activity.runningNodes).toHaveBeenCalledTimes(3);

    vi.advanceTimersByTime(30_001);
    await Promise.all([service.over("24h"), service.over("3d"), service.over("30d")]);
    expect(activity.runningNodes).toHaveBeenCalledTimes(4);

    vi.advanceTimersByTime(5 * 60_000);
    await Promise.all([service.over("3d"), service.over("30d")]);
    expect(activity.runningNodes).toHaveBeenCalledTimes(5);

    vi.advanceTimersByTime(60 * 60_000);
    await service.over("30d");
    expect(activity.runningNodes).toHaveBeenCalledTimes(6);
  });

  it("keeps the 200 most recently used filters", async () => {
    const service = newService();
    for (let i = 0; i < 200; i++) await service.over("24h", market(`Market${i}`));
    await service.over("24h", market("Market0"));
    await service.over("24h", market("Market200"));
    expect(activity.runningNodes).toHaveBeenCalledTimes(201);

    await service.over("24h", market("Market0"));
    expect(activity.runningNodes).toHaveBeenCalledTimes(201);
    await service.over("24h", market("Market1"));
    expect(activity.runningNodes).toHaveBeenCalledTimes(202);
  });
});
