import { query } from "./_generated/server";
import { v } from "convex/values";
import { publishedTakeaways } from "./legiscan/citationReviews";

export const list = query({
  args: { state: v.optional(v.string()) },
  handler: async (ctx, { state }) => {
    const query = ctx.db.query("billRegulationAreas");
    const rows = state
      ? await query.withIndex("by_state_area", (q) => q.eq("state", state)).collect()
      : await query.collect();
    return rows.map((r) => ({ ...r, takeaways: publishedTakeaways(r) })).filter((r) => r.takeaways.length);
  },
});

/** One line per bill x area, without the takeaway text, for the map. */
export const summaries = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("billRegulationAreas").collect();
    return rows.map((r) => ({
      externalId: r.externalId,
      state: r.state,
      regulationArea: r.regulationArea,
      summary: r.summary,
      takeawayCount: publishedTakeaways(r).length,
    }));
  },
});
