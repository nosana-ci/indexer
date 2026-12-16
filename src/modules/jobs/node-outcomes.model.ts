import { t } from "elysia";

/** The range /jobs/node-outcomes counts over. */
export const NODE_OUTCOMES_RANGE = "7d";

export const NodeOutcomesResponse = t.Array(
  t.Object({
    node: t.String(),
    finished: t.Number({
      description: "Jobs the node finished over the last 7 days with a result status.",
    }),
    failed: t.Number({ description: "Of those, failed jobs as in /jobs/network `totals`." }),
    nodeFailed: t.Number({
      description:
        'Of those, failures whose cause is of kind "node" (see /jobs/network `failureCauses`).',
    }),
  }),
  { description: "Every node with a job finished over the last 7 days, in address order." },
);
