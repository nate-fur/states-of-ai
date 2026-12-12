import "server-only";
import { convexQuery, convexUrl } from "@/lib/convex";
import { evidenceIds } from "./evidence";
import { citableIds, parseBill } from "./parse";
import { isBillId, type BillAreaAnnotation, type BillDetail, type BillRecord, type BillTextInfo } from "./types";

type DetailRow = {
  bill: BillRecord;
  regulationAreas: BillAreaAnnotation[];
  text: (BillTextInfo & { url: string | null }) | null;
};

/**
 * One bill with its annotations and full text. The text lives in Convex file
 * storage; `bills:detail` hands back a signed URL that is fetched here so the
 * client never sees storage URLs.
 */
export async function loadBillDetail(state: string, ref: string): Promise<BillDetail | null> {
  if (!convexUrl()) return null;
  const abbr = state.toUpperCase();
  const field = isBillId(ref) ? "externalId" : "number";
  const row = await convexQuery<DetailRow | null>("bills:detail", {
    state: abbr,
    [field]: ref,
  });
  if (!row || row.bill.state !== abbr || row.bill[field] !== ref) return null;
  let text: string | null = null;
  let textInfo: BillTextInfo | null = null;
  if (row.text) {
    const { url, ...info } = row.text;
    textInfo = info;
    if (url) {
      try {
        const res = await fetch(url);
        if (res.ok) text = await res.text();
      } catch (err) {
        console.error("bill text fetch failed", err);
      }
    }
  }
  // Both the map rail and the standalone reader consume this result. Never
  // present a missing or ambiguous historical citation as a working link.
  const areas = row.regulationAreas ?? [];
  const version = areas[0]?.citationVersion ?? 1;
  const lines = text && areas.length ? parseBill(text, version) : [];
  const known = new Set(citableIds(lines));
  const passages = new Map(lines.filter((l) => known.has(l.id)).map((l) => [l.id, l]));
  const regulationAreas = areas.map((area) => ({
    ...area,
    takeaways: area.takeaways.map((t) => {
      const sectionIds = (area.citationVersion ?? 1) === version ? evidenceIds(t, passages) : [];
      const unresolved = new Set(t.sectionIds).size - sectionIds.length;
      return { ...t, sectionIds, ...(unresolved ? { unresolved } : {}) };
    }),
  }));
  return { bill: row.bill, regulationAreas, text, textInfo };
}
