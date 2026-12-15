import type {
  FailureCauseCount,
  FailureCauseExample,
  FailureCauseShare,
  FailureKind,
} from "../../repositories/failure-causes.repository";
import type { NodeFinished } from "../../repositories/network-activity.repository";
import { sumOf } from "./network-markets";

export type FailureCause = FailureCauseCount & {
  posters: { poster: string; jobs: number }[];
  nodeAddresses: string[];
  markets: { market: string; jobs: number }[];
  exampleJobs: string[];
};

/** A node by its "node"-kind failures; `finished` counts all its finished jobs, failed ones included. */
export type FailingNode = { node: string; failed: number; finished: number; markets: string[] };

export type FailureSources = {
  causes: FailureCauseCount[];
  posters: FailureCauseShare[];
  nodes: FailureCauseShare[];
  markets: FailureCauseShare[];
  /** Newest first. */
  examples: FailureCauseExample[];
};

const CAUSE_NODES = 10;

/** Each cause with who posted its jobs, where they ran and its newest jobs. */
export function failureCauses(sources: FailureSources): FailureCause[] {
  return sources.causes.map((cause) => {
    const ofCause = <T extends { cause: string; kind: FailureKind }>(rows: T[]) =>
      rows.filter((row) => row.cause === cause.cause && row.kind === cause.kind);
    return {
      ...cause,
      posters: mostFirst(ofCause(sources.posters)).map(({ address, jobs }) => ({
        poster: address,
        jobs,
      })),
      nodeAddresses: mostFirst(ofCause(sources.nodes))
        .slice(0, CAUSE_NODES)
        .map((row) => row.address),
      markets: mostFirst(ofCause(sources.markets)).map(({ address, jobs }) => ({
        market: address,
        jobs,
      })),
      exampleJobs: ofCause(sources.examples).map((row) => row.job),
    };
  });
}

/** The `limit` nodes with the most "node"-kind failures, most first. */
export function mostFailingNodes(
  nodeShares: FailureCauseShare[],
  limit: number,
): { node: string; failed: number }[] {
  return [...nodeFailuresByNode(nodeShares)]
    .map(([node, jobs]) => ({ node, failed: jobs }))
    .sort((a, b) => b.failed - a.failed || a.node.localeCompare(b.node))
    .slice(0, limit);
}

/** Each node's "node"-kind failures, summed over causes. */
export function nodeFailuresByNode(nodeShares: FailureCauseShare[]): Map<string, number> {
  const failed = new Map<string, number>();
  for (const row of nodeShares) {
    if (row.kind === "node") failed.set(row.address, (failed.get(row.address) ?? 0) + row.jobs);
  }
  return failed;
}

/** The failing nodes with their finished jobs and the markets those ran in. */
export function failingNodes(
  nodes: { node: string; failed: number }[],
  finished: NodeFinished[],
): FailingNode[] {
  return nodes.map(({ node, failed }) => {
    const rows = finished.filter((row) => row.node === node);
    return {
      node,
      failed,
      finished: sumOf(rows, (row) => row.finished),
      markets: rows.map((row) => row.market).sort(),
    };
  });
}

function mostFirst<T extends { address: string; jobs: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.jobs - a.jobs || a.address.localeCompare(b.address));
}
