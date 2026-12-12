import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../convex/_generated/api";
import schema from "../convex/schema";
import { AREAS, STATES } from "../convex/seedData";
import { describeBill, migrateTakeaways } from "../convex/legiscan/describe";
import { MAX_TEXT_CHARS, parseRawHits } from "../convex/legiscan/parse";
import sample from "../data/samples/legiscan/bills/CA_SB524_1978757.json";
import text from "../data/samples/legiscan/bills/CA_SB524_text.json";

const modules = import.meta.glob("../convex/**/*.ts");
const create = () => convexTest(schema, modules);
const { db, sync } = internal.legiscan;
const state = "CA";
const externalId = String(sample.bill.bill_id);

beforeEach(() => {
  vi.useFakeTimers();
  for (const key of ["LEGISCAN_API_KEY", "OPENAI_API_KEY", "TYPESAFE_API_KEY"]) vi.stubEnv(key, "unit-test");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

// Exercise the real actions, parsing, storage, and mutations, mocking only providers.
function providers() {
  const options = {
    tag: true, failNote: false, failWriter: false, discovered: true, cites: ["c13663-b-1"], support: 0.98,
    skipGroups: false, excerpts: [] as string[][], verdicts: [] as number[], groups: undefined as string[][] | undefined,
  };
  const search = { bill_id: sample.bill.bill_id, change_hash: sample.bill.change_hash };
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    const target = new URL(url);
    if (target.hostname === "api.legiscan.com") {
      switch (target.searchParams.get("op")) {
        case "getSearchRaw": {
          const results = options.discovered ? [search] : [];
          return Response.json({ status: "OK", searchresult: { summary: { count: results.length }, results } });
        }
        case "getBill": return Response.json(sample);
        case "getBillText": return Response.json(text);
      }
    }
    const body = JSON.parse(String(init.body));
    if (target.hostname === "api.typesafe.ai") {
      if (body.questions.support_0) {
        const answers = Object.fromEntries(Object.keys(body.questions).map((key) => [
          key, { type: "noul", noul: options.verdicts.shift() ?? options.support },
        ]));
        return Response.json({ answers });
      }
      const level = { probabilities: { "2": 1 }, confidence: 1 };
      const answers = body.questions.tier
        ? { tier: level, bill_0: level }
        : Object.fromEntries(Object.keys(body.questions).map((k) => [
            k, { noul: k === "relevant" || (options.tag && k === "area_gov") ? 0.98 : 0.01 },
          ]));
      return Response.json({ answers });
    }
    if (target.hostname !== "api.openai.com") throw new Error(`Unexpected provider ${target.hostname}`);
    const note = body.text.format.name === "tier_note";
    if (note ? options.failNote : options.failWriter) return Response.json({ error: { message: "sensitive" } }, { status: 401 });
    const writing = body.text.format.name === "takeaway";
    if (writing) options.excerpts.push(JSON.parse(body.input[0].content[0].text));
    const value = note ? { note: "SB 524" } : writing ? {
      title: "Report AI", text: "Disclose AI use.", sectionIds: ["invented"],
    } : {
      shortTitle: "Police AI use", gist: "Report AI use.",
      regulationAreas: options.tag ? { gov: {
        summary: "Disclosures",
        groups: options.skipGroups ? [] : (options.groups ?? [options.cites]).map((sectionIds) => ({ sectionIds })),
      } } : {},
    };
    return Response.json({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(value) }] }] });
  }));
  return options;
}

test("a failed grade retries after the bill's hash is already saved and updates scores", async () => {
  const t = create();
  const options = providers();
  await t.mutation(internal.seed.fixtures, {});
  options.failNote = true;
  const first = await t.action(sync.syncState, { state });
  expect(first.batch?.counts.saved).toBe(1);
  expect(first.batch?.counts.errors[0]).toContain("401");
  expect(first.batch?.counts.errors[0]).not.toContain("sensitive");
  expect(await t.query(db.pendingWork, { state })).toEqual({ bills: [], grades: ["gov"] });
  options.failNote = false;
  const retry = await t.action(sync.syncState, { state });
  expect(retry.unchanged).toBe(1);
  expect(retry.batch?.retiered).toBe(1);
  expect(await t.query(db.pendingWork, { state })).toEqual({ bills: [], grades: [] });
  const grade = await t.run((ctx) => ctx.db.query("stateRegulationAreaGrades").unique());
  expect(grade?.basisBillIds).toEqual([externalId]);
  const ca = await t.run((ctx) => ctx.db.query("states").withIndex("by_code", (q) => q.eq("code", state)).unique());
  expect(ca?.aiRegulation?.summary).toBe(`1 of ${AREAS.length} areas graded.`);
  expect(ca?.verifiedAt).toBeUndefined();
});

test("a resolvable but unsupported claim is discarded from every surface, not the bill", async () => {
  const t = create();
  providers().support = 0.1;
  await t.mutation(internal.seed.fixtures, {});
  const result = await t.action(sync.syncState, { state });
  expect(result.batch?.counts.saved).toBe(1);
  const area = await t.run((ctx) => ctx.db.query("billRegulationAreas").unique());
  expect(area?.takeaways).toEqual([]);
  expect((await t.query(api.bills.detail, { state, externalId }))?.regulationAreas[0].takeaways).toEqual([]);
  expect(await t.query(api.billRegulationAreas.list, {})).toEqual([]);
  expect((await t.query(api.billRegulationAreas.summaries, {}))[0].takeawayCount).toBe(0);
  expect((await t.query(db.billsForArea, { state, regulationArea: "gov" })).bills[0].takeaways).toEqual([]);
});

test("the writer receives only selected quotes and cannot invent its own anchors", async () => {
  const options = providers();
  options.cites = ["s1-a", "s1-b"];
  const ctx = { runMutation: vi.fn() } as unknown as Parameters<typeof describeBill>[0];
  const result = await describeBill(ctx, {
    state, number: "AB 1", session: "2026", title: "Unrelated metadata", status: "pending",
    areas: [{ key: "gov", label: "Government", description: "" }],
    text: "SECTION 1. Reporting.\n(a) Report AI.\n(b) Disclose AI use.\n(c) Unrelated third duty.",
  });
  expect(options.excerpts).toEqual([["Report AI.", "Disclose AI use."]]);
  expect(result.writerCalls).toBe(2);
  expect(result.regulationAreas[0].takeaways).toEqual([{
    title: "Report AI", text: "Disclose AI use.", sectionIds: ["s1-a", "s1-b"], evidenceHash: expect.stringMatching(/^[a-f0-9]{64}$/),
  }]);
});

test("every rule an area loses records why, and kept highlights record their size", async () => {
  const options = providers();
  options.groups = [["s1-a"], ["s1-a-1"], ["s1-b"], ["s1-c"]];
  options.verdicts = [0.98, 0.5];
  const ctx = { runMutation: vi.fn() } as unknown as Parameters<typeof describeBill>[0];
  const input = {
    state, number: "AB 1", session: "2026", title: "AI", status: "pending" as const,
    areas: [{ key: "gov", label: "Government", description: "" }],
    text: "SECTION 1. Reports.\n(a) The agency shall:\n(1) Disclose AI use.\n(b) Report AI use.\n(c) Unrelated third duty.",
  };
  const result = await describeBill(ctx, input);
  expect(result.regulationAreas[0].takeaways.map((t) => t.sectionIds)).toEqual([["s1-a", "s1-a-1"]]);
  expect(result.diagnostics).toEqual([{
    key: "gov",
    highlights: [{ lines: 2, chars: 33, sections: 1 }],
    omissions: [
      { reason: "incomplete-group", sectionIds: ["s1-a"] },
      { reason: "judge-veto", sectionIds: ["s1-b"], score: 0.5, title: "Report AI", text: "Disclose AI use." },
      { reason: "local-filter", sectionIds: ["s1-c"], title: "Report AI", text: "Disclose AI use." },
    ],
  }]);
  // Diagnostics never reach the stored annotation.
  expect(Object.keys(result.regulationAreas[0]).sort()).toEqual(["citationVersion", "key", "summary", "takeaways"]);
});

test("the writer, verifier and migrated highlights all get the governing text in reading order", async () => {
  const options = providers();
  options.cites = ["s1-a-1"];
  vi.stubEnv("CLASSIFIER_MODEL", "gpt-6-luna");
  const ctx = { runMutation: vi.fn() } as unknown as Parameters<typeof describeBill>[0];
  const quotes = ["The agency shall:", "Disclose AI use.", "This act does not apply to private agencies."];
  const input = {
    state, number: "AB 1", session: "2026", title: "AI", status: "pending" as const,
    areas: [{ key: "gov", label: "Government", description: "" }],
    text: `Section 1. Reports.\n(a) ${quotes[0]}\n(1) ${quotes[1]}\n(2) Collect data.\nSection 2. Exceptions.\n${quotes[2]}`,
  };
  const result = await describeBill(ctx, input);
  const expected = ["s1-a", "s1-a-1", "s2:p:1"];
  expect(options.excerpts).toEqual([quotes]);
  expect(result.regulationAreas[0].takeaways[0].sectionIds).toEqual(expected);
  const migrated = await migrateTakeaways(ctx, input, {
    shortTitle: "AI", gist: "Reporting", annotations: [{
      regulationArea: "gov", summary: "Reporting", citationVersion: 2,
      takeaways: [{ title: "Report AI", text: "Disclose AI use.", sectionIds: ["s1-a-1"] }],
    }],
  });
  expect(migrated.regulationAreas[0].takeaways).toEqual(result.regulationAreas[0].takeaways);
  expect(migrated.regulationAreas[0].summary).toBe("Reporting");
  const requests = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init!.body)));
  expect(requests.slice(0, 2).every((r) => r.reasoning.effort === "low")).toBe(true);
  expect(requests.slice(2).map((r) => r.questions.support_0.instructions.evidence)).toEqual([quotes, quotes]);
});

test("historical verification keeps approved claims without drafting replacements for rejections", async () => {
  const options = providers();
  const ctx = { runMutation: vi.fn() } as unknown as Parameters<typeof describeBill>[0];
  const input = {
    state, number: "AB 1", session: "2026", title: "AI", status: "pending" as const,
    areas: [{ key: "gov", label: "Government", description: "" }],
    text: "SECTION 1. Reporting.\n(a) Report AI use.\n(b) Report AI use quarterly.\n(c) Disclose AI use.\n(d) Report AI systems.",
  };
  const approved = { title: "AI use", text: "Report AI use.", sectionIds: ["s1-a"] };
  const bill = { shortTitle: "AI", gist: "AI reporting.", annotations: [
    { regulationArea: "gov", summary: "Reporting.", takeaways: [approved] },
  ] };
  const first = await migrateTakeaways(ctx, input, bill);
  expect(first.writerCalls).toBe(0);
  expect(first.evidenceCalls).toBe(1);
  expect(first.regulationAreas[0].takeaways).toMatchObject([approved]);

  bill.annotations[0].takeaways.push({ title: "No AI reports", text: "Never report AI use.", sectionIds: ["s1-b"] });
  options.verdicts = [0.98, 0.01];
  const second = await migrateTakeaways(ctx, input, bill);
  expect(options.excerpts).toEqual([]);
  expect(second.writerCalls).toBe(0);
  expect(second.evidenceCalls).toBe(1);
  expect(second.regulationAreas[0].takeaways).toEqual(first.regulationAreas[0].takeaways);
  expect(second.diagnostics[0].omissions).toEqual([{ reason: "judge-veto", sectionIds: ["s1-b"], score: 0.01, title: "No AI reports", text: "Never report AI use." }]);
});

test.each([true, false])("verification only uses Jev, preserves grades and skips completed bills (approved: %s)", async (approved) => {
  const t = create();
  const options = providers();
  await t.mutation(internal.seed.fixtures, {});
  await t.action(sync.syncState, { state });
  const ref = { state, externalId };
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("billRegulationAreas").unique())!;
    await ctx.db.patch(row._id, {
      evidenceVersion: undefined,
      takeaways: [
        { title: "Officer report", text: "Law enforcement officer.", sectionIds: ["c13663-b-1"] },
        { title: "Invalid", text: "No such text.", sectionIds: ["missing"] },
      ],
    });
  });
  expect(await t.query(api.billRegulationAreas.list, {})).toEqual([]);
  expect((await t.query(api.bills.detail, ref))?.regulationAreas[0].takeaways).toEqual([]);
  expect((await t.query(api.snapshot.page, {
    table: "billRegulationAreas", paginationOpts: { numItems: 10, cursor: null },
  })).page[0]).toMatchObject({ takeaways: [] });
  const migrate = async () => {
    await t.action(internal.legiscan.rerun.redescribe, { unverifiedOnly: true, externalIds: [externalId] });
    await t.finishAllScheduledFunctions(vi.runAllTimers);
  };
  const grades = () => t.run((ctx) => ctx.db.query("stateRegulationAreaGrades").collect());
  const before = await grades();
  expect(before).toHaveLength(1);
  vi.mocked(fetch).mockClear();
  vi.stubEnv("OPENAI_API_KEY", "");
  options.support = approved ? 0.98 : 0.1;
  await migrate();
  const updated = (await t.query(api.bills.detail, ref))!.regulationAreas[0];
  expect(updated.takeaways.map((x) => x.title)).toEqual(approved ? ["Officer report"] : []);
  expect(await grades()).toEqual(before);
  expect(await t.query(db.pendingWork, { state })).toEqual({ bills: [], grades: [] });
  const run = (await t.query(api.pipelineRuns.list, {})).find((r) => r.job === `migrateTakeaways:${state}`);
  expect(run?.ok).toBe(true);
  expect(run?.summary).toContain(approved ? "kept 1/2 takeaways" : "kept 0/2 takeaways, bills with none: 1 (1 enacted)");
  expect(run?.summary).toContain("typesafe 1, openai 0; retiered 0");
  expect(fetch).toHaveBeenCalledTimes(1);
  await migrate();
  expect(fetch).toHaveBeenCalledTimes(1);
  await expect(t.action(internal.legiscan.rerun.redescribe, { unverifiedOnly: true })).rejects.toThrow("Select a state");
  await expect(t.action(internal.legiscan.rerun.redescribe, { state, batchSize: 0 })).rejects.toThrow("Invalid batch size");
});

test("an invalid evidence response cannot publish unchecked highlights", async () => {
  const t = create();
  providers().support = 1.2;
  await t.mutation(internal.seed.fixtures, {});
  const result = await t.action(sync.syncState, { state });
  expect(result.batch?.counts.errors[0]).toContain("Invalid evidence check");
  expect(await t.query(db.pendingWork, { state })).toEqual({ bills: [externalId], grades: [] });
  expect(await t.run((ctx) => ctx.db.query("bills").unique())).toBeNull();
});

test("writer failure preserves the old text and retries even after a session rolls over", async () => {
  const t = create();
  const options = providers();
  await t.mutation(internal.seed.fixtures, {});
  await t.action(sync.syncState, { state });
  const old = await t.run(async (ctx) => {
    const bill = (await ctx.db.query("bills").unique())!;
    const row = (await ctx.db.query("billTexts").unique())!;
    await ctx.db.patch(bill._id, { textHash: "old", changeHash: "old" });
    await ctx.db.patch(row._id, { textHash: "old" });
    return row.storageId;
  });
  options.failWriter = true;
  expect((await t.action(sync.syncState, { state })).batch?.remaining).toBe(1);
  expect(await t.run((ctx) => ctx.db.query("billTexts").unique())).toMatchObject({ storageId: old, textHash: "old" });
  options.failWriter = false;
  options.discovered = false;
  expect((await t.action(sync.syncState, { state })).batch?.counts.saved).toBe(1);
  expect(await t.run((ctx) => ctx.db.query("billTexts").unique())).toMatchObject({ textHash: text.text.text_hash });
});

test.each([[], ["c13663-a", "unknown"]].map((cites) => ({ cites })))(
  "unsupported citations $cites leave the bill queued rather than publishing a partial claim",
  async ({ cites }) => {
    const t = create();
    const options = providers();
    await t.mutation(internal.seed.fixtures, {});
    options.cites = cites;
    const failed = await t.action(sync.syncState, { state });
    expect(failed.batch?.counts.errors[0]).toContain("Invalid evidence selection");
    expect(await t.query(db.pendingWork, { state })).toEqual({ bills: [externalId], grades: [] });
    expect(await t.run((ctx) => ctx.db.query("bills").unique())).toBeNull();
    options.cites = ["c13663-b-1", "c13663-b-1"];
    await t.action(sync.syncState, { state, queuedOnly: true });
    const area = await t.run((ctx) => ctx.db.query("billRegulationAreas").unique());
    expect(area).toMatchObject({ citationVersion: 5, takeaways: [{ sectionIds: ["c13663-b-1"] }] });
  },
);

test("an oversized preamble cannot turn a structured bill into an uncited one", async () => {
  const options = providers();
  options.skipGroups = true;
  const ctx = { runMutation: vi.fn() } as unknown as Parameters<typeof describeBill>[0];
  const input = {
    state, number: "AB 1", session: "2026", title: "Test", status: "enacted" as const,
    areas: [{ key: "gov", label: "Government", description: "" }],
    text: "Preamble. ".repeat(MAX_TEXT_CHARS / 10) + ".\nSECTION 1. Duty.",
  };
  await expect(describeBill(ctx, input)).rejects.toThrow("No complete citation");
  expect(ctx.runMutation).not.toHaveBeenCalled();
  const unstructured = await describeBill(ctx, { ...input, text: "Scanned bill without section markers." });
  expect(unstructured.regulationAreas[0].takeaways).toEqual([]);
  expect(options.excerpts).toEqual([]);
  expect(unstructured.evidenceCalls).toBe(0);
  expect(unstructured.diagnostics[0].omissions).toEqual([{ reason: "no-anchor", sectionIds: [] }]);
  const abstained = await describeBill(ctx, { ...input, text: "SECTION 1. Duty.\n(a) Report AI use." });
  expect(abstained.diagnostics[0].omissions).toEqual([{ reason: "no-selection", sectionIds: [] }]);
});

test("an AI bill without a rubric is published without inventing a grade", async () => {
  const t = create();
  providers().tag = false;
  await t.mutation(internal.seed.fixtures, {});
  await t.action(sync.syncState, { state });
  expect(await t.run((ctx) => ctx.db.query("bills").unique())).toMatchObject({ externalId, regulationAreas: [] });
  expect(await t.run((ctx) => ctx.db.query("stateRegulationAreaGrades").collect())).toHaveLength(0);
});

test("a newer change supersedes a grade already in flight", async () => {
  const t = create();
  const key = { state, regulationArea: "gov" };
  await t.mutation(db.queueGrades, { state, keys: ["gov"] });
  const { markerId } = await t.query(db.billsForArea, key);
  await t.mutation(db.queueGrades, { state, keys: ["gov"] });
  await expect(t.mutation(db.upsertGrade, { ...key, markerId, tier: 1, note: "", basisBillIds: [] })).rejects.toThrow("inputs changed");
  expect((await t.query(db.pendingWork, { state })).grades).toEqual(["gov"]);
});

test.each(["success", "failure", "timeout"])("national run waits for the last state: %s", async (outcome) => {
  const t = create();
  const { parentId } = await t.mutation(internal.pipelineRuns.scheduleStates, { maxTotal: 50 });
  const children = await t.run((ctx) => ctx.db.query("pipelineRuns").withIndex("by_parent", (q) => q.eq("parentId", parentId)).collect());
  expect(children).toHaveLength(STATES.length);
  const last = children.pop()!;
  for (const row of children) await t.mutation(internal.pipelineRuns.finish, { id: row._id, ok: true, summary: "done" });
  expect((await t.run((ctx) => ctx.db.get(parentId)))?.ok).toBeUndefined();
  if (outcome === "timeout") await t.mutation(internal.pipelineRuns.expire, { parentId });
  else await t.mutation(internal.pipelineRuns.finish, { id: last._id, ok: outcome === "success", summary: "done" });
  expect((await t.run((ctx) => ctx.db.get(parentId)))?.ok).toBe(outcome === "success");
  expect((await t.run((ctx) => ctx.db.get(last._id)))?.ok).toBe(outcome === "success");
});

test("a truncated raw search cannot masquerade as no changes", () => {
  expect(() => parseRawHits({ status: "OK", searchresult: { summary: { count: 5 } } })).toThrow("Incomplete");
});

test("a capped multi-page search persists the remainder and cannot report success", async () => {
  const t = create();
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    const params = new URL(url).searchParams;
    if (params.get("op") === "getSearchRaw") {
      const id = Number(params.get("page"));
      return Response.json({ status: "OK", searchresult: {
        summary: { count: 2, page_total: "2" }, results: [{ bill_id: id, change_hash: `hash-${id}` }],
      } });
    }
    return Response.json({ status: "OK", bill: { ...sample.bill, status: 5, bill_id: Number(params.get("id")) } });
  }));
  const first = await t.action(sync.syncState, { state, maxTotal: 1 });
  expect(first).toMatchObject({ searchCalls: 2, pending: 2, queued: 1, batch: { remaining: 1 } });
  expect((await t.run((ctx) => ctx.db.query("pipelineRuns").unique()))?.ok).toBe(false);
  expect((await t.query(db.pendingWork, { state })).bills).toEqual(["2"]);
  const retry = await t.action(sync.syncState, { state, queuedOnly: true });
  expect(retry.batch?.remaining).toBe(0);
});

test("recovery bypasses an unchanged historical skip only for eligible selected IDs", async () => {
  const t = create();
  const { plan, stage } = internal.legiscan.recovery;
  const options = providers();
  options.discovered = false;
  options.tag = false;
  await t.mutation(internal.seed.fixtures, {});
  await t.mutation(db.rememberSkip, { state, externalId, changeHash: sample.bill.change_hash, reason: "about AI, outside every area" });
  await t.mutation(db.rememberSkip, { state, externalId: "42", changeHash: "veto", reason: "vetoed or failed" });
  expect((await t.query(plan, { state })).outsideRubric).toEqual([{ externalId, textType: null }]);
  expect(await t.query(db.pendingWork, { state })).toEqual({ bills: [], grades: [] });
  const selection = { state, externalIds: [externalId, externalId, "42", "999"], gradeKeys: ["gov"] };
  await t.mutation(stage, selection);
  await t.mutation(stage, selection);
  expect(await t.query(db.pendingWork, { state })).toEqual({ bills: [externalId], grades: [] });
  const recovered = await t.action(sync.syncState, { state, queuedOnly: true });
  expect(recovered.searchCalls).toBe(0);
  expect(recovered.batch?.counts.saved).toBe(1);
  expect((await t.mutation(stage, selection)).externalIds).toEqual([]);
  expect(await t.query(db.skippedBills, { state })).toEqual({ "42": "veto" });
});

test("reconcile an older grade without rewriting the bill or calling LegiScan", async () => {
  const t = create();
  const { plan, stage } = internal.legiscan.recovery;
  providers();
  await t.mutation(internal.seed.fixtures, {});
  await t.action(sync.syncState, { state });
  await t.run(async (ctx) => {
    const row = (await ctx.db.query("stateRegulationAreaGrades").unique())!;
    await ctx.db.patch(row._id, { gradedAt: "2021-01-01" });
  });
  expect((await t.query(plan, { state })).staleGrades).toEqual(["gov"]);
  await t.mutation(stage, { state, externalIds: [], gradeKeys: ["gov"] });
  const result = await t.action(sync.syncState, { state, queuedOnly: true });
  expect(result.batch?.retiered).toBe(1);
  expect(result.batch?.counts.legiscanCalls).toBe(0);
  expect((await t.query(plan, { state })).staleGrades).toEqual([]);
});
