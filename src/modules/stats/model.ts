import { t } from "elysia";

export const GetStatsResponse = t.Object({
  date: t.String(),
  usdValueStaked: t.Union([t.String(), t.Null()]),
  nosStaked: t.Union([t.String(), t.Null()]),
  totalXNosStaked: t.Union([t.String(), t.Null()]),
  stakers: t.Union([t.Number(), t.Null()]),
  price: t.Union([t.Number(), t.Null()]),
  marketCap: t.Union([t.Number(), t.Null()]),
  dailyVolume: t.Union([t.Number(), t.Null()]),
  totalSupply: t.Union([t.Number(), t.Null()]),
  fullyDilutedMarketCap: t.Union([t.Number(), t.Null()]),
  circulatingSupply: t.Union([t.Number(), t.Null()]),
  dailyPriceChange: t.Union([t.Number(), t.Null()]),
});

export const SpendingHistoryQuery = t.Object({
  address: t.String(),
  start_date: t.String(),
  end_date: t.Optional(t.String()),
  group_by: t.Optional(t.Union([t.Literal("day"), t.Literal("month")])),
});

export const DailyEarningsQuery = t.Object({
  nodes: t.String({ description: "Comma-separated node addresses" }),
  markets: t.Optional(t.String({ description: "Comma-separated market addresses" })),
  start_date: t.String({ description: "First UTC day, YYYY-MM-DD, inclusive" }),
  end_date: t.String({ description: "Last UTC day, YYYY-MM-DD, inclusive" }),
});

export const DailyEarningsResponse = t.Object({
  results: t.Array(
    t.Object({
      date: t.String(),
      node: t.String(),
      market: t.String(),
      totalEarnedUsd: t.Number(),
    }),
  ),
});

export const EarningsTotalsQuery = t.Object({
  nodes: t.String({ description: "Comma-separated node addresses" }),
});

export const EarningsTotalsResponse = t.Object({
  results: t.Array(
    t.Object({
      node: t.String(),
      totalEarnedUsd: t.Number(),
    }),
  ),
});

export const SpendingHistoryResponse = t.Object({
  userAddress: t.String(),
  startDate: t.String(),
  endDate: t.String(),
  groupBy: t.Union([t.Literal("day"), t.Literal("month")]),
  results: t.Array(
    t.Object({
      period: t.String(),
      total_usd: t.Number(),
      breakdown: t.Array(
        t.Object({
          market: t.String(),
          totalSpent: t.Number(),
        }),
      ),
      daily_breakdown: t.Optional(t.Record(t.String(), t.Record(t.String(), t.Number()))),
    }),
  ),
  forecast: t.Union([t.Number(), t.Null()]),
  comparison: t.Union([
    t.Object({
      prevMonthTotal: t.Number(),
      pctChange: t.Union([t.Number(), t.Null()]),
    }),
    t.Null(),
  ]),
  sameDayComparison: t.Union([
    t.Object({
      sameDayLastMonthSpent: t.Number(),
      currentMonthSpent: t.Number(),
      pctChangeSoFar: t.Optional(t.Number()),
    }),
    t.Null(),
  ]),
  currentMonth: t.Union([
    t.Object({
      currentMonthSpent: t.Number(),
    }),
    t.Null(),
  ]),
});

export const EarningsHistoryResponse = t.Object({
  nodeAddress: t.String(),
  startDate: t.String(),
  endDate: t.String(),
  groupBy: t.Union([t.Literal("day"), t.Literal("month")]),
  results: t.Array(
    t.Object({
      period: t.String(),
      total_usd: t.Number(),
      breakdown: t.Array(
        t.Object({
          market: t.String(),
          totalEarnedUsd: t.Number(),
        }),
      ),
      daily_breakdown: t.Optional(t.Record(t.String(), t.Record(t.String(), t.Number()))),
    }),
  ),
  forecast: t.Union([t.Number(), t.Null()]),
  comparison: t.Union([
    t.Object({
      prevMonthTotal: t.Number(),
      pctChange: t.Union([t.Number(), t.Null()]),
    }),
    t.Null(),
  ]),
  sameDayComparison: t.Union([
    t.Object({
      sameDayLastMonthEarned: t.Number(),
      currentMonthEarned: t.Number(),
      pctChangeSoFar: t.Optional(t.Number()),
    }),
    t.Null(),
  ]),
  totalEarnedAllTime: t.Number(),
  currentMonth: t.Union([
    t.Object({
      currentMonthEarned: t.Number(),
    }),
    t.Null(),
  ]),
});

export type SpendingHistory = typeof SpendingHistoryResponse.static;
export type EarningsHistory = typeof EarningsHistoryResponse.static;

export const ErrorResponse = t.Object({
  name: t.String(),
  message: t.String(),
});
