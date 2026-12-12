import { query } from "./_generated/server";
import { v } from "convex/values";
import { reviewedCitations } from "./legiscan/citationReviews";

export const list = query({
  args: { state: v.optional(v.string()) },
  handler: async (ctx, { state }) => {
    const rows = state
      ? await ctx.db.query("bills").withIndex("by_state", (q) => q.eq("state", state)).collect()
      : await ctx.db.query("bills").collect();
    return rows.sort((a, b) => b.date.localeCompare(a.date));
  },
});

/**
 * Everything the bill panel and Bill Reader need for one bill: the bill,
 * its per-area summaries and takeaways, and a short-lived URL for the
 * stored plain text (null when no text is on file).
 */
export const detail = query({
  args: { state: v.string(), externalId: v.optional(v.string()), number: v.optional(v.string()) },
  handler: async (ctx, { state, externalId, number }) => {
    // Numbers repeat across sessions. Only accept legacy links when there
    // is exactly one match; never fall back to a number on an ID miss.
    if ((externalId === undefined) === (number === undefined)) return null;
    const matches = externalId !== undefined
      ? await ctx.db.query("bills")
          .withIndex("by_external_id", (q) => q.eq("externalId", externalId))
          .take(2)
      : await ctx.db.query("bills")
          .withIndex("by_state", (q) => q.eq("state", state))
          .filter((q) => q.eq(q.field("number"), number))
          .take(2);
    if (matches.length !== 1 || matches[0].state !== state) return null;
    const bill = matches[0];

    const areaRows = await ctx.db
      .query("billRegulationAreas")
      .withIndex("by_external_id", (q) => q.eq("externalId", bill.externalId))
      .filter((q) => q.eq(q.field("state"), state))
      .filter((q) => q.eq(q.field("textHash"), bill.textHash))
      .collect();
    const textRow = await ctx.db
      .query("billTexts")
      .withIndex("by_external_id", (q) => q.eq("externalId", bill.externalId))
      .filter((q) => q.eq(q.field("state"), state))
      .unique();
    // Legacy partial writes may point to a newer revision than the citations.
    const url = textRow?.textHash === bill.textHash ? await ctx.storage.getUrl(textRow.storageId) : null;

    return {
      bill,
      regulationAreas: areaRows.map(reviewedCitations).map((r) => ({
        regulationArea: r.regulationArea,
        summary: r.summary,
        citationVersion: r.citationVersion,
        takeaways: r.takeaways,
      })),
      text:
        textRow && url
          ? {
              url,
              textHash: textRow.textHash,
              mime: textRow.mime,
              sectionCount: textRow.sectionCount,
              subdivisionCount: textRow.subdivisionCount,
              wordCount: textRow.wordCount,
              textDate: textRow.textDate,
              textType: textRow.textType,
            }
          : null,
    };
  },
});
