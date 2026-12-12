import { v } from "convex/values";
import { internalMutation, query, type MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { STATES } from "./seedData";

// Record the whole cohort before any state can finish. Scheduling is atomic
// with creating these rows, so an interrupted dispatch cannot appear green.
export const scheduleStates = internalMutation({
  args: { maxTotal: v.number(), since: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const startedAt = Date.now();
    const parentId = await ctx.db.insert("pipelineRuns", {
      job: "legiscan", startedAt, summary: `0/${STATES.length} states complete`,
    });
    for (const [i, { code: state }] of STATES.entries()) {
      const runId = await ctx.db.insert("pipelineRuns", {
        job: `legiscan:${state}`, parentId, startedAt, summary: "queued",
      });
      await ctx.scheduler.runAfter(i * 5000, internal.legiscan.sync.syncState, { ...args, state, runId });
    }
    // An OOM or hard action timeout can bypass every JavaScript catch.
    await ctx.scheduler.runAfter(2 * 60 * 60_000, internal.pipelineRuns.expire, { parentId });
    return { scheduled: STATES.length, parentId };
  },
});

async function summarize(ctx: MutationCtx, parentId: Id<"pipelineRuns">, expire = false) {
  const parent = await ctx.db.get(parentId);
  if (!parent || parent.finishedAt !== undefined) return;
  const rows = await ctx.db.query("pipelineRuns").withIndex("by_parent", (q) => q.eq("parentId", parentId)).collect();
  const failed: string[] = [];
  let pending = 0;
  for (const row of rows) {
    if (row.ok === undefined) {
      if (!expire) {
        pending++;
        continue;
      }
      await ctx.db.patch(row._id, { finishedAt: Date.now(), ok: false, summary: `timed out: ${row.summary}` });
    }
    if (!row.ok) failed.push(row.job);
  }
  await ctx.db.patch(parentId, {
    summary: `${rows.length - pending}/${rows.length} states complete; ${failed.length} failed: ${failed.join(", ")}`,
    ...(pending === 0 ? { finishedAt: Date.now(), ok: failed.length === 0 } : {}),
  });
}

export const expire = internalMutation({
  args: { parentId: v.id("pipelineRuns") },
  handler: (ctx, { parentId }) => summarize(ctx, parentId, true),
});

export const start = internalMutation({
  args: { job: v.string(), summary: v.optional(v.string()) },
  handler: async (ctx, { job, summary = "" }) =>
    ctx.db.insert("pipelineRuns", { job, startedAt: Date.now(), summary }),
});

export const finish = internalMutation({
  args: { id: v.id("pipelineRuns"), ok: v.boolean(), summary: v.string() },
  handler: async (ctx, { id, ok, summary }) => {
    const run = await ctx.db.get(id);
    if (!run || run.finishedAt !== undefined) return;
    await ctx.db.patch(id, { finishedAt: Date.now(), ok, summary });
    if (run.parentId) {
      if (ok) {
        const code = run.job.split(":")[1];
        const state = await ctx.db.query("states").withIndex("by_code", (q) => q.eq("code", code)).unique();
        if (state) await ctx.db.patch(state._id, { verifiedAt: new Date().toISOString().slice(0, 10) });
      }
      await summarize(ctx, run.parentId);
    }
  },
});

/** Progress note while a run is still going. */
export const update = internalMutation({
  args: { id: v.id("pipelineRuns"), summary: v.string() },
  handler: async (ctx, { id, summary }) => {
    if ((await ctx.db.get(id))?.finishedAt === undefined) await ctx.db.patch(id, { summary });
  },
});

export const list = query({
  args: {},
  handler: async (ctx) => {
    return ctx.db.query("pipelineRuns").order("desc").take(100);
  },
});
