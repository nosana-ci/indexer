import NetworkActivityRepository from "../../repositories/network-activity.repository";
import FailureCausesRepository from "../../repositories/failure-causes.repository";
import JobSeriesRepository from "../../repositories/job-series.repository";
import type { JobFilter } from "../../repositories/job-filter";
import type { TimeWindow } from "../../repositories/job-windows";
import {
  marketActivity,
  totalActivity,
  type JobActivity,
  type MarketActivity,
} from "./network-markets";
import { posterActivity, seriesPoints, type Point, type PosterActivity } from "./network-posters";
import { failureCauses, type FailureCause } from "./network-failures";
import { ExpiringCache } from "./expiring-cache";
import {
  rangeCacheTtlMs,
  rangePlan,
  type BucketedWindow,
  type NetworkRange,
  type RangePlan,
} from "./network-ranges";
import type { TimeBucket } from "../../repositories/time-bucket";

export type NetworkActivity = {
  asOf: number;
  /** Where the range starts; totals, markets and posters count from here, the series from its bucket. */
  since: number;
  range: NetworkRange;
  bucketSeconds: number;
  totals: JobActivity;
  /** Null for ranges without a comparison window. */
  totalsPrevious: JobActivity | null;
  markets: MarketActivity[];
  runningNodes: string[];
  posters: PosterActivity[];
  series: Point[];
  seriesPrevious: Point[] | null;
  failureCauses: FailureCause[];
};

// One entry per range and filter, and any address can be asked for, so the oldest are dropped.
const CACHE_MAX_ENTRIES = 200;
const TOP_FAILURE_CAUSES = 5;
const EXAMPLE_JOBS_PER_CAUSE = 3;

/**
 * What jobs did across the network over a range, per market, per poster and in
 * total, with its comparison window, and what runs and waits now; optionally
 * only one market's, poster's or node's jobs.
 */
export class NetworkActivityService {
  private readonly cache = new ExpiringCache<NetworkActivity>(CACHE_MAX_ENTRIES);

  constructor(
    private readonly activity = new NetworkActivityRepository(),
    private readonly failures = new FailureCausesRepository(),
    private readonly series = new JobSeriesRepository(),
  ) {}

  over(range: NetworkRange, filter?: JobFilter): Promise<NetworkActivity> {
    const key = filter ? `${range}|${filter.field}:${filter.address}` : range;
    return this.cache.get(key, rangeCacheTtlMs(range), () => this.load(range, filter));
  }

  private async load(range: NetworkRange, filter: JobFilter | undefined): Promise<NetworkActivity> {
    const asOf = Math.floor(Date.now() / 1000);
    const plan = await rangePlan(range, asOf, () => this.activity.firstJobStart(filter));
    const [current, previous, failures] = await Promise.all([
      this.current(plan, filter),
      plan.previous ? this.previous(plan.previous, plan.bucket, filter) : null,
      this.failuresWithin(plan.window, filter),
    ]);
    return {
      asOf,
      since: plan.window.since,
      range,
      bucketSeconds: plan.bucket.seconds,
      ...current,
      totalsPrevious: previous?.totals ?? null,
      seriesPrevious: previous?.series ?? null,
      ...failures,
    };
  }

  private async current({ window, starts, bucket }: RangePlan, filter?: JobFilter) {
    const now = window.until;
    const seriesWindow = { since: starts[0], until: now };
    const [byMarket, byPoster, waiting, runningNodes, outcomes, gpuSeconds] = await Promise.all([
      this.activity.activityBy("market", window, filter),
      this.activity.activityBy("poster", window, filter),
      this.activity.waiting(now, filter),
      this.activity.runningNodes(now, filter),
      this.series.outcomes(seriesWindow, bucket, filter),
      this.series.gpuSeconds(seriesWindow, bucket, filter),
    ]);
    const markets = marketActivity(byMarket, waiting, now);
    return {
      totals: totalActivity(markets),
      markets,
      runningNodes,
      posters: posterActivity({ activity: byPoster, waiting, outcomes, gpuSeconds }, starts),
      series: seriesPoints(outcomes, gpuSeconds, starts),
    };
  }

  /** The comparison window's totals and series; nothing runs or waits in the past. */
  private async previous(
    { window, starts }: BucketedWindow,
    bucket: TimeBucket,
    filter?: JobFilter,
  ): Promise<{ totals: JobActivity; series: Point[] }> {
    const seriesWindow = { since: starts[0], until: window.until };
    const [totals, outcomes, gpuSeconds] = await Promise.all([
      this.activity.windowTotals(window, filter),
      this.series.outcomes(seriesWindow, bucket, filter),
      this.series.gpuSeconds(seriesWindow, bucket, filter),
    ]);
    return {
      totals: { ...totals, running: 0, waiting: 0 },
      series: seriesPoints(outcomes, gpuSeconds, starts),
    };
  }

  /**
   * The top causes of the window's failed jobs. Their shares and examples are read for those causes
   * only, since every cause over a long window can mean hundreds of thousands of rows.
   */
  private async failuresWithin(window: TimeWindow, filter: JobFilter | undefined) {
    const { since } = window;
    const causes = await this.failures.topCauses(since, TOP_FAILURE_CAUSES, filter);
    const top = causes.map((c) => c.cause);
    if (top.length === 0) return { failureCauses: [] };
    const [posters, nodes, markets, examples] = await Promise.all([
      this.failures.sharesBy("poster", since, top, filter),
      this.failures.sharesBy("node", since, top, filter),
      this.failures.sharesBy("market", since, top, filter),
      this.failures.examples(since, top, EXAMPLE_JOBS_PER_CAUSE, filter),
    ]);
    return { failureCauses: failureCauses({ causes, posters, nodes, markets, examples }) };
  }
}
