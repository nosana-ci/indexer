import { describe, expect, it } from "vitest";

import { failureCauses, mostFailingNodes } from "../../../src/modules/jobs/network-failures";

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

describe("mostFailingNodes", () => {
  it("sums each node's node-kind failures over causes and keeps the top 10", () => {
    const shares = [
      ...Array.from({ length: 11 }, (_, i) => node(i, 10)),
      { ...diskFull, cause: "no gpu", address: "Node10", jobs: 1 },
      { cause: "exit 1 in run", kind: "program" as const, address: "Node0", jobs: 100 },
    ];

    const result = mostFailingNodes(shares, 10);

    expect(result).toHaveLength(10);
    expect(result[0]).toEqual({ node: "Node10", failed: 11 });
    expect(result.find((entry) => entry.node === "Node0")).toEqual({ node: "Node0", failed: 10 });
    expect(result.map((entry) => entry.node)).not.toContain("Node9");
  });
});
