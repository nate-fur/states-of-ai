import { v } from "convex/values";
import { internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "../_generated/server";
import { billStatus, verifiedTakeaway } from "../schema";
import { publishedTakeaways, reviewedCitations } from "./citationReviews";
import type { TierBill } from "./tier";
import { recomputeStates } from "../scores";

// Database access for the LegiScan pipeline. Actions cannot touch ctx.db, so
// sync.ts and rerun.ts go through these.

export const enqueueBills = internalMutation({
  args: { state: v.string(), externalIds: v.array(v.string()) },
  handler: (ctx, { state, externalIds }) => queueBills(ctx, state, externalIds),
});

export async function queueBills(ctx: MutationCtx, state: string, externalIds: string[]) {
  for (const externalId of new Set(externalIds)) {
    const existing = await ctx.db.query("billQueue")
      .withIndex("by_external_id", (q) => q.eq("externalId", externalId)).unique();
    if (!existing) await ctx.db.insert("billQueue", { state, externalId });
  }
}

export const pendingWork = internalQuery({
  args: { state: v.string() },
  handler: async (ctx, { state }) => ({
    bills: (await ctx.db.query("billQueue").withIndex("by_state", (q) => q.eq("state", state)).collect())
      .map((row) => row.externalId),
    grades: (await ctx.db.query("gradeQueue").withIndex("by_state_area", (q) => q.eq("state", state)).collect())
      .map((row) => row.regulationArea),
  }),
});

async function acknowledgeBill(ctx: MutationCtx, externalId: string) {
  const item = await ctx.db.query("billQueue")
    .withIndex("by_external_id", (q) => q.eq("externalId", externalId)).unique();
  if (item) await ctx.db.delete(item._id);
}

function gradeMarker(ctx: QueryCtx, state: string, key: string) {
  return ctx.db.query("gradeQueue")
    .withIndex("by_state_area", (q) => q.eq("state", state).eq("regulationArea", key)).unique();
}

export async function invalidate(ctx: MutationCtx, state: string, keys: string[]) {
  for (const regulationArea of new Set(keys)) {
    const previous = await gradeMarker(ctx, state, regulationArea);
    if (previous) await ctx.db.delete(previous._id);
    await ctx.db.insert("gradeQueue", { state, regulationArea });
  }
}

export const queueGrades = internalMutation({
  args: { state: v.string(), keys: v.array(v.string()) },
  handler: (ctx, { state, keys }) => invalidate(ctx, state, keys),
});

/** Saved bills for a state, keyed by LegiScan bill_id, for the hash compare. */
export const savedBills = internalQuery({
  args: { state: v.string() },
  handler: async (ctx, { state }) => {
    const rows = await ctx.db
      .query("bills")
      .withIndex("by_state", (q) => q.eq("state", state))
      .collect();
    const texts = await ctx.db.query("billTexts").withIndex("by_state", (q) => q.eq("state", state)).collect();
    const hashes = new Map(texts.map((t) => [t.externalId, t.textHash]));
    const map: Record<string, { changeHash: string; textHash: string }> = {};
    for (const r of rows) {
      // An interrupted legacy write may have already advanced the stored
      // text. Never let the status-only shortcut preserve that mismatch.
      if (hashes.get(r.externalId) !== r.textHash) continue;
      map[r.externalId] = {
        changeHash: r.changeHash,
        textHash: r.textHash,
      };
    }
    return map;
  },
});

/** Dropped bills for a state, keyed by LegiScan bill_id -> change hash. */
export const skippedBills = internalQuery({
  args: { state: v.string() },
  handler: async (ctx, { state }) => {
    const rows = await ctx.db
      .query("legiscanSkips")
      .withIndex("by_state", (q) => q.eq("state", state))
      .collect();
    const map: Record<string, string> = {};
    for (const r of rows) map[r.externalId] = r.changeHash;
    return map;
  },
});

const textCounts = {
  sectionCount: v.number(),
  subdivisionCount: v.number(),
  wordCount: v.number(),
};

const textRow = v.object({
  externalId: v.string(),
  state: v.string(),
  textHash: v.string(),
  mime: v.string(),
  storageId: v.id("_storage"),
  chars: v.number(),
  ...textCounts,
  textDate: v.string(),
  textType: v.string(),
});

async function saveText(ctx: MutationCtx, row: typeof textRow.type) {
  const existing = await findText(ctx, row.externalId);
  if (existing) {
    await ctx.db.replace(existing._id, row);
    if (existing.storageId !== row.storageId) await ctx.storage.delete(existing.storageId);
  } else {
    await ctx.db.insert("billTexts", row);
  }
}

/** Delete, remember the rejection and retire the work item in one transaction. */
export const rememberSkip = internalMutation({
  args: {
    externalId: v.string(), state: v.string(), changeHash: v.string(), reason: v.string(),
    text: v.optional(textRow), reclassify: v.optional(v.boolean()),
  },
  handler: async (ctx, { text, reclassify, ...skip }) => {
    const bill = await findBill(ctx, skip.externalId);
    if (reclassify && bill?.changeHash !== skip.changeHash) throw new Error("Bill changed during reclassification");
    if (bill) {
      await invalidate(ctx, bill.state, bill.regulationAreas);
      await ctx.db.delete(bill._id);
      await replaceBillAreas(ctx, { ...bill, regulationAreas: [] });
    }
    if (text) await saveText(ctx, text);
    // A reclassification only read the stored bill, not the revision waiting in the queue.
    if (!reclassify) await acknowledgeBill(ctx, skip.externalId);
    const existing = await findSkip(ctx, skip.externalId);
    if (existing) await ctx.db.replace(existing._id, skip);
    else await ctx.db.insert("legiscanSkips", skip);
  },
});

/** Backfill the parse counts on a stored text (reclassify reads the text anyway). */
export const patchTextCounts = internalMutation({
  args: { externalId: v.string(), ...textCounts },
  handler: async (ctx, { externalId, ...counts }) => {
    const existing = await findText(ctx, externalId);
    if (existing) await ctx.db.patch(existing._id, counts);
  },
});

/** Saved bills of a state with their stored text, for re-classification. */
export const billsWithText = internalQuery({
  args: { state: v.string(), externalIds: v.array(v.string()), migrate: v.optional(v.boolean()) },
  handler: async (ctx, { state, externalIds, migrate }) => {
    const want = new Set(externalIds);
    const bills = await ctx.db
      .query("bills")
      .withIndex("by_state", (q) => q.eq("state", state))
      .collect();
    const out = [];
    for (const b of bills) {
      if (!want.has(b.externalId)) continue;
      const t = await findText(ctx, b.externalId);
      const rows = await ctx.db
        .query("billRegulationAreas")
        .withIndex("by_external_id", (q) => q.eq("externalId", b.externalId))
        .collect();
      const probabilities: Record<string, number> = {};
      for (const r of rows) if (r.probability !== undefined) probabilities[r.regulationArea] = r.probability;
      const current = rows.filter((r) => r.textHash === b.textHash && r.state === state);
      if (migrate && current.length === b.regulationAreas.length && current.every((r) => r.evidenceVersion)) continue;
      out.push({
        externalId: b.externalId,
        shortTitle: b.shortTitle,
        gist: b.gist,
        annotations: migrate ? current.map(reviewedCitations) : [],
        number: b.number,
        title: b.title,
        status: b.status,
        session: b.session,
        regulationAreas: b.regulationAreas,
        relevance: b.relevance,
        probabilities,
        changeHash: b.changeHash,
        textHash: b.textHash,
        storageId: t?.textHash === b.textHash && t.state === state ? t.storageId : null,
      });
    }
    return out;
  },
});

/** Every saved bill id for a state (or all states), for queuing a re-run. */
export const billIds = internalQuery({
  args: { state: v.optional(v.string()) },
  handler: async (ctx, { state }) => {
    const rows = state
      ? await ctx.db.query("bills").withIndex("by_state", (q) => q.eq("state", state)).collect()
      : await ctx.db.query("bills").collect();
    return rows.map((r) => ({ state: r.state, externalId: r.externalId }));
  },
});

const areaResult = v.object({
  key: v.string(),
  probability: v.optional(v.number()),
  summary: v.string(),
  takeaways: v.array(verifiedTakeaway),
  citationVersion: v.union(v.literal(2), v.literal(3)),
});
type AreaResult = (typeof areaResult)["type"];

/**
 * Save the classifier's tags and the writer's text for a saved bill: the
 * bill's own fields plus one billRegulationAreas row per area (old rows
 * replaced).
 */
export const saveClassification = internalMutation({
  args: {
    externalId: v.string(),
    state: v.string(),
    textHash: v.string(),
    relevance: v.optional(v.number()),
    shortTitle: v.string(),
    gist: v.string(),
    regulationAreas: v.array(areaResult),
    migrationRowIds: v.optional(v.array(v.id("billRegulationAreas"))),
  },
  handler: async (ctx, { externalId, state, textHash, relevance, shortTitle, gist, regulationAreas, migrationRowIds }) => {
    const existing = await findBill(ctx, externalId);
    if (!existing || existing.state !== state || existing.textHash !== textHash) throw new Error("Bill changed during classification");
    if (migrationRowIds) {
      const current = await ctx.db.query("billRegulationAreas").withIndex("by_external_id", (q) => q.eq("externalId", externalId)).collect();
      if (current.length !== migrationRowIds.length || current.some((r) => !migrationRowIds.includes(r._id))) {
        throw new Error("Annotations changed during migration");
      }
    }
    // A verification pass is editorial only. Do not enqueue grade work:
    // draining that queue also calls the writer for each area's caption.
    if (!migrationRowIds) {
      const keys = regulationAreas.map((a) => a.key);
      await invalidate(ctx, state, [...existing.regulationAreas, ...keys]);
      await ctx.db.patch(existing._id, { relevance, shortTitle, gist, regulationAreas: keys });
    }
    await replaceBillAreas(ctx, { externalId, state, textHash, regulationAreas });
  },
});

/**
 * The classifier ran again and picked the same areas: keep the text,
 * refresh the probabilities.
 */
export const patchTags = internalMutation({
  args: {
    externalId: v.string(),
    relevance: v.number(),
    regulationAreas: v.array(v.object({ key: v.string(), probability: v.number() })),
  },
  handler: async (ctx, { externalId, relevance, regulationAreas }) => {
    const existing = await findBill(ctx, externalId);
    if (existing) await ctx.db.patch(existing._id, { relevance });
    const rows = await ctx.db
      .query("billRegulationAreas")
      .withIndex("by_external_id", (q) => q.eq("externalId", externalId))
      .collect();
    for (const row of rows) {
      const tag = regulationAreas.find((a) => a.key === row.regulationArea);
      if (tag) await ctx.db.patch(row._id, { probability: tag.probability });
    }
  },
});

async function replaceBillAreas(
  ctx: MutationCtx,
  args: { externalId: string; state: string; textHash: string; regulationAreas: AreaResult[] },
) {
  const old = await ctx.db
    .query("billRegulationAreas")
    .withIndex("by_external_id", (q) => q.eq("externalId", args.externalId))
    .collect();
  await Promise.all(old.map((r) => ctx.db.delete(r._id)));
  for (const a of args.regulationAreas) {
    if (a.takeaways.length > 5 || a.takeaways.some((t) => !t.sectionIds.length || !/^[a-f0-9]{64}$/.test(t.evidenceHash))) {
      throw new Error("Cannot publish unverified takeaway");
    }
    await ctx.db.insert("billRegulationAreas", {
      externalId: args.externalId,
      state: args.state,
      regulationArea: a.key,
      probability: a.probability,
      summary: a.summary,
      takeaways: a.takeaways,
      evidenceVersion: 1,
      citationVersion: a.citationVersion,
      textHash: args.textHash,
    });
  }
}

/** Areas that currently have at least one saved bill in a state. */
export const gradedAreas = internalQuery({
  args: { state: v.string() },
  handler: async (ctx, { state }) => {
    const bills = await ctx.db.query("bills").withIndex("by_state", (q) => q.eq("state", state)).collect();
    const grades = await ctx.db
      .query("stateRegulationAreaGrades")
      .withIndex("by_state", (q) => q.eq("state", state))
      .collect();
    const keys = new Set<string>();
    for (const b of bills) b.regulationAreas.forEach((k) => keys.add(k));
    for (const g of grades) keys.add(g.regulationArea); // re-grade to 0 if its bills went away
    return [...keys];
  },
});

export const areas = internalQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("regulationAreas").collect();
    return rows
      .sort((a, b) => a.order - b.order)
      .map((r) => ({ key: r.key, label: r.label, description: r.description, rubric: r.rubric }));
  },
});

/** All of a state's saved bills tagged with one area, with that area's summary and takeaways, for the tier agent. */
export const billsForArea = internalQuery({
  args: { state: v.string(), regulationArea: v.string() },
  handler: async (ctx, { state, regulationArea }) => {
    const marker = await gradeMarker(ctx, state, regulationArea);
    const bills = await ctx.db
      .query("bills")
      .withIndex("by_state", (q) => q.eq("state", state))
      .collect();
    const areaRows = await ctx.db
      .query("billRegulationAreas")
      .withIndex("by_state_area", (q) => q.eq("state", state).eq("regulationArea", regulationArea))
      .collect();
    const byBill = new Map(areaRows.map((r) => [r.externalId, r]));
    const inputs: TierBill[] = bills
      .filter((r) => r.regulationAreas.includes(regulationArea))
      .map((r) => {
        const annotation = byBill.get(r.externalId);
        const current = annotation?.textHash === r.textHash ? annotation : null;
        return {
          externalId: r.externalId,
          number: r.number,
          title: r.title,
          shortTitle: r.shortTitle,
          status: r.status,
          date: r.date,
          session: r.session,
          summary: current?.summary ?? r.gist,
          takeaways: current ? publishedTakeaways(current) : [],
        };
      });
    return { bills: inputs, markerId: marker?._id ?? null };
  },
});

const billFields = {
  externalId: v.string(),
  state: v.string(),
  number: v.string(),
  title: v.string(),
  status: billStatus,
  date: v.string(),
  url: v.string(),
  session: v.string(),
  changeHash: v.string(),
  textHash: v.string(),
  relevance: v.optional(v.number()),
  shortTitle: v.string(),
  gist: v.string(),
};

function findSkip(ctx: MutationCtx, externalId: string) {
  return ctx.db
    .query("legiscanSkips")
    .withIndex("by_external_id", (q) => q.eq("externalId", externalId))
    .unique();
}

function findBill(ctx: MutationCtx, externalId: string) {
  return ctx.db
    .query("bills")
    .withIndex("by_external_id", (q) => q.eq("externalId", externalId))
    .unique();
}

function findText(ctx: QueryCtx | MutationCtx, externalId: string) {
  return ctx.db
    .query("billTexts")
    .withIndex("by_external_id", (q) => q.eq("externalId", externalId))
    .unique();
}

/** Insert or replace a bill together with its per-area rows. */
export const upsertBill = internalMutation({
  args: { ...billFields, regulationAreas: v.array(areaResult), text: textRow },
  handler: async (ctx, { regulationAreas, text, ...bill }) => {
    if (text.externalId !== bill.externalId || text.state !== bill.state || text.textHash !== bill.textHash) {
      throw new Error("Text does not match classified bill");
    }
    await saveText(ctx, text);
    const row = { ...bill, regulationAreas: regulationAreas.map((a) => a.key) };
    const existing = await findBill(ctx, bill.externalId);
    await acknowledgeBill(ctx, bill.externalId);
    await invalidate(ctx, bill.state, [...(existing?.regulationAreas ?? []), ...row.regulationAreas]);
    if (existing) await ctx.db.replace(existing._id, row);
    else await ctx.db.insert("bills", row);
    await replaceBillAreas(ctx, { externalId: bill.externalId, state: bill.state, textHash: bill.textHash, regulationAreas });
    // A bill that was skipped before but is relevant now is no longer a skip.
    const skip = await findSkip(ctx, bill.externalId);
    if (skip) await ctx.db.delete(skip._id);
  },
});

/** Text unchanged: refresh status and metadata, keep the classifier output. */
export const patchBillStatus = internalMutation({
  args: {
    externalId: v.string(),
    number: v.string(),
    title: v.string(),
    status: billStatus,
    date: v.string(),
    url: v.string(),
    session: v.string(),
    changeHash: v.string(),
  },
  handler: async (ctx, { externalId, ...patch }) => {
    const existing = await findBill(ctx, externalId);
    if (!existing) throw new Error("Bill removed during status update");
    if (existing.status !== patch.status || existing.date !== patch.date) {
      await invalidate(ctx, existing.state, existing.regulationAreas);
    }
    await ctx.db.patch(existing._id, patch);
    await acknowledgeBill(ctx, externalId);
  },
});

export const upsertGrade = internalMutation({
  args: {
    markerId: v.union(v.id("gradeQueue"), v.null()),
    state: v.string(),
    regulationArea: v.string(),
    tier: v.number(),
    confidence: v.optional(v.number()),
    note: v.string(),
    basisBillIds: v.array(v.string()),
  },
  handler: async (ctx, { markerId, ...grade }) => {
    const current = await gradeMarker(ctx, grade.state, grade.regulationArea);
    if ((current?._id ?? null) !== markerId) throw new Error("Grade inputs changed during grading");
    const gradedAt = new Date().toISOString().slice(0, 10);
    const rows = await ctx.db
      .query("stateRegulationAreaGrades")
      .withIndex("by_state", (q) => q.eq("state", grade.state))
      .collect();
    const existing = rows.find((r) => r.regulationArea === grade.regulationArea);
    if (existing) await ctx.db.patch(existing._id, { ...grade, gradedAt });
    else await ctx.db.insert("stateRegulationAreaGrades", { ...grade, gradedAt });
    if (current) await ctx.db.delete(current._id);
    await recomputeStates(ctx, [grade.state]);
  },
});
