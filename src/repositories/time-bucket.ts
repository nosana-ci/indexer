/**
 * Series buckets: `seconds` long, starting `offsetSeconds` after the epoch
 * and every `seconds` from there, all in UTC.
 */
export type TimeBucket = { seconds: number; offsetSeconds: number };

/** The start of the bucket holding `time`; the queries compute the same in SQL. */
export function bucketStartOf(time: number, { seconds, offsetSeconds }: TimeBucket): number {
  return Math.floor((time - offsetSeconds) / seconds) * seconds + offsetSeconds;
}
