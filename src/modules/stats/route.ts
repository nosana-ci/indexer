import { Elysia, t } from "elysia";
import type StatsService from "./service";
import {
  DailyEarningsQuery,
  DailyEarningsResponse,
  EarningsTotalsQuery,
  EarningsHistoryResponse,
  EarningsTotalsResponse,
  GetStatsResponse,
  SpendingHistoryQuery,
  SpendingHistoryResponse,
} from "./model";
import { MAX_ADDRESSES_PER_REQUEST, parseAddressList } from "./address-list";
import { MAX_DAILY_EARNINGS_RANGE_DAYS, parseDailyEarningsFilter } from "./daily-earnings-filter";
import { getNosPrice } from "../../services/price.service";
import { ValidationError } from "../../errors";

export default function statsRouter(statsService: StatsService) {
  return new Elysia({ prefix: "/stats" })
    .get(
      "/price",
      async ({ query }) => {
        const timestamp = resolvePriceTimestamp(query);
        const maxAgeMinutes = query.maxAgeMinutes !== undefined ? Number(query.maxAgeMinutes) : 15;
        const price = await getNosPrice(timestamp, maxAgeMinutes);

        return { price };
      },
      {
        query: t.Object({
          timestamp: t.Optional(t.String()),
          date: t.Optional(t.String()),
          maxAgeMinutes: t.Optional(t.String()),
        }),
        response: {
          200: t.Object({
            price: t.Union([t.Number(), t.Null()]),
          }),
        },
        detail: {
          summary: "Get NOS price for a date or timestamp",
          description:
            "Returns the NOS price (USD). Defaults to current time when neither timestamp nor date is provided. Query: timestamp (Unix seconds), date (YYYY-MM-DD), or omit for now; optional maxAgeMinutes for cache tolerance.",
          tags: ["Stats"],
        },
      },
    )
    .get(
      "/",
      async () => {
        return await statsService.getLatestStats();
      },
      {
        response: { 200: t.Nullable(GetStatsResponse) },
        detail: {
          tags: ["Stats"],
          description: "Get the latest statistics",
        },
      },
    )
    .get(
      "/spending-history",
      async ({ query }) => {
        return await statsService.getSpendingHistory(
          query.address,
          query.start_date,
          query.end_date ?? undefined,
          (query.group_by as "day" | "month") ?? "month",
        );
      },
      {
        query: SpendingHistoryQuery,
        response: { 200: SpendingHistoryResponse },
        detail: {
          tags: ["Stats"],
          description:
            "Flexible endpoint to retrieve spending history with custom date ranges and grouping options.",
        },
      },
    )
    .get(
      "/earning-history",
      async ({ query }) => {
        return await statsService.getNodeEarningsHistory(
          query.address,
          query.start_date,
          query.end_date ?? undefined,
          (query.group_by as "day" | "month") ?? "month",
        );
      },
      {
        query: SpendingHistoryQuery,
        response: { 200: EarningsHistoryResponse },
        detail: {
          tags: ["Stats"],
          description:
            "Flexible endpoint to retrieve earning history of node with custom date ranges and grouping options.",
        },
      },
    )
    .use(dailyEarningsRoute(statsService))
    .use(earningsTotalsRoute(statsService));
}

function dailyEarningsRoute(statsService: StatsService) {
  return new Elysia().get(
    "/daily-earnings",
    async ({ query }) => {
      return await statsService.getDailyEarnings(parseDailyEarningsFilter(query));
    },
    {
      query: DailyEarningsQuery,
      response: { 200: DailyEarningsResponse },
      detail: {
        summary: "List daily node earnings",
        description:
          "USD earned from completed jobs per UTC day, node and market, for up to " +
          `${MAX_ADDRESSES_PER_REQUEST} nodes and at most ${MAX_DAILY_EARNINGS_RANGE_DAYS} ` +
          "days (both dates inclusive), optionally filtered by `markets` (up to " +
          `${MAX_ADDRESSES_PER_REQUEST}). Only days with earnings are returned, ordered by ` +
          "date, node, then market.",
        tags: ["Stats"],
      },
    },
  );
}

function earningsTotalsRoute(statsService: StatsService) {
  return new Elysia().get(
    "/earnings-totals",
    async ({ query }) => {
      return await statsService.getEarningsTotals(parseAddressList(query.nodes, "nodes"));
    },
    {
      query: EarningsTotalsQuery,
      response: { 200: EarningsTotalsResponse },
      detail: {
        summary: "Total earnings per node",
        description:
          "USD earned from completed jobs over all time, for up to " +
          `${MAX_ADDRESSES_PER_REQUEST} nodes. Every distinct node asked for is in the ` +
          "results, in the order asked, with 0 for a node that has not earned.",
        tags: ["Stats"],
      },
    },
  );
}

// Unix seconds to price at: `timestamp` wins over `date`; neither means now.
function resolvePriceTimestamp(query: { timestamp?: string; date?: string }): number {
  if (query.timestamp !== undefined) {
    const timestamp = Number(query.timestamp);
    if (Number.isNaN(timestamp) || timestamp <= 0) {
      throw new ValidationError("Invalid 'timestamp'");
    }
    return timestamp;
  }
  if (query.date !== undefined) {
    const d = new Date(query.date + "T00:00:00.000Z");
    if (Number.isNaN(d.getTime())) {
      throw new ValidationError("Invalid 'date'; use YYYY-MM-DD");
    }
    return d.getTime() / 1000;
  }
  return Math.floor(Date.now() / 1000);
}
