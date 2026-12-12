import type { BillLine } from "./parse";

export type CitedClaim = { title: string; text: string; sectionIds: string[] };
export type VerifiedClaim = CitedClaim & { evidenceHash: string };

// The exact quotations already live in the stored source, addressed by
// (textHash, citationVersion, sectionId). Pin the rendered bodies too:
// a parser change must not transfer approval to a different passage.
export async function evidenceHash(claim: CitedClaim, passages: ReadonlyMap<string, BillLine>) {
  const payload = [claim.title, claim.text, claim.sectionIds.map((id) => [id, passages.get(id)!.text])];
  const bytes = new TextEncoder().encode(JSON.stringify(payload));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// Fast negative checks before model review. A pass alone is not approval.
const boilerplate = /\b(?:amended|added|reenacted|repealed)\s+(?:and\s+reenacted\s+)?to read(?: as(?: follows)?)?[:.]?$|^(?:as follows|definitions?|short title|effective date|severability|findings)[:.]?$/i;
const stop = new Set("the and for are with this that from any has must shall may can not only under into their have will when who such other than all before after within which each also but law bill section state use using".split(" "));

function terms(text: string) {
  const words = text.toLowerCase().replace(/\bartificial intelligence\b/g, "ai").match(/[a-z]+/g) ?? [];
  return new Set(words.filter((word) => (word.length > 2 || word === "ai") && !stop.has(word))
    .map((word) => word.replace(/(?:ies|ing|ed|s)$/, (suffix) => suffix === "ies" ? "y" : "")));
}

const small = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const tens = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const writtenNumber = new RegExp(`\\b(?:(${tens.join("|")})(?:[ ‐‑–-](${small.slice(1, 10).join("|")}))?|(${small.join("|")}))\\b`, "g");
const scales: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, billion: 1e9 };

// Match quantities with their units, not naked numbers: a section number
// or a monetary threshold is not evidence of a deadline. Ignore labels.
function quantities(text: string) {
  const normalized = text.toLowerCase().replace(/(?<=\d),(?=\d)/g, "")
    .replace(writtenNumber, (_, ten, unit, single) =>
      String(single ? small.indexOf(single) : (tens.indexOf(ten) + 2) * 10 + (unit ? small.indexOf(unit) : 0)))
    .replace(/(\d+)\s*\(\1\)/g, "$1")
    .replace(/\b(\d+(?:\.\d+)?(?: (?:thousand|million|billion))?) dollars?\b/g, "$$$1");
  const facts = new Set<string>();
  for (const [, value, scale] of normalized.matchAll(/\$\s*(\d+(?:\.\d+)?)(?:\s*(thousand|million|billion|k|m|b))?\b/g)) {
    facts.add(`$${Number(value) * (scales[scale] ?? 1)}`);
  }
  for (const [, value, unit] of normalized.matchAll(/\b(\d+(?:\.\d+)?)[\s‐‑–-]*(?:business |calendar )?(?:(hour|day|week|month|year)s?\b|(percent\b|%))/g)) {
    facts.add(`${value}:${unit ?? "%"}`);
  }
  return facts;
}

export function substantive(line: BillLine): boolean {
  const body = line.text.trim();
  if (!body || boilerplate.test(body)) return false;
  if ((line.kind === "act" || line.kind === "section") && body.split(/\s+/).length <= 4
    && !/\d|\b(?:shall|must|may|prohibited|required|applies)\b/i.test(body)) return false;
  return true;
}

/** Require the whole selected group, never silently remove a premise. */
export function evidenceIds(claim: CitedClaim, passages: ReadonlyMap<string, BillLine>): string[] {
  const ids = [...new Set(claim.sectionIds)];
  if (!ids.length || ids.some((id) => !passages.has(id) || !substantive(passages.get(id)!))) return [];
  const assertion = `${claim.title} ${claim.text}`;
  const evidence = ids.map((id) => passages.get(id)!.text).join(" ");
  const facts = quantities(evidence);
  for (const fact of quantities(assertion)) if (!facts.has(fact)) return [];

  const words = terms(assertion);
  const source = terms(evidence);
  const shared = [...words].filter((word) => source.has(word));
  if (shared.length < (words.size > 3 ? 2 : 1)) return [];
  return ids;
}
