import { pgTable, varchar, numeric, serial, date, unique, index } from "drizzle-orm/pg-core";
import { MAX_PUBKEY_LENGTH } from "../constants";

export const dailyEarnings = pgTable(
  "daily_earnings",
  {
    id: serial("id").primaryKey(),
    date: date("date").notNull(),
    node: varchar("node", { length: MAX_PUBKEY_LENGTH }).notNull(),
    market: varchar("market", { length: MAX_PUBKEY_LENGTH }).notNull(),
    totalEarnedUsd: numeric("total_earned_usd").notNull().default("0"),
  },
  (table) => ({
    dailyEarningsUnique: unique("daily_earnings_unique").on(table.date, table.node, table.market),
    // Earnings are read by node, over a date range or all time (GET
    // /stats/daily-earnings, /stats/earnings-totals, /stats/earning-history).
    // Rows are written day by day, so one node's rows sit on nearly every page
    // of the table, and the unique key leads with date. Carrying market and
    // total_earned_usd lets those reads come from the index alone instead of
    // touching most of the table: for 100 nodes over 3M rows, all-time totals
    // read 744 pages instead of 26,000.
    nodeCoverIdx: index("idx_daily_earnings_node_cover").on(
      table.node,
      table.date,
      table.market,
      table.totalEarnedUsd,
    ),
  }),
);

export type InsertDailyEarning = typeof dailyEarnings.$inferInsert;
export type SelectDailyEarning = typeof dailyEarnings.$inferSelect;
