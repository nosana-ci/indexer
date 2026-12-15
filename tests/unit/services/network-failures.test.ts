import { describe, expect, it } from "vitest";

import { failureCauses } from "../../../src/modules/jobs/network-failures";

const diskFull = { cause: "disk full", kind: "node" as const };
const node = (i: number, jobs: number) => ({ ...diskFull, address: `Node${i}`, jobs });

describe("failureCauses", () => {
  it("names at most 10 nodes per cause, most failures first", () => {
    const nodes = Array.from({ length: 12 }, (_, i) => node(i, i + 1));

    const [cause] = failureCauses({
      causes: [{ ...diskFull, jobs: 78, nodes: 12 }],
      posters: [],
      nodes,
      markets: [],
      examples: [],
    });

    expect(cause.nodeAddresses).toEqual([
      "Node11",
      "Node10",
      "Node9",
      "Node8",
      "Node7",
      "Node6",
      "Node5",
      "Node4",
      "Node3",
      "Node2",
    ]);
  });
});
