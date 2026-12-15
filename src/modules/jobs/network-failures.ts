import type {
  FailureCauseCount,
  FailureCauseExample,
  FailureCauseShare,
  FailureKind,
} from "../../repositories/failure-causes.repository";

export type FailureCause = FailureCauseCount & {
  posters: { poster: string; jobs: number }[];
  nodeAddresses: string[];
  markets: { market: string; jobs: number }[];
  exampleJobs: string[];
};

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

function mostFirst<T extends { address: string; jobs: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.jobs - a.jobs || a.address.localeCompare(b.address));
}
