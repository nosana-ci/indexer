import JobOutcomesRepository from "../../repositories/job-outcomes.repository";
import type { GetJobOutcomesQuery } from "./model";

const HOUR_SECONDS = 3600;

/** How the jobs that finished in a recent window turned out. */
export class JobOutcomesService {
  constructor(private readonly repository = new JobOutcomesRepository()) {}

  async lastHours(query: typeof GetJobOutcomesQuery.static) {
    const since = Math.floor(Date.now() / 1000) - (query.hours ?? 24) * HOUR_SECONDS;
    const outcomes = await this.repository.countSince({
      since,
      market: query.market,
      node: query.node,
      poster: query.poster,
    });
    return { since, ...outcomes };
  }
}
