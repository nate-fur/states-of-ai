import { v } from "convex/values";
import { internalMutation, internalQuery, type QueryCtx } from "../_generated/server";
import { invalidate, queueBills } from "./db";

// Reconcile one jurisdiction at a time. No provider calls, even on production.
// A stored text alone is NOT evidence that a bill passed or is still relevant.
async function inspect(ctx: QueryCtx, state: string) {
  const bills = await ctx.db.query("bills").withIndex("by_state", (q) => q.eq("state", state)).collect();
  const skips = await ctx.db.query("legiscanSkips").withIndex("by_state", (q) => q.eq("state", state)).collect();
  const texts = await ctx.db.query("billTexts").withIndex("by_state", (q) => q.eq("state", state)).collect();
  const grades = await ctx.db.query("stateRegulationAreaGrades").withIndex("by_state", (q) => q.eq("state", state)).collect();
  const byId = new Map(bills.map((b) => [b.externalId, b]));
  const byArea = new Map(grades.map((g) => [g.regulationArea, g]));
  const byText = new Map(texts.map((t) => [t.externalId, t]));
  const skipped = new Set(skips.map((s) => s.externalId));
  const stale = new Set<string>();
  for (const bill of bills) {
    for (const key of bill.regulationAreas) {
      const grade = byArea.get(key);
      if (!grade || grade.gradedAt < bill.date) stale.add(key);
    }
  }
  for (const grade of grades) {
    for (const id of grade.basisBillIds) {
      const bill = byId.get(id);
      if (bill?.status !== "enacted" || !bill.regulationAreas.includes(grade.regulationArea)) {
        stale.add(grade.regulationArea);
      }
    }
  }
  return {
    state,
    outsideRubric: skips
      .filter((s) => s.reason.startsWith("about AI, outside every area") && !byId.has(s.externalId))
      .map(({ externalId }) => ({ externalId, textType: byText.get(externalId)?.textType ?? null })),
    interrupted: texts.filter((t) => !byId.has(t.externalId) && !skipped.has(t.externalId)).map((t) => t.externalId),
    textMismatch: bills.filter((b) => byText.get(b.externalId)?.textHash !== b.textHash).map((b) => b.externalId),
    staleGrades: [...stale].sort(),
  };
}

export const plan = internalQuery({
  args: { state: v.string() },
  handler: (ctx, { state }) => inspect(ctx, state),
});

// Re-check eligibility in the transaction. An old plan cannot enqueue arbitrary
// bills, replace a recently repaired record or implicitly widen the backfill.
export const stage = internalMutation({
  args: { state: v.string(), externalIds: v.array(v.string()), gradeKeys: v.array(v.string()) },
  handler: async (ctx, { state, externalIds, gradeKeys }) => {
    if (externalIds.length > 100) throw new Error("Stage at most 100 bills at a time");
    const report = await inspect(ctx, state);
    const eligible = new Set([
      ...report.outsideRubric.map((s) => s.externalId), ...report.interrupted, ...report.textMismatch,
    ]);
    const ids = [...new Set(externalIds)].filter((id) => eligible.has(id));
    const keys = report.staleGrades.filter((key) => gradeKeys.includes(key));
    await queueBills(ctx, state, ids);
    await invalidate(ctx, state, keys);
    return { state, externalIds: ids, gradeKeys: keys };
  },
});
