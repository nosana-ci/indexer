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
    // The unique key leads with date, so without this a read scans every
    // node's rows for each day in the range.
    nodeDateIdx: index("idx_daily_earnings_node_date").on(table.node, table.date),
  }),
);

export type InsertDailyEarning = typeof dailyEarnings.$inferInsert;
export type SelectDailyEarning = typeof dailyEarnings.$inferSelect;
