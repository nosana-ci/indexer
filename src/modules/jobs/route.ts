import { Elysia, t } from "elysia";
import {
  getByAddressParams,
  jobResponse,
  jobBatchItemResponse,
  jobEventsResponse,
  GetJobsQuery,
  GetJobsCountQuery,
  GetLongRunningJobsQuery,
  JobsCountResponse,
  GetJobOutcomesQuery,
  JobOutcomesResponse,
  NetworkActivityResponse,
  GetNetworkActivityQuery,
  NetworkFilterErrorResponse,
  NetworkNodesResponse,
  GetNetworkNodesQuery,
  AuthErrorResponse,
  JobsListResponse,
  RunningJobsResponse,
  RunningNodesResponse,
  LongRunningJobsResponse,
  JobsStatsResponse,
  JobTimestampsResponse,
} from "./model";
import { JobsService } from "./service";
import { JobOutcomesService } from "./outcomes.service";
import { NetworkActivityService } from "./network.service";
import { NetworkNodesService } from "./network-nodes.service";
import { NODE_OUTCOMES_RANGE, NodeOutcomesResponse } from "./node-outcomes.model";
import { DEFAULT_NETWORK_RANGE } from "./network-ranges";
import { adminReadGuard } from "../../middleware/admin-session";
import type { JobField, JobFilter } from "../../repositories/job-filter";
import {
  jobsRateLimit,
  jobsHourlyRateLimit,
  jobsDailyRateLimit,
} from "../../middleware/rate-limit";

const jobsService = new JobsService();
const jobOutcomesService = new JobOutcomesService();
const networkActivityService = new NetworkActivityService();
const networkNodesService = new NetworkNodesService();
const NETWORK_FILTER_FIELDS: JobField[] = ["market", "poster", "node"];

const jobsRouter = new Elysia({ prefix: "/jobs" })
  .decorate("jobsService", jobsService)
  .group("", (app) =>
    app
      .use(jobsRateLimit())
      .use(jobsHourlyRateLimit())
      .use(jobsDailyRateLimit())
      .get(
        "/",
        async ({ jobsService, query }) => {
          return await jobsService.getJobs(query);
        },
        {
          query: GetJobsQuery,
          response: { 200: JobsListResponse },
          detail: {
            summary: "List jobs",
            description:
              "List jobs with optional filtering by state, market, node, poster, and payer. " +
              "Pass `nextCursor` back as `cursor` to get the next page. " +
              "`offset` is limited to 10,000; use `cursor` to page further.",
            tags: ["Jobs"],
          },
        },
      ),
  )
  .get(
    "/running",
    async ({ jobsService }) => {
      return await jobsService.getRunningJobs();
    },
    {
      response: { 200: RunningJobsResponse },
      detail: {
        summary: "Get running jobs count per market",
        tags: ["Jobs"],
      },
    },
  )
  .get(
    "/running-nodes",
    async ({ query, jobsService }) => {
      return await jobsService.getRunningNodesForMarket(query.market);
    },
    {
      query: t.Object({
        market: t.String({ error: "Please provide 'market' in query params" }),
      }),
      response: { 200: RunningNodesResponse },
      detail: {
        summary: "Get running nodes for a market",
        tags: ["Jobs"],
      },
    },
  )
  .get(
    "/long-running",
    async ({ query, jobsService }) => {
      return await jobsService.getLongRunningJobs(query.market, query.payer);
    },
    {
      query: GetLongRunningJobsQuery,
      response: { 200: LongRunningJobsResponse },
      detail: {
        summary: "Get long-running jobs",
        description:
          "Returns jobs running longer than their timeout, optionally filtered by market or payer",
        tags: ["Jobs"],
      },
    },
  )
  .get(
    "/stats",
    async ({ query, jobsService }) => {
      return await jobsService.getStats(query);
    },
    {
      query: GetJobsQuery,
      response: { 200: JobsStatsResponse },
      detail: {
        summary: "Get job statistics",
        description:
          "Get aggregated job statistics with optional grouping and time series (filter by market, node, poster, payer)",
        tags: ["Jobs"],
      },
    },
  )
  .get(
    "/stats/timestamps",
    async ({ query, jobsService }) => {
      return await jobsService.getTimestamps(
        query.period ? parseInt(query.period) : (365 / 12) * 24 * 3600,
      );
    },
    {
      query: t.Object({
        period: t.Optional(t.String()),
      }),
      response: { 200: JobTimestampsResponse },
      detail: {
        summary: "Get job timestamps",
        tags: ["Jobs"],
      },
    },
  )
  .get(
    "/stats/timestamps-hours",
    async ({ query, jobsService }) => {
      return await jobsService.getDurationTimestamps(
        query.period ? parseInt(query.period) : (365 / 12) * 24 * 3600,
      );
    },
    {
      query: t.Object({
        period: t.Optional(t.String()),
      }),
      response: { 200: JobTimestampsResponse },
      detail: {
        summary: "Get GPU compute hours over time",
        description:
          "Time series of GPU compute hours (sum of effective completed-job runtime) bucketed by period, mirroring /stats/timestamps but with hours instead of job counts.",
        tags: ["Jobs"],
      },
    },
  )
  .get(
    "/count",
    async ({ query, jobsService }) => {
      return await jobsService.getJobsCount(query);
    },
    {
      query: GetJobsCountQuery,
      response: { 200: JobsCountResponse },
      detail: {
        summary: "Count jobs",
        description:
          "Get total job count and counts per state (QUEUED, RUNNING, COMPLETED, STOPPED), with optional filtering by market, node, project, and payer",
        tags: ["Jobs"],
      },
    },
  )
  .get("/outcomes", ({ query }) => jobOutcomesService.lastHours(query), {
    query: GetJobOutcomesQuery,
    response: { 200: JobOutcomesResponse },
    detail: {
      summary: "Job outcomes over recent hours",
      description:
        "Jobs that finished in the last `hours` (default 24) with a result status, and how many of " +
        "them failed, with optional filtering by market, node and poster.",
      tags: ["Jobs"],
    },
  })
  .get(
    "/node-outcomes",
    async () =>
      (await networkNodesService.over(NODE_OUTCOMES_RANGE)).map(
        ({ node, finished, failed, nodeFailed }) => ({
          node,
          finished,
          failed,
          nodeFailed,
        }),
      ),
    {
      response: { 200: NodeOutcomesResponse },
      detail: {
        summary: "Job outcomes per node over 7 days",
        description:
          "For every node with a job finished over the last 7 days: jobs finished and failed, counted " +
          'as in /jobs/network, and failures of kind "node". Counts only, so public: every job, its ' +
          "node and its result are on chain. /jobs/network/nodes adds the failures per poster, for " +
          "admins. Cached as /jobs/network for 7d.",
        tags: ["Jobs"],
      },
    },
  )
  .get(
    "/network",
    ({ query, set }) => {
      const filters = NETWORK_FILTER_FIELDS.flatMap((field): JobFilter[] => {
        const address = query[field];
        return address === undefined ? [] : [{ field, address }];
      });
      if (filters.length > 1) {
        set.status = 400;
        const given = filters.map((filter) => filter.field).join(", ");
        return { message: `At most one of market, poster and node; got ${given}` };
      }
      return networkActivityService.over(query.range ?? DEFAULT_NETWORK_RANGE, filters[0]);
    },
    {
      // Names the top job posters, so admins only; the check runs before the shared cache.
      beforeHandle: adminReadGuard,
      query: GetNetworkActivityQuery,
      response: {
        200: NetworkActivityResponse,
        400: NetworkFilterErrorResponse,
        401: AuthErrorResponse,
        403: AuthErrorResponse,
      },
      detail: {
        summary: "Network activity now",
        description:
          "Over the `range` (default 24h), per market and in total: jobs finished and failed and " +
          "GPU hours in use, with jobs running and waiting now; the nodes running a job; the top " +
          "posters by GPU hours and the whole network with a series per bucket; the same totals " +
          "and series over the comparison window; the top failure causes. Counted the same way as the network alerts; cached 30 seconds for 24h, 5 " +
          "minutes for 3d and 7d, an hour for 30d and longer. With `market`, `poster` or `node` " +
          "(at most one; 400 otherwise) " +
          "every figure counts only that market's, poster's or node's jobs. " +
          "Admin only: send `Authorization: Bearer <admin session token>` with the " +
          "admin:host-manager:read scope; 401 without a valid token, 403 without the scope.",
        tags: ["Jobs"],
      },
    },
  )
  .get(
    "/network/nodes",
    ({ query }) => networkNodesService.over(query.range ?? DEFAULT_NETWORK_RANGE),
    {
      // Pairs nodes with their failure counts, so admins only, like /network.
      beforeHandle: adminReadGuard,
      query: GetNetworkNodesQuery,
      response: { 200: NetworkNodesResponse, 401: AuthErrorResponse, 403: AuthErrorResponse },
      detail: {
        summary: "Job outcomes per node",
        description:
          "For every node with a job finished over the `range` (default 24h): jobs finished and " +
          'failed, counted as in /jobs/network, and failures of kind "node". Cached and ' +
          "admin only, as /jobs/network.",
        tags: ["Jobs"],
      },
    },
  )
  .post(
    "/batch",
    async ({ body, jobsService }) => {
      return await jobsService.getJobsByAddresses(body.addresses, body.limit ?? 100);
    },
    {
      body: t.Object({
        addresses: t.Array(t.String(), { minItems: 1, maxItems: 100 }),
        limit: t.Optional(t.Numeric({ minimum: 1, maximum: 100 })),
      }),
      response: { 200: t.Array(jobBatchItemResponse) },
      detail: {
        summary: "Get jobs by addresses",
        description:
          "Retrieve multiple jobs by a list of addresses (full job fields except jobDefinition and jobResult). Maximum of 100 addresses per request.",
        tags: ["Jobs"],
      },
    },
  )
  .get(
    "/:address/events",
    async ({ params: { address }, jobsService }) => {
      return await jobsService.getEventsByAddress(address);
    },
    {
      params: getByAddressParams,
      response: { 200: jobEventsResponse },
      detail: {
        summary: "Get a job's on-chain transaction events",
        description:
          "Returns the decoded Nosana Jobs instructions recorded for a job (list, delist, work/pickup, extend, end/stop, finish, complete), oldest first, with typed event data in `data` (e.g. Extend → { timeout } where timeout is the job's new absolute timeout after extending). Events are indexed going forward only, so an older job may return an empty list. \n\nA `Work` event isn't always a real on-chain instruction: a job matched instantly against an already-queued node has no separate Work instruction (the program matches it inside List itself), so one is synthesized so `type === \"Work\"` still marks when the job started running. Synthesized events are flagged with `data.synthetic: true`.",
        tags: ["Jobs", "mcp"],
      },
    },
  )
  .get(
    "/:address",
    async ({ params: { address }, jobsService }) => {
      return await jobsService.getByAddress(address);
    },
    {
      params: getByAddressParams,
      response: {
        200: jobResponse,
        404: t.Object({
          message: t.String(),
        }),
      },
      detail: {
        summary: "Get job by address",
        description: "Retrieve a job account by its address",
        tags: ["Jobs", "mcp"],
      },
    },
  );

export default jobsRouter;
