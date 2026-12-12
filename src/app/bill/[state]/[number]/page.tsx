import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { cache } from "react";
import { loadBillDetail } from "@/lib/bill/load";
import { billKey, billLabel, billPath, displayTitle } from "@/lib/bill/types";
import { BillReader } from "@/components/bill/reader";

export const dynamic = "force-dynamic";

type Params = Promise<{ state: string; number: string }>;
const getDetail = cache(loadBillDetail);

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { state, number: ref } = await params;
  const detail = await getDetail(state, ref);
  if (!detail) return { title: "Bill not found" };
  const { bill } = detail;
  return { title: `${bill.state} ${billLabel(bill)} · ${displayTitle(bill)}` };
}

/** Standalone reader at /bill/CA/2100942; upgrade unambiguous legacy links. */
export default async function BillPage({ params }: { params: Params }) {
  const { state, number: ref } = await params;
  const detail = await getDetail(state, ref);
  if (!detail) notFound();
  const { bill } = detail;
  if (ref !== bill.externalId || state !== bill.state) redirect(billPath(bill));
  return <BillReader bill={billKey(bill.state, bill.externalId)} data={detail} />;
}
