import { ValidationError } from "../../errors";
import type { DailyEarningsFilter } from "../../repositories/daily-earnings.repository";
import type { DailyEarningsQuery } from "./model";

// One call covers a batch of nodes; the cap keeps the IN list and URL bounded.
export const MAX_DAILY_EARNINGS_ADDRESSES = 100;

// A full leap year, counting both ends.
export const MAX_DAILY_EARNINGS_RANGE_DAYS = 366;

const MS_PER_DAY = 86_400_000;

/**
 * Turns the raw query into a repository filter. Throws a ValidationError unless
 * `nodes` (and `markets`, when given) list 1 to MAX_DAILY_EARNINGS_ADDRESSES
 * non-empty comma-separated addresses, and the dates are real calendar days,
 * in order, covering at most MAX_DAILY_EARNINGS_RANGE_DAYS days.
 */
export function parseDailyEarningsFilter(
  query: typeof DailyEarningsQuery.static,
): DailyEarningsFilter {
  assertDayRange(query.start_date, query.end_date);
  return {
    nodes: parseAddressList(query.nodes, "nodes"),
    markets: query.markets === undefined ? undefined : parseAddressList(query.markets, "markets"),
    startDate: query.start_date,
    endDate: query.end_date,
  };
}

function assertDayRange(startDate: string, endDate: string): void {
  const start = parseUtcDay(startDate, "start_date");
  const end = parseUtcDay(endDate, "end_date");
  if (end < start) {
    throw new ValidationError("'end_date' must not be before 'start_date'");
  }
  if ((end - start) / MS_PER_DAY + 1 > MAX_DAILY_EARNINGS_RANGE_DAYS) {
    throw new ValidationError(
      `The date range may cover at most ${MAX_DAILY_EARNINGS_RANGE_DAYS} days`,
    );
  }
}

// Epoch milliseconds of a YYYY-MM-DD day. The round trip rejects both other
// formats and days Date would roll over, such as 2026-02-30.
function parseUtcDay(value: string, name: string): number {
  const ms = Date.parse(`${value}T00:00:00.000Z`);
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== value) {
    throw new ValidationError(`Invalid '${name}'; use a calendar date as YYYY-MM-DD`);
  }
  return ms;
}

function parseAddressList(value: string, name: string): string[] {
  const addresses = value.split(",").map((address) => address.trim());
  if (addresses.includes("") || addresses.length > MAX_DAILY_EARNINGS_ADDRESSES) {
    throw new ValidationError(
      `'${name}' must list 1 to ${MAX_DAILY_EARNINGS_ADDRESSES} comma-separated addresses`,
    );
  }
  return addresses;
}
