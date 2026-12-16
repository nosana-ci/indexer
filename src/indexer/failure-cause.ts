/**
 * Who a failure points at: "node" when the result carries error text (the node
 * could not run or report the job), "program" when an operation exited with a
 * code (the job's own program failed), "unknown" otherwise. A failed operation
 * with only an error message stays "unknown": the node or the poster's image
 * may be at fault.
 */
export type FailureKind = "node" | "program" | "unknown";

/** Why a job failed, read from its result; `cause` is null when the result says nothing. */
export type FailureCause = { cause: string | null; kind: FailureKind };

// Error text can carry whole stack traces; the cause is a label, so it is cut short.
const CAUSE_MAX_LENGTH = 200;

/**
 * The cause and kind of a failed job from its stored result, which may also be
 * a JSON string holding the result. The first of: the result's first error, the
 * first failed operation with an exit code, the first failed operation's error
 * message.
 */
export function failureCause(storedResult: unknown): FailureCause {
  const result = asRecord(
    typeof storedResult === "string" ? parseJson(storedResult) : storedResult,
  );
  const errorText = causeText(textOf(arrayOf(result?.errors)[0]));
  if (errorText) return { cause: errorText, kind: "node" };

  const failedOps = arrayOf(result?.opStates)
    .map(asRecord)
    .filter((op): op is Record<string, unknown> => op?.status === "failed");
  const exited = failedOps.find((op) => textOf(op.exitCode) !== null);
  if (exited) {
    // The operation id comes from the poster's job definition, so this is cut like any error text.
    const exitText = `exit ${textOf(exited.exitCode)} in ${textOf(exited.operationId) ?? "?"}`;
    return { cause: causeText(exitText), kind: "program" };
  }

  const firstFailed = failedOps[0];
  const message = firstFailed
    ? (textOf(asRecord(arrayOf(firstFailed.errors)[0])?.message) ??
      textOf(asRecord(firstFailed.error)?.message))
    : null;
  return { cause: causeText(message), kind: "unknown" };
}

// A value as text: strings as they are, other JSON written out; null for null or missing.
function textOf(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

// Error text as a cause: its first line, cut short; null when there is none.
function causeText(text: string | null): string | null {
  if (text === null) return null;
  const firstLine = [...text.split("\n", 1)[0]].slice(0, CAUSE_MAX_LENGTH).join("");
  return firstLine === "" ? null : firstLine;
}

const arrayOf = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
