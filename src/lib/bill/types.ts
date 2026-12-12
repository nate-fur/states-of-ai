// What the Bill Reader and the bill panel read for one bill. Built server-side
// from Convex (`bills:detail` plus the stored text) by src/lib/bill/load.ts
// and served to the client by /api/bill/{state}/{externalId}.

import type { BillStatus } from "@/lib/map/types";
import type { CitationVersion } from "./parse";

export type Takeaway = {
  title: string; // under 8 words, a claim
  text: string; // 1-2 sentences
  sectionIds: string[]; // Only resolvable ids are passed to the reader.
  unresolved?: number;
};

export type BillAreaAnnotation = {
  regulationArea: string;
  citationVersion?: CitationVersion;
  summary: string;
  takeaways: Takeaway[];
};

export type BillRecord = {
  externalId: string;
  state: string;
  number: string;
  title: string;
  shortTitle?: string;
  status: BillStatus;
  date: string;
  url: string;
  regulationAreas: string[];
  session: string;
  changeHash: string;
  textHash: string;
  gist?: string;
};

export type BillTextInfo = {
  textHash: string;
  mime: string;
  sectionCount?: number;
  subdivisionCount?: number;
  wordCount?: number;
  textDate?: string;
  textType?: string;
};

export type BillDetail = {
  bill: BillRecord;
  regulationAreas: BillAreaAnnotation[];
  text: string | null;
  textInfo: BillTextInfo | null;
};

/** LegiScan IDs are decimal strings. All other URL references are legacy numbers. */
export function isBillId(ref: string): boolean {
  return /^\d+$/.test(ref);
}

export function billKey(state: string, externalId: string): string {
  return `${state}:${externalId}`;
}

/** Two takeaways can cite the same passage. Keep their focus links distinct. */
export function takeawayFocus(area: string, index: number, firstId: string): string {
  return `${area}:${index}:${firstId}`;
}

export function billPath({ state, externalId }: Pick<BillRecord, "state" | "externalId">): string {
  return `/bill/${encodeURIComponent(state)}/${encodeURIComponent(externalId)}`;
}

export function billLabel({ number, session }: Pick<BillRecord, "number" | "session">): string {
  return session ? `${number} · ${session}` : number;
}

export function displayTitle(b: { title: string; shortTitle?: string }): string {
  return b.shortTitle || b.title;
}
