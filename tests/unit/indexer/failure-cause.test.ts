import { describe, expect, it } from "vitest";
import { failureCause } from "../../../src/indexer/failure-cause";

const failedOp = (fields: Record<string, unknown>) => ({
  operationId: "train",
  status: "failed",
  ...fields,
});

describe("failureCause", () => {
  it("points at the node when the result carries error text, first line only", () => {
    expect(
      failureCause({ errors: ["disk full\nat /var/lib"], opStates: [failedOp({ exitCode: 1 })] }),
    ).toEqual({
      cause: "disk full",
      kind: "node",
    });
  });

  it("points at the program when an operation exited with a code", () => {
    expect(
      failureCause({
        errors: [],
        opStates: [{ operationId: "pull", status: "success" }, failedOp({ exitCode: 137 })],
      }),
    ).toEqual({ cause: "exit 137 in train", kind: "program" });
  });

  it("names an operation without an id as ?", () => {
    expect(failureCause({ opStates: [{ status: "failed", exitCode: 2 }] })).toEqual({
      cause: "exit 2 in ?",
      kind: "program",
    });
  });

  it("uses a failed operation's error message, kind unknown, when nothing exited", () => {
    const op = failedOp({
      exitCode: null,
      errors: [{ message: "image not found\nretried 3 times" }],
    });
    expect(failureCause({ errors: [], opStates: [op] })).toEqual({
      cause: "image not found",
      kind: "unknown",
    });
  });

  it("falls back to the operation's single error", () => {
    expect(failureCause({ opStates: [failedOp({ error: { message: "timed out" } })] })).toEqual({
      cause: "timed out",
      kind: "unknown",
    });
  });

  it("reads a result stored as a JSON string", () => {
    expect(failureCause(JSON.stringify({ opStates: [failedOp({ exitCode: 1 })] }))).toEqual({
      cause: "exit 1 in train",
      kind: "program",
    });
  });

  it("writes an error that is not text out as JSON", () => {
    expect(failureCause({ errors: [{ code: 7 }] })).toEqual({ cause: '{"code":7}', kind: "node" });
  });

  it("cuts a cause to 200 characters, the column's size, whichever rule finds it", () => {
    expect(failureCause({ errors: ["x".repeat(500)] }).cause).toHaveLength(200);
    expect(
      failureCause({ opStates: [failedOp({ exitCode: 1, operationId: "o".repeat(300) })] }).cause,
    ).toHaveLength(200);
  });

  it("finds no cause in an empty, malformed or missing result", () => {
    const none = { cause: null, kind: "unknown" };
    expect(failureCause(null)).toEqual(none);
    expect(failureCause("not json")).toEqual(none);
    expect(failureCause({ errors: [""], opStates: "nope" })).toEqual(none);
  });
});
