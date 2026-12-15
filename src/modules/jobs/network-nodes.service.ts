import NetworkActivityRepository from "../../repositories/network-activity.repository";
import FailureCausesRepository, {
  type NodePosterFailures,
} from "../../repositories/failure-causes.repository";
import { ExpiringCache } from "./expiring-cache";
import { NETWORK_RANGES, rangeCacheTtlMs, rangePlan, type NetworkRange } from "./network-ranges";

/**
 * A node's finished and failed jobs over a range; `nodeFailed` counts failures of kind "node".
 * `failures` splits the failed ones by poster and market, so a caller that trusts some posters'
 * jobs can count all of their failures against the node, per node or per market.
 */
export type NodeJobOutcomes = {
  node: string;
  finished: number;
  failed: number;
  nodeFailed: number;
  failures: { poster: string; market: string; failed: number; nodeFailed: number }[];
};

/** Per-node job outcomes, for summing per operator. */
export class NetworkNodesService {
  private readonly cache = new ExpiringCache<NodeJobOutcomes[]>(NETWORK_RANGES.length);

  constructor(
    private readonly activity = new NetworkActivityRepository(),
    private readonly failures = new FailureCausesRepository(),
  ) {}

  /** Every node with a job finished over the range, in address order. */
  over(range: NetworkRange): Promise<NodeJobOutcomes[]> {
    return this.cache.get(range, rangeCacheTtlMs(range), () => this.load(range));
  }

  private async load(range: NetworkRange): Promise<NodeJobOutcomes[]> {
    const { window } = await rangePlan(range, Math.floor(Date.now() / 1000), () =>
      this.activity.firstJobStart(),
    );
    const [outcomes, failures] = await Promise.all([
      this.activity.outcomesByNode(window),
      this.failures.failuresByNodeAndPoster(window.since),
    ]);
    return withFailuresByPoster(outcomes, failures);
  }
}

/** Each node's outcomes with its failures per poster and market, most first, and their "node"-kind sum. */
export function withFailuresByPoster(
  outcomes: Omit<NodeJobOutcomes, "nodeFailed" | "failures">[],
  failures: NodePosterFailures[],
): NodeJobOutcomes[] {
  const byNode = new Map<string, NodePosterFailures[]>();
  for (const row of failures) byNode.set(row.node, [...(byNode.get(row.node) ?? []), row]);
  return outcomes.map((row) => {
    const posters = (byNode.get(row.node) ?? [])
      .map(({ poster, market, failed, nodeFailed }) => ({ poster, market, failed, nodeFailed }))
      .sort(
        (a, b) =>
          b.failed - a.failed ||
          a.poster.localeCompare(b.poster) ||
          a.market.localeCompare(b.market),
      );
    return {
      ...row,
      nodeFailed: posters.reduce((sum, p) => sum + p.nodeFailed, 0),
      failures: posters,
    };
  });
}
