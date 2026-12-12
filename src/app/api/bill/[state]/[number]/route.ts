import { NextResponse } from "next/server";
import { loadBillDetail } from "@/lib/bill/load";

export const dynamic = "force-dynamic";

/** One bill with annotations and full text, for the bill panel and reader. */
export async function GET(_req: Request, ctx: { params: Promise<{ state: string; number: string }> }) {
  const { state, number: ref } = await ctx.params;
  const detail = await loadBillDetail(state, ref);
  if (!detail) return NextResponse.json({ error: "not found" }, { status: 404 });
  // A unique legacy number can become ambiguous when a new session is ingested.
  const cache = ref === detail.bill.externalId ? "private, max-age=60" : "no-store";
  return NextResponse.json(detail, { headers: { "cache-control": cache } });
}
