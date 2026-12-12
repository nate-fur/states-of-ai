import type { ActionCtx } from "../_generated/server";
import { internal } from "../_generated/api";
import { envNumber } from "../pipelines";
import {
  parseRawHits,
  parseSearchHits,
  searchPageTotal,
  type Bill,
  type BillTextDoc,
  type RawHit,
  type RawSearchEnvelope,
  type SearchEnvelope,
  type SearchHit,
} from "./parse";

// Thin wrapper over the LegiScan API. Every call reserves budget first, so a
// bug cannot run past LEGISCAN_MONTHLY_CAP (default 1000; raise it on purpose).

const BASE = "https://api.legiscan.com/";

export function legiscanCap(): number {
  return envNumber("LEGISCAN_MONTHLY_CAP", 1000);
}

async function call<T extends { status: string }>(
  ctx: ActionCtx,
  op: string,
  params: Record<string, string | number>,
): Promise<T> {
  const key = process.env.LEGISCAN_API_KEY;
  if (!key) throw new Error("LEGISCAN_API_KEY is not set");

  await ctx.runMutation(internal.apiUsage.reserve, { api: "legiscan", cap: legiscanCap() });

  const url = new URL(BASE);
  url.searchParams.set("key", key);
  url.searchParams.set("op", op);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));

  const res = await fetch(url.toString());
  if (!res.ok) throw new Error(`LegiScan ${op}: HTTP ${res.status}`);
  const body = (await res.json()) as T & { alert?: { message?: string } };
  if (body.status !== "OK") {
    throw new Error(`LegiScan ${op}: status ${body.status} ${body.alert?.message ?? ""}`.trim());
  }
  return body;
}

/**
 * Full search: 50 hits per page, each with title and last action date.
 * year: 1 = all years, 2 = current session. Used for the dated sweep.
 * Multi-word phrases must be quoted, or LegiScan turns "data center" into
 * data AND center with stemming (1,533 California hits instead of 61).
 */
export async function getSearch(
  ctx: ActionCtx,
  args: { state: string; query: string; year: number; page: number },
): Promise<SearchEnvelope> {
  return call<SearchEnvelope>(ctx, "getSearch", args);
}

/**
 * Every page of a full search. Costs one call per page. LegiScan serves at
 * most 450 hits (9 pages) per query, sorted by relevance, even when the
 * summary claims more pages, so stop at the first empty page.
 */
export async function searchAllPages(
  ctx: ActionCtx,
  args: { state: string; query: string; year: number },
): Promise<{ hits: SearchHit[]; calls: number; truncated: boolean }> {
  const first = await getSearch(ctx, { ...args, page: 1 });
  const hits = parseSearchHits(first);
  const pages = searchPageTotal(first);
  let calls = 1;
  for (let page = 2; page <= pages; page++) {
    const more = parseSearchHits(await getSearch(ctx, { ...args, page }));
    calls++;
    if (more.length === 0) break;
    hits.push(...more);
  }
  return { hits, calls, truncated: hits.length < first.searchresult.summary.count };
}

/** Raw searches usually fit on one page. Check the count across all pages
 * so a missing or repeated page can't silently look like a successful sync. */
export async function getSearchRaw(
  ctx: ActionCtx,
  args: { state: string; query: string; year: number },
): Promise<{ hits: RawHit[]; calls: number }> {
  const first = await call<RawSearchEnvelope>(ctx, "getSearchRaw", { ...args, page: 1 });
  const { count, page_total } = first.searchresult.summary;
  const hits = parseRawHits(first);
  let calls = 1;
  while (hits.length < Number(count) && calls < Number(page_total ?? 1)) {
    const next = await call<RawSearchEnvelope>(ctx, "getSearchRaw", { ...args, page: ++calls });
    hits.push(...parseRawHits(next));
  }
  if (hits.length !== Number(count) || new Set(hits.map((h) => h.bill_id)).size !== hits.length) {
    throw new Error(`Incomplete LegiScan raw search: ${hits.length} hits, expected ${count}`);
  }
  return { hits, calls };
}

export async function getBill(ctx: ActionCtx, id: number): Promise<Bill> {
  const body = await call<{ status: string; bill: Bill }>(ctx, "getBill", { id });
  return body.bill;
}

/** Base64 `doc` plus its `mime` (text/html or application/pdf). */
export async function getBillText(ctx: ActionCtx, docId: number): Promise<BillTextDoc> {
  const body = await call<{ status: string; text: BillTextDoc }>(ctx, "getBillText", { id: docId });
  return body.text;
}

