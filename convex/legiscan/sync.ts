"use node";

import { v } from "convex/values";
import { internalAction, type ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { envNumber, pipelinesEnabled } from "../pipelines";
import { getBill, getBillText, getSearchRaw, searchAllPages } from "./client";
import { classifyBill, type Area } from "./classify";
import { describeBill } from "./describe";
import { retierAreas } from "./rerun";
import {
  base64ToBytes,
  base64ToString,
  byYear,
  htmlToText,
  latestText,
  mapStatus,
  normalizeBillNumber,
  searchQuery,
  textsNewestFirst,
  sinceFilter,
  type BillText,
  type BillTextDoc,
} from "./parse";
import { countText } from "../../src/lib/bill/parse";
import { isOutOfBudget } from "./openai";

// LegiScan bills job (docs/pipeline.md, "LegiScan bills").
//
// `syncState` finds a state's candidate bills with one search call, drops
// the ones whose change hash we already know, and then works through the
// rest in batches. Each batch is its own scheduled action so the whole state
// can take longer than one action's ten-minute limit. Re-tiering and scoring
// happen once, after the last batch.

type Candidate = { billId: number; changeHash: string };

const counts = v.object({
  fetched: v.number(),
  textUnchanged: v.number(),
  dropped: v.number(),
  saved: v.number(),
  legiscanCalls: v.number(),
  typesafeCalls: v.number(),
  openaiCalls: v.number(),
  processed: v.array(v.string()), // last few "SB524 Title" entries
  errors: v.array(v.string()), // last few error messages
});
type Counts = typeof counts.type;

type BatchResult = { counts: Counts; remaining: number; retiered?: number; done: boolean };

type SyncResult = {
  state: string;
  dryRun: boolean;
  searched: number;
  searchCalls: number;
  unchanged: number;
  pending: number;
  queued?: number;
  years?: Record<string, number>;
  batch?: BatchResult;
};

const KEEP = 20; // how many processed/error entries to carry between batches

function emptyCounts(): Counts {
  return { fetched: 0, textUnchanged: 0, dropped: 0, saved: 0, legiscanCalls: 0, typesafeCalls: 0, openaiCalls: 0, processed: [], errors: [] };
}

function describe(c: Counts, extra = ""): string {
  return (
    `${extra}fetched ${c.fetched}, textUnchanged ${c.textUnchanged}, dropped ${c.dropped}, saved ${c.saved}, ` +
    `legiscan ${c.legiscanCalls}, typesafe ${c.typesafeCalls}, openai ${c.openaiCalls}` +
    (c.errors.length ? `, errors ${c.errors.length} (last: ${c.errors[c.errors.length - 1].slice(0, 160)})` : "")
  );
}

export const syncState = internalAction({
  args: {
    state: v.string(),
    // ISO date. When set, uses the full (paged) search so hits can be
    // filtered by last action date; for the initial fill. When unset, uses
    // raw search: current session, hashes only.
    since: v.optional(v.string()),
    batchSize: v.optional(v.number()), // bills per scheduled action
    maxTotal: v.optional(v.number()), // bills this run may process in total
    dryRun: v.optional(v.boolean()), // search and compare only
    runId: v.optional(v.id("pipelineRuns")),
    queuedOnly: v.optional(v.boolean()), // recovery: no search or hash filtering
  },
  handler: async (ctx, { state, since, batchSize, maxTotal, dryRun = false, runId: scheduled, queuedOnly }): Promise<SyncResult> => {
    const limit = maxTotal ?? batchSize ?? 5;
    // Keep the same work limit, but allow a full action for each bill's rule drafts.
    batchSize ??= 1;
    const runId = scheduled ?? await ctx.runMutation(internal.pipelineRuns.start, {
      job: `legiscan:${state}`,
      summary: dryRun ? "dry run: searching" : "searching",
    });

    try {
      if (![batchSize, limit].every((n) => Number.isSafeInteger(n) && n > 0)) throw new Error("Invalid batch limit");
      if (scheduled) await ctx.runMutation(internal.pipelineRuns.update, { id: runId, summary: "searching" });
      // 1. One search covers every phrase.
      let found: Candidate[];
      let searchCalls: number;
      let partial = false;
      let years: Record<string, number> | undefined;
      if (queuedOnly) {
        found = [];
        searchCalls = 0;
      } else if (since) {
        const { hits, calls, truncated } = await searchAllPages(ctx, { state, query: searchQuery(), year: 1 });
        partial = truncated;
        searchCalls = calls;
        years = byYear(hits);
        found = sinceFilter(hits, since).map((h) => ({ billId: h.bill_id, changeHash: h.change_hash }));
      } else {
        const { hits, calls } = await getSearchRaw(ctx, { state, query: searchQuery(), year: 2 });
        searchCalls = calls;
        found = hits.map((h) => ({ billId: h.bill_id, changeHash: h.change_hash }));
      }

      // 2. Drop bills we already know at this hash: saved ones and remembered skips.
      const saved: SavedBills = await ctx.runQuery(internal.legiscan.db.savedBills, { state });
      const skips: Record<string, string> = await ctx.runQuery(internal.legiscan.db.skippedBills, { state });
      const changed = found.filter(
        (c) => saved[String(c.billId)]?.changeHash !== c.changeHash && skips[String(c.billId)] !== c.changeHash,
      );
      const externalIds = changed.map((hit) => String(hit.billId));
      if (!dryRun) {
        for (let i = 0; i < externalIds.length; i += 250) {
          await ctx.runMutation(internal.legiscan.db.enqueueBills, { state, externalIds: externalIds.slice(i, i + 250) });
        }
      }
      const work = await ctx.runQuery(internal.legiscan.db.pendingWork, { state });
      const pending = new Set([...work.bills, ...externalIds]).size;
      const queue = work.bills.slice(0, limit);
      const head = `${partial ? "partial historical search; " : ""}searched ${found.length} (${searchCalls} calls), unchanged ${found.length - changed.length}, pending ${pending}`;
      if (dryRun) {
        await ctx.runMutation(internal.pipelineRuns.finish, { id: runId, ok: !partial, summary: `dry run: ${head}` });
        return { state, dryRun, searched: found.length, searchCalls, unchanged: found.length - changed.length, pending, years };
      }

      // 3+. Work through the queue in batches; the first one runs right here.
      const c = emptyCounts();
      if (partial) c.errors.push("LegiScan returned fewer historical hits than reported");
      c.legiscanCalls = searchCalls;
      const batch = await runBatch(ctx, { state, runId, queue, batchSize, counts: c, head });
      return { state, dryRun, searched: found.length, searchCalls, unchanged: found.length - changed.length, pending, queued: queue.length, years, batch };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await ctx.runMutation(internal.pipelineRuns.finish, { id: runId, ok: false, summary: `failed: ${message}` });
      throw err;
    }
  },
});

/** One batch of a state's queue. Reschedules itself until the queue is empty. */
export const processBatch = internalAction({
  args: {
    state: v.string(),
    runId: v.id("pipelineRuns"),
    queue: v.array(v.string()),
    batchSize: v.number(),
    counts,
    head: v.string(),
  },
  handler: async (ctx, args): Promise<BatchResult> => {
    try {
      return await runBatch(ctx, args);
    } catch (err) {
      await ctx.runMutation(internal.pipelineRuns.finish, { id: args.runId, ok: false, summary: `batch failed: ${String(err)}` });
      throw err;
    }
  },
});

type SavedBills = Record<string, { changeHash: string; textHash: string }>;

// Run the sync in Node so large LegiScan envelopes do not exhaust the
// default runtime's 64 MB. Isolate PDF parsing in a separate Node action.
/** Base64 this long (about 3 MiB of PDF) gets close to the 5 MiB action argument cap. */
const INLINE_PDF_CHARS = 4_000_000;

async function toPlainText(ctx: ActionCtx, doc: BillTextDoc): Promise<string> {
  if (doc.mime === "application/pdf") {
    if (doc.doc.length <= INLINE_PDF_CHARS) {
      return ctx.runAction(internal.legiscan.pdf.pdfToText, { base64: doc.doc });
    }
    // Too big to pass as an argument: hand it over through file storage.
    const storageId = await ctx.storage.store(new Blob([base64ToBytes(doc.doc) as Uint8Array<ArrayBuffer>], { type: "application/pdf" }));
    try {
      return await ctx.runAction(internal.legiscan.pdf.pdfToText, { storageId });
    } finally {
      await ctx.storage.delete(storageId);
    }
  }
  const raw = base64ToString(doc.doc);
  return doc.mime === "text/html" ? htmlToText(raw) : raw;
}

type BatchArgs = {
  state: string;
  runId: Id<"pipelineRuns">;
  queue: string[];
  batchSize: number;
  counts: Counts;
  head: string;
};

async function runBatch(ctx: ActionCtx, args: BatchArgs): Promise<BatchResult> {
  const { state, runId, batchSize, head } = args;
  const c = args.counts;
  const batch = args.queue.slice(0, batchSize);
  const rest = args.queue.slice(batchSize);
  let stop = false;

  const areas: Area[] = await ctx.runQuery(internal.legiscan.db.areas, {});
  const saved: SavedBills = await ctx.runQuery(internal.legiscan.db.savedBills, { state });

  for (const externalId of batch) {
    const prev = saved[externalId];
    try {
      // 3. Full details.
      const bill = await getBill(ctx, Number(externalId));
      if (bill.state !== state || String(bill.bill_id) !== externalId) throw new Error("Unexpected LegiScan bill identity");
      c.legiscanCalls++;
      c.fetched++;
      c.processed = [...c.processed, `${bill.bill_number} ${bill.title}`].slice(-KEEP);

      const status = mapStatus(bill.status);
      const meta = {
        externalId,
        number: normalizeBillNumber(bill.bill_number),
        title: bill.title,
        date: bill.status_date,
        url: bill.url,
        session: bill.session.session_name,
        changeHash: bill.change_hash,
      };

      // Dropping a bill: remove it if saved, and remember the skip so the
      // next run does not pay to look at it again.
      const drop = async (reason: string) => {
        await ctx.runMutation(internal.legiscan.db.rememberSkip, { externalId, state, changeHash: bill.change_hash, reason });
        c.dropped++;
      };

      // Vetoed or failed.
      if (!status && bill.status !== 5 && bill.status !== 6) throw new Error(`Unknown bill status ${bill.status}`);
      if (!status) {
        await drop("vetoed or failed");
        continue;
      }

      // Introduced and not moving: nothing to grade, so not worth the text,
      // the classifier, or the writer. The change hash moves if the bill
      // advances, and the skip expires with it.
      if (status === "proposed") {
        await drop("proposed, not moving");
        continue;
      }

      // 4. Latest text. No text yet means nothing to classify; the change
      // hash moves when text is added, so the skip expires on its own.
      const text = latestText(bill);
      if (!text) {
        await drop("no text yet");
        continue;
      }

      // Same text as last time: only the status moved, so skip the classifier.
      if (prev && prev.textHash === text.text_hash) {
        await ctx.runMutation(internal.legiscan.db.patchBillStatus, { ...meta, status });
        c.textUnchanged++;
        continue;
      }

      // Convert to plain text once and keep it, so the classifier can be
      // re-run later without another LegiScan call. Some states file the
      // final version as a scanned PDF with no text layer (Colorado's
      // chaptered acts come off a Xerox), so fall back to the previous
      // version when extraction comes back empty.
      let doc: BillTextDoc | null = null;
      let used: BillText | null = null;
      let plain = "";
      for (const version of textsNewestFirst(bill).slice(0, 3)) {
        doc = await getBillText(ctx, version.doc_id);
        if (doc.doc_id !== version.doc_id || doc.text_hash !== version.text_hash) {
          throw new Error("LegiScan text version changed during ingest");
        }
        used = version;
        c.legiscanCalls++;
        plain = await toPlainText(ctx, doc);
        if (plain.trim()) break;
        console.warn(`${state} ${bill.bill_number}: ${version.type} ${version.doc_id} has no text (${doc.mime}); trying earlier version`);
      }
      if (!doc || !used || !plain.trim()) throw new Error("no text in any version");
      const textMeta = {
        externalId,
        state,
        textHash: doc.text_hash,
        mime: doc.mime,
        chars: plain.length,
        ...countText(plain),
        textDate: used.date,
        textType: used.type,
      };

      // 5a. Classifier (Jev): is it about AI, and which areas.
      const input = { state, number: bill.bill_number, title: bill.title, status, session: bill.session.session_name, text: plain };
      const tags = await classifyBill(ctx, { ...input, areas });
      c.typesafeCalls += tags.calls;

      // Do not replace the reader's text before the writer succeeds.
      const tagged = tags.regulationAreas.map((t) => areas.find((a) => a.key === t.key)!);
      const prose = tags.relevant ? await describeBill(ctx, { ...input, areas: tagged }) : null;
      const storageId = await ctx.storage.store(new Blob([plain], { type: "text/plain" }));
      const stored = { ...textMeta, storageId };
      try {
        if (!prose) {
          await ctx.runMutation(internal.legiscan.db.rememberSkip, {
            externalId, state, changeHash: bill.change_hash, reason: "not about AI", text: stored,
          });
          c.dropped++;
          continue;
        }
        c.openaiCalls += prose.writerCalls;
        c.typesafeCalls += prose.evidenceCalls;
        await ctx.runMutation(internal.legiscan.db.upsertBill, {
          ...meta, state, status, text: stored, textHash: doc.text_hash, relevance: tags.relevance,
          shortTitle: prose.shortTitle,
          gist: prose.gist,
          regulationAreas: prose.regulationAreas.map((a) => ({
            ...a,
            probability: tags.regulationAreas.find((t) => t.key === a.key)?.probability,
          })),
        });
        c.saved++;
      } catch (err) {
        await ctx.storage.delete(storageId);
        throw err;
      }
    } catch (err) {
      const message = `${externalId}: ${err instanceof Error ? err.message : String(err)}`;
      console.error(message);
      c.errors = [...c.errors, message].slice(-KEEP);
      // A cap error will repeat for every bill; stop instead of spinning.
      if (isOutOfBudget(message)) {
        stop = true;
        break;
      }
    }
  }

  // More to do: hand the rest to the next scheduled action.
  if (rest.length > 0 && !stop) {
    await ctx.runMutation(internal.pipelineRuns.update, {
      id: runId,
      summary: `${head}; ${describe(c)}; ${rest.length} still queued`,
    });
    await ctx.scheduler.runAfter(0, internal.legiscan.sync.processBatch, {
      ...args,
      queue: rest,
      counts: c,
    });
    return { counts: c, remaining: rest.length, done: false };
  }

  // Failed grades survive even when the next search finds no changed hashes.
  const { grades } = await ctx.runQuery(internal.legiscan.db.pendingWork, { state });
  const retiered = stop ? 0 : await retierAreas(ctx, state, grades, areas, c);
  const work = await ctx.runQuery(internal.legiscan.db.pendingWork, { state });
  const remaining = work.bills.length;
  await ctx.runMutation(internal.pipelineRuns.finish, {
    id: runId,
    ok: !c.errors.length && !remaining && !work.grades.length,
    summary: `${head}; ${describe(c)}; retiered ${retiered}; outstanding: ${remaining} bills, ${work.grades.length} grades`,
  });
  return { counts: c, remaining, retiered, done: true };
}

/** Cron entrypoint. Schedules one `syncState` per state, a few seconds apart. */
export const runAll = internalAction({
  // `since` (ISO date) switches every state to the dated sweep, for the first fill.
  args: { since: v.optional(v.string()) },
  handler: async (ctx, { since }): Promise<{ scheduled: number }> => {
    if (!pipelinesEnabled()) {
      console.log("legiscan: PIPELINES_ENABLED is not true, skipping");
      return { scheduled: 0 };
    }
    const maxTotal = envNumber("LEGISCAN_MAX_BILLS_PER_STATE", 50);
    return ctx.runMutation(internal.pipelineRuns.scheduleStates, { maxTotal, since });
  },
});
