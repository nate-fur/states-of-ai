// Paid, read-only rerun of the December 2026 takeaway trial sample.
// Reads bills and their stored text from the production read queries,
// runs describeBill with real providers, and writes results to a local
// JSON file. Never writes to Convex. Stops at a hard call budget.
//
//   npx convex codegen --system-udfs --typecheck disable
//   npx -y tsx --env-file=.env.local scripts/trial-rerun.mts
//   (TRIAL_IDS=2152950,2035307 for a subset; in a cloud session add NODE_USE_ENV_PROXY=1)
//
// Needs OPENAI_API_KEY and TYPESAFE_API_KEY. Keys stay on this machine.
import { mkdirSync, writeFileSync } from "node:fs";
import { describeBill, type DescribeResult } from "../convex/legiscan/describe";
import { classifierModel } from "../convex/legiscan/openai";
import type { Area } from "../convex/legiscan/classify";

const SOURCE = process.env.TRIAL_SOURCE_URL ?? "https://superb-hippopotamus-315.convex.cloud";
const MAX_OPENAI = Number(process.env.TRIAL_MAX_OPENAI_CALLS ?? 220);
const MAX_TYPESAFE = Number(process.env.TRIAL_MAX_TYPESAFE_CALLS ?? 60);
// Same nonrandom sample, in the original order (docs/takeaway-handoff.md).
const IDS = `1931363 2109445 1903879 1970030 2060937 2092601 1949687 2035307 2072055 2117138
2131588 2153541 2051282 2148684 2069496 2110864 2090126 2118926 2157542 2157228
2155198 2154558 2109776 2112166 2152957 2152950 2150392 2149138 2155692 2154566`.split(/\s+/)
  .filter((id) => !process.env.TRIAL_IDS || process.env.TRIAL_IDS.split(",").includes(id));

process.env.CLASSIFIER_MODEL ??= "gpt-6-luna"; // the model of the earlier trial runs
for (const key of ["OPENAI_API_KEY", "TYPESAFE_API_KEY"]) {
  if (!process.env[key]) throw new Error(`${key} is not set; run with --env-file=.env.local`);
}

async function query<T>(path: string, args: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${SOURCE}/api/query`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path, args, format: "json" }),
  });
  const json = await res.json() as { status: string; value: T; errorMessage?: string };
  if (json.status !== "success") throw new Error(`${path}: ${json.errorMessage ?? res.status}`);
  return json.value;
}

// Meter tokens from provider responses without logging bodies or keys.
const usage = { openaiCalls: 0, typesafeCalls: 0, inputTokens: 0, outputTokens: 0, reasoningTokens: 0 };
const realFetch = globalThis.fetch;
globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const res = await realFetch(input, init);
  if (String(input).startsWith("https://api.openai.com/")) {
    const body = await res.clone().json().catch(() => ({})) as {
      usage?: { input_tokens?: number; output_tokens?: number; output_tokens_details?: { reasoning_tokens?: number } };
    };
    usage.inputTokens += body.usage?.input_tokens ?? 0;
    usage.outputTokens += body.usage?.output_tokens ?? 0;
    usage.reasoningTokens += body.usage?.output_tokens_details?.reasoning_tokens ?? 0;
  }
  return res;
};

// Stand-in for the action context: describeBill only reserves API budget.
const ctx = {
  runMutation: async (_ref: unknown, args: { api: string }) => {
    if (args.api === "openai" && ++usage.openaiCalls > MAX_OPENAI) throw new Error("Trial OpenAI call budget reached");
    if (args.api === "typesafe" && ++usage.typesafeCalls > MAX_TYPESAFE) throw new Error("Trial Typesafe call budget reached");
  },
} as unknown as Parameters<typeof describeBill>[0];

type ListBill = { externalId: string; state: string; number: string; title: string; status: string; session: string; textHash: string };
type Detail = { regulationAreas: { regulationArea: string }[]; text?: { url?: string; textHash?: string } | null };

const areas = await query<Area[]>("regulationAreas:list", {});
const bills = new Map((await query<ListBill[]>("bills:list", {})).map((b) => [b.externalId, b]));
const results: Record<string, unknown>[] = IDS.map(() => ({}));
let stopped = false;
// A few bills at a time; each bill's own calls stay sequential.
async function runOne(index: number) {
  const externalId = IDS[index];
  const bill = bills.get(externalId);
  const row = Object.assign(results[index], { externalId, state: bill?.state, number: bill?.number, textHash: bill?.textHash });
  if (stopped) { row.error = "skipped: budget reached"; return; }
  try {
    if (!bill) throw new Error("not in bills:list");
    const detail = await query<Detail>("bills:detail", { state: bill.state, externalId });
    if (!detail.text?.url) throw new Error("no stored text for the current revision");
    const text = await (await realFetch(detail.text.url)).text();
    const tagged = detail.regulationAreas.map((r) => {
      const area = areas.find((a) => a.key === r.regulationArea);
      if (!area) throw new Error(`unknown area ${r.regulationArea}`);
      return { key: area.key, label: area.label, description: area.description, rubric: area.rubric };
    });
    const prose: DescribeResult = await describeBill(ctx, {
      state: bill.state, number: bill.number, title: bill.title, status: bill.status as never,
      session: bill.session, text, areas: tagged,
    });
    row.writerCalls = prose.writerCalls;
    row.evidenceCalls = prose.evidenceCalls;
    row.areas = prose.regulationAreas.map((a, i) => ({
      key: a.key, summary: a.summary,
      takeaways: a.takeaways.map(({ title, text, sectionIds }) => ({ title, text, sectionIds })),
      ...prose.diagnostics[i],
    }));
  } catch (error) {
    row.error = String(error instanceof Error ? error.message : error).slice(0, 200);
  }
  const kept = (row.areas as { takeaways: unknown[] }[] | undefined)?.reduce((n, a) => n + a.takeaways.length, 0) ?? 0;
  console.log(`${String(row.state).padEnd(3)} ${String(row.number).padEnd(10)} ${row.error ? `ERROR ${row.error}` : `${kept} takeaways`}`);
  if (/budget reached/.test(String(row.error))) stopped = true;
}
const CONCURRENCY = Number(process.env.TRIAL_CONCURRENCY ?? 5);
let next = 0;
await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
  while (next < IDS.length) await runOne(next++);
}));

const ok = results.filter((r) => !r.error);
const counts = (r: Record<string, unknown>) => (r.areas as { takeaways: unknown[] }[]).reduce((n, a) => n + a.takeaways.length, 0);
const reasons: Record<string, number> = {};
for (const r of ok) for (const a of r.areas as { omissions: { reason: string }[] }[]) {
  for (const o of a.omissions) reasons[o.reason] = (reasons[o.reason] ?? 0) + 1;
}
const summary = {
  model: classifierModel(),
  bills: results.length,
  billsWithTakeaways: ok.filter((r) => counts(r) > 0).length,
  takeaways: ok.reduce((n, r) => n + counts(r), 0),
  errors: results.length - ok.length,
  omissions: reasons,
  usage,
};
mkdirSync("data/trials", { recursive: true });
const file = `data/trials/rerun-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`;
writeFileSync(file, JSON.stringify({ summary, results }, null, 2) + "\n");
console.log(JSON.stringify(summary, null, 2));
console.log(`Wrote ${file}`);
