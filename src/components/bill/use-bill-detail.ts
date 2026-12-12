"use client";

import { useEffect, useState } from "react";
import { billKey, billPath, isBillId, type BillDetail } from "@/lib/bill/types";

// Loads one bill's annotations and text from /api/bill/{state}/{externalId}
// and keeps them for the session, so the panel and the reader share a fetch.

const cache = new Map<string, Promise<BillDetail | null>>();

export function fetchBillDetail(key: string): Promise<BillDetail | null> {
  let p = cache.get(key);
  if (!p) {
    const [state, externalId] = key.split(":");
    if (!isBillId(externalId) || key !== billKey(state, externalId)) return Promise.resolve(null);
    p = fetch(`/api${billPath({ state, externalId })}`)
      .then((r) => (r.ok ? (r.json() as Promise<BillDetail>) : null))
      .then((data) => data?.bill.state === state && data.bill.externalId === externalId ? data : null)
      .catch(() => null)
      .then((data) => {
        if (!data) cache.delete(key);
        return data;
      });
    cache.set(key, p);
  }
  return p;
}

/** `key` is "CA:2100942"; pass null (or enabled=false) to skip loading. */
export function useBillDetail(key: string | null, enabled = true): { data: BillDetail | null; loading: boolean } {
  // Only the fetch callback writes state, so a key change never sets state
  // synchronously inside the effect; "loading" is derived from the mismatch.
  const [res, setRes] = useState<{ key: string; data: BillDetail | null } | null>(null);
  useEffect(() => {
    if (!key || !enabled) return;
    let alive = true;
    fetchBillDetail(key).then((data) => {
      if (alive) setRes({ key, data });
    });
    return () => {
      alive = false;
    };
  }, [key, enabled]);
  if (!key || !enabled) return { data: null, loading: false };
  return res?.key === key ? { data: res.data, loading: false } : { data: null, loading: true };
}
