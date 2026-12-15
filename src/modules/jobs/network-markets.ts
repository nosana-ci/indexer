import type {
  ActivityCounts,
  GroupActivity,
  WaitingJobs,
} from "../../repositories/network-activity.repository";

/** Activity counts plus the jobs queued for a node now. */
export type JobActivity = ActivityCounts & { waiting: number };

export type MarketActivity = JobActivity & {
  market: string;
  waitingLongestSeconds: number | null;
};

const EMPTY_ACTIVITY: ActivityCounts = { finished: 0, failed: 0, gpuHours: 0, running: 0 };

/**
 * Every market with activity or waiting jobs, in address order. A market's
 * longest wait is that of its oldest queued job, or null when none waits.
 */
export function marketActivity(
  activity: GroupActivity[],
  waiting: WaitingJobs[],
  now: number,
): MarketActivity[] {
  const byMarket = new Map(activity.map(({ group, ...counts }) => [group, counts]));
  const markets = new Set([...byMarket.keys(), ...waiting.map((entry) => entry.market)]);
  return [...markets].sort().map((market) => {
    const queued = waiting.filter((entry) => entry.market === market);
    const oldest = Math.min(...queued.map((entry) => entry.oldestListedAt));
    return {
      market,
      ...(byMarket.get(market) ?? EMPTY_ACTIVITY),
      waiting: sumOf(queued, (entry) => entry.jobs),
      waitingLongestSeconds: queued.length ? now - oldest : null,
    };
  });
}

/** The network's totals: every market's counts summed. */
export function totalActivity(markets: MarketActivity[]): JobActivity {
  const keys = [...Object.keys(EMPTY_ACTIVITY), "waiting"] as (keyof JobActivity)[];
  return Object.fromEntries(
    keys.map((key) => [key, sumOf(markets, (market) => market[key])]),
  ) as JobActivity;
}

export function sumOf<T>(items: T[], value: (item: T) => number): number {
  return items.reduce((total, item) => total + value(item), 0);
}
