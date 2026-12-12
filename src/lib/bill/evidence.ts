import type { BillLine } from "./parse";

export type CitedClaim = { title: string; text: string; sectionIds: string[] };
export type VerifiedClaim = CitedClaim & { evidenceHash: string };

// Why a selected rule, or a whole area, produced no takeaway. Diagnostics
// only: never persisted on the reader-facing annotation.
export type OmissionReason =
  | "no-anchor" // no citable line fits in the writer input
  | "no-selection" // the selector returned no groups for the area
  | "incomplete-group" // a required parent, list item or exclusion is missing
  | "oversized" // evidence too long to write or judge in one request
  | "writer-abstained" // the writer returned empty strings
  | "local-filter" // quantity or term overlap check failed before the judge
  | "judge-veto" // the judge scored support below the cutoff
  | "deleted-text" // cites a line the bill strikes or repeals ("[...]")
  | "stale-outline"; // migration only: a cited line changed under the current outline
// Vetoed and filtered drafts keep their wording so reviewers can judge the judge.
export type Omission = { reason: OmissionReason; sectionIds: string[]; score?: number; title?: string; text?: string };
export type HighlightStats = { lines: number; chars: number; sections: number };

/** Highlight size and scope: how many lines, characters and top-level
 * sections one clickable highlight spans. */
export function highlightStats(sectionIds: string[], passages: ReadonlyMap<string, BillLine>): HighlightStats {
  const sections = new Set(sectionIds.map((id) => id.split(/[-~:]/)[0]));
  const chars = sectionIds.reduce((n, id) => n + (passages.get(id)?.text.length ?? 0), 0);
  return { lines: sectionIds.length, chars, sections: sections.size };
}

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
    && !body.endsWith(":") && !/\d|\b(?:shall|must|may|prohibited|required|applies)\b/i.test(body)) return false;
  return true;
}

// A lead-in that runs on into its items without a colon, as Alaska drafts
// ("The financial security must" / "(1) be in a form ..."). Only a line
// that actually has items counts; a list item ending "; and", a heading or
// a "Headnote.--" label never does.
function dangling(line: BillLine) {
  const body = line.text.trim();
  return (line.kind === "sub" || Boolean(line.paragraph)) && Boolean(body)
    && !/[.;:,!?)\]"'”’-]$/.test(body) && !/[;,]\s*(?:and|or)$/i.test(body);
}

/** Lines wholly inside a matched "[...]" span: text the bill deletes or
 * repeals (PA, AK and others bracket deletions). Unmatched brackets and
 * lines that also carry text outside the span are left alone. */
export function deletedIds(lines: BillLine[]): Set<string> {
  const bodies = lines.map((l) => `${l.label} ${l.text}`);
  const joined = bodies.join("\n");
  const inside = new Uint8Array(joined.length);
  const open: number[] = [];
  for (let i = 0; i < joined.length; i++) {
    if (joined[i] === "[") open.push(i);
    else if (joined[i] === "]" && open.length) {
      const start = open.pop()!;
      if (!open.length) inside.fill(1, start, i + 1);
    }
  }
  const deleted = new Set<string>();
  let offset = 0;
  for (const [i, line] of lines.entries()) {
    const body = bodies[i];
    let kept = false;
    let content = false;
    // The marker may sit outside the span ("(b) [Text.]"); judge the text.
    for (let j = line.label.length + 1; j < body.length; j++) {
      if (!/[A-Za-z0-9]/.test(body[j])) continue;
      content = true;
      if (!inside[offset + j]) { kept = true; break; }
    }
    if (content && !kept) deleted.add(line.id);
    offset += body.length + 1;
  }
  return deleted;
}

// Resolve dependencies from the physical outline, not by guessing a parent
// id: lists can restart, and an unnumbered paragraph can introduce a list.
// Index the whole bill, including exceptions beyond the writer's token limit.
export function evidenceGroups(lines: BillLine[], passages: ReadonlyMap<string, BillLine>) {
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();
  const scopes = new Map<string, BillLine>();
  const exclusions = new Map<BillLine | undefined, string[]>();
  const threshold = /\bthis (act|section) (?:does not|shall not) apply to\b.*\b(?:less|more|greater) than$/i;
  const leadIn = (p: BillLine) => p.text.endsWith(":") || threshold.test(p.text) || dangling(p);
  // "Subsection (a) shall not include content that is:" qualifies a sibling.
  const sibling = /^(?:[^.]{0,40}\.--)?\s*subsection \(([a-z]{1,2})\)\s+(?:does|shall) not (?:apply to|include)\b/i;
  const siblingExclusions: [string, string][] = [];
  const deleted = deletedIds(lines);
  const repeals = new Set(lines.filter((l, i) => !deleted.has(l.id) && lines[i + 1] && deleted.has(lines[i + 1].id)).map((l) => l.id));
  const stack: BillLine[] = [];
  let section: BillLine | undefined;
  for (const line of lines) {
    if (line.kind === "act" || line.kind === "section" || line.kind === "chapter") {
      section = line;
      stack.length = 0;
    }
    if (section) scopes.set(line.id, section);
    const exception = /\bthis (act|section) (?:does not|shall not) apply to\b/i.exec(line.text);
    if (exception && section) {
      const scope = exception[1].toLowerCase() === "act" ? undefined : section;
      const ids = exclusions.get(scope) ?? [];
      ids.push(line.id);
      exclusions.set(scope, ids);
    }
    const target = line.kind === "sub" && line.depth === 1 ? sibling.exec(line.text) : null;
    if (target) siblingExclusions.push([`${line.id.split("~")[0].replace(/-[^-]+$/, "")}-${target[1].toLowerCase()}`, line.id]);
    if (line.kind === "prose" && !line.paragraph && !line.id.includes(":def:")) continue;
    stack.length = line.depth;
    if (line.kind === "sub") {
      // A combined marker "(b)(1)" starts a new branch even if its
      // apparent depth would leave the previous "(a)" on the stack.
      const leads = stack.filter((p) => leadIn(p) && !boilerplate.test(p.text)
        && (p.kind !== "sub" || line.id.startsWith(`${p.id.split("~")[0]}-`)));
      parents.set(line.id, leads.map((p) => p.id));
      for (const lead of leads) {
        const list = children.get(lead.id) ?? [];
        list.push(line.id);
        children.set(lead.id, list);
      }
    }
    stack.push(line);
  }

  return (selected: string[]) => {
    const ids = new Set(selected);
    if (!ids.size) return [];
    for (const exception of exclusions.get(undefined) ?? []) ids.add(exception);
    for (const id of selected) {
      const section = scopes.get(id);
      if (section) for (const exception of exclusions.get(section) ?? []) ids.add(exception);
      for (const [scope, exception] of siblingExclusions) {
        if (id.split("~")[0] === scope || id.startsWith(`${scope}-`)) ids.add(exception);
      }
    }
    // Set iteration also visits newly required ids. A dependency outside
    // the available passages invalidates the entire group.
    for (const id of ids) {
      const line = passages.get(id);
      if (!line || !substantive(line) || deleted.has(id)) return [];
      for (const parent of parents.get(id) ?? []) ids.add(parent);
      // "Article XXIX-D ... is repealed:" lists only deleted text; nothing live can follow.
      const list = (children.get(id) ?? []).filter((child) => !deleted.has(child));
      if ((children.get(id)?.length || repeals.has(id)) && !list.length) continue;
      if (line.text.endsWith(":") || threshold.test(line.text) || (list.length && dangling(line))) {
        // Keep cumulative tests and exclusion lists whole. A single duty
        // under "shall do all of the following" can stand with its lead-in.
        if (/\b(?:all \w+ of the following conditions|unless all|does not apply to|shall not apply to)\b/i.test(line.text) || sibling.test(line.text)) {
          for (const child of list) ids.add(child);
        }
        if (!list.some((child) => ids.has(child))) return [];
      }
    }
    return [...passages.keys()].filter((id) => ids.has(id));
  };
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
