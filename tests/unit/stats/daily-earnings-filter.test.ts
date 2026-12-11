import { describe, expect, it } from "vitest";
import {
  MAX_DAILY_EARNINGS_RANGE_DAYS,
  parseDailyEarningsFilter,
} from "../../../src/modules/stats/daily-earnings-filter";
import { MAX_ADDRESSES_PER_REQUEST } from "../../../src/modules/stats/address-list";
import { ValidationError } from "../../../src/errors";

const addressList = (prefix: string, n: number) =>
  Array.from({ length: n }, (_, i) => `${prefix}-${i}`).join(",");

function parseDates(start_date: string, end_date: string) {
  return parseDailyEarningsFilter({ nodes: "node-a", start_date, end_date });
}

function parseLists(nodes: string, markets?: string) {
  return parseDailyEarningsFilter({
    nodes,
    markets,
    start_date: "2026-11-01",
    end_date: "2026-11-30",
  });
}

describe("parseDailyEarningsFilter", () => {
  it("maps the query onto the repository filter", () => {
    expect(parseLists("node-a,node-b", "market-x,market-y")).toEqual({
      nodes: ["node-a", "node-b"],
      markets: ["market-x", "market-y"],
      startDate: "2026-11-01",
      endDate: "2026-11-30",
    });
  });

  it("reads a single node without a comma", () => {
    expect(parseLists("node-a").nodes).toEqual(["node-a"]);
  });

  it("trims spaces around addresses", () => {
    expect(parseLists("node-a, node-b ").nodes).toEqual(["node-a", "node-b"]);
  });

  it("leaves markets unset when none are given", () => {
    expect(parseLists("node-a").markets).toBeUndefined();
  });

  it(`accepts ${MAX_ADDRESSES_PER_REQUEST} nodes`, () => {
    expect(parseLists(addressList("node", MAX_ADDRESSES_PER_REQUEST)).nodes).toHaveLength(
      MAX_ADDRESSES_PER_REQUEST,
    );
  });

  it.each([
    ["more than 100", addressList("node", MAX_ADDRESSES_PER_REQUEST + 1)],
    ["an empty string", ""],
    ["an empty entry", "node-a,,node-b"],
    ["a trailing comma", "node-a,"],
    ["only spaces", " "],
  ])("rejects nodes with %s", (_, nodes) => {
    expect(() => parseLists(nodes)).toThrow(ValidationError);
    expect(() => parseLists(nodes)).toThrow("'nodes' must list 1 to 100 comma-separated addresses");
  });

  it.each([
    ["more than 100", addressList("market", MAX_ADDRESSES_PER_REQUEST + 1)],
    ["an empty string", ""],
  ])("rejects markets with %s", (_, markets) => {
    expect(() => parseLists("node-a", markets)).toThrow(
      "'markets' must list 1 to 100 comma-separated addresses",
    );
  });

  it("accepts a single day", () => {
    expect(parseDates("2026-11-01", "2026-11-01").endDate).toBe("2026-11-01");
  });

  it.each([
    ["a non-date", "yesterday"],
    ["an unpadded month", "2026-1-01"],
    ["a US-style date", "11/01/2026"],
    ["a timestamp", "2026-11-01T00:00:00Z"],
    ["month 13", "2026-13-01"],
    ["a day past the month's end", "2026-02-30"],
    ["29 February outside a leap year", "2026-02-29"],
    ["an empty string", ""],
  ])("rejects %s as start_date", (_, value) => {
    expect(() => parseDates(value, "2026-11-01")).toThrow(ValidationError);
    expect(() => parseDates(value, "2026-11-01")).toThrow(/'start_date'/);
  });

  it("rejects an invalid end_date", () => {
    expect(() => parseDates("2026-11-01", "2026-11-31")).toThrow(/'end_date'/);
  });

  it("accepts 29 February in a leap year", () => {
    expect(parseDates("2028-02-29", "2028-02-29").startDate).toBe("2028-02-29");
  });

  it("rejects a reversed range", () => {
    expect(() => parseDates("2026-11-02", "2026-11-01")).toThrow(
      "'end_date' must not be before 'start_date'",
    );
  });

  it(`accepts ${MAX_DAILY_EARNINGS_RANGE_DAYS} days counting both ends`, () => {
    expect(parseDates("2028-01-01", "2028-12-31").endDate).toBe("2028-12-31");
  });

  it(`rejects ${MAX_DAILY_EARNINGS_RANGE_DAYS + 1} days`, () => {
    expect(() => parseDates("2026-01-01", "2027-01-02")).toThrow(/at most 366 days/);
  });
});
