import { billKey, isBillId } from "../bill/types";
import type { DetailSelection, MapBill, StateRecord } from "./types";

/** Only the illustrative seed lacks LegiScan IDs and uses numbers as keys. */
export function mapBillRef(bill: MapBill): string {
  return bill.externalId ?? bill.n;
}

function readDetail(state: StateRecord, value: string | null): DetailSelection | null {
  const abbr = state.abbr;
  if (value?.startsWith("k:") && value.length > 2) return { abbr, k: value.slice(2) };
  if (!value?.startsWith("bill:")) return null;
  const ref = value.slice(5);
  const byId = isBillId(ref);
  const matches = state.bills.filter((b) => (byId ? b.externalId : b.n) === ref);
  return matches.length === 1 ? { abbr, bill: mapBillRef(matches[0]) } : null;
}

export function detailParam(detail: DetailSelection | null): string | null {
  if (!detail) return null;
  return detail.bill ? `bill:${detail.bill}` : `k:${detail.k}`;
}

// Keep the underlying area rail when opening a bill directly from a policy.
// The old r=1 flag is sufficient only when d already identifies the bill.
export function readerParam(detail: DetailSelection, key: string): string {
  return detail.bill ? "1" : `bill:${key.split(":")[1]}`;
}

export function readSelection(state: StateRecord | undefined, params: Pick<URLSearchParams, "get">) {
  const detail = state ? readDetail(state, params.get("d")) : null;
  const reader = params.get("r");
  if (!state || !detail || !reader) return { detail, key: null };
  const ref = detail.bill && reader === "1" ? detail.bill
    : detail.k && reader.startsWith("bill:") ? reader.slice(5) : null;
  const bill = state.bills.find((b) => b.externalId === ref);
  const key = bill?.externalId && bill.hasText && (!detail.k || bill.tags.includes(detail.k))
    ? billKey(state.abbr, bill.externalId)
    : null;
  return { detail, key };
}
