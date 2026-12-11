import { getDb } from "../db/client";
import { and, asc, gte, inArray, lte, sql } from "drizzle-orm";
import { dailyEarnings } from "../db/tables/daily-earnings";

/** Which daily earnings rows to read; dates are inclusive UTC days (YYYY-MM-DD). */
export type DailyEarningsFilter = {
  nodes: string[];
  markets?: string[];
  startDate: string;
  endDate: string;
};

export type DailyEarningRow = {
  date: string;
  node: string;
  market: string;
  totalEarnedUsd: number;
};

export type NodeEarningsTotal = {
  node: string;
  totalEarnedUsd: number;
};

export default class DailyEarningsRepository {
  private get db() {
    return getDb();
  }

  async upsertWithRecalculation(params: {
    date: string;
    node: string;
    market: string;
    totalEarnedUsd: number;
  }): Promise<void> {
    const { date, node, market, totalEarnedUsd } = params;

    await this.db.execute(sql`
      INSERT INTO daily_earnings (date, node, market, total_earned_usd)
      VALUES (${date}, ${node}, ${market}, ${totalEarnedUsd})
      ON CONFLICT (date, node, market) DO UPDATE
      SET total_earned_usd = (
          SELECT COALESCE(SUM((LEAST(sub.time_end - sub.time_start, sub.timeout) / 3600.0) * sub.usd_reward_per_hour), 0)
          FROM jobs AS sub
          WHERE sub.node = ${node}
            AND sub.market = ${market}
            AND date(to_timestamp(sub.time_end) at time zone 'UTC') = ${date}
            AND sub.state = 2
            AND sub.usd_reward_per_hour IS NOT NULL
      )
    `);
  }

  /** The stored rows matching `filter`, ordered by date, node, then market. */
  async findMany(filter: DailyEarningsFilter): Promise<DailyEarningRow[]> {
    return this.db
      .select({
        date: dailyEarnings.date,
        node: dailyEarnings.node,
        market: dailyEarnings.market,
        totalEarnedUsd: sql`${dailyEarnings.totalEarnedUsd}`.mapWith(Number),
      })
      .from(dailyEarnings)
      .where(
        and(
          inArray(dailyEarnings.node, filter.nodes),
          filter.markets ? inArray(dailyEarnings.market, filter.markets) : undefined,
          gte(dailyEarnings.date, filter.startDate),
          lte(dailyEarnings.date, filter.endDate),
        ),
      )
      .orderBy(asc(dailyEarnings.date), asc(dailyEarnings.node), asc(dailyEarnings.market));
  }

  /** All-time earnings of each node that has any; nodes without rows are left out. */
  async sumByNode(nodes: string[]): Promise<NodeEarningsTotal[]> {
    return this.db
      .select({
        node: dailyEarnings.node,
        totalEarnedUsd: sql`sum(${dailyEarnings.totalEarnedUsd})`.mapWith(Number),
      })
      .from(dailyEarnings)
      .where(inArray(dailyEarnings.node, nodes))
      .groupBy(dailyEarnings.node);
  }
}
