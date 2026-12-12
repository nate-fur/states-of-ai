import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { query } from "./_generated/server";
import { publishedTakeaways } from "./legiscan/citationReviews";

// The tables the site renders. Preview deployments copy these from
// production through `page` (see seed.ts `fromSource`). Pipeline bookkeeping
// (billTexts, legiscanSkips, apiUsage, pipelineRuns) stays out.
export const SNAPSHOT_TABLES = [
  "states",
  "regulationAreas",
  "facilities",
  "bills",
  "billRegulationAreas",
  "stateRegulationAreaGrades",
] as const;

export const snapshotTable = v.union(...SNAPSHOT_TABLES.map((t) => v.literal(t)));

const MAX_PAGE = 500;

/** Preview seeds use the same publication boundary as the site. */
export const page = query({
  args: { table: snapshotTable, paginationOpts: paginationOptsValidator },
  handler: async (ctx, { table, paginationOpts }) => {
    const result = await ctx.db
      .query(table)
      .paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, MAX_PAGE) });
    return {
      ...result,
      page: result.page.map((row) => "takeaways" in row ? { ...row, takeaways: publishedTakeaways(row) } : row),
    };
  },
});
