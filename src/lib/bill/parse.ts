// Turns a bill's plain text into addressable provisions. Shared by the
// Convex classifier (so takeaways cite real ids) and the Bill Reader (so it
// can highlight them). Pure: no imports, no side effects. Ported from the
// design handoff's parseBill(); the reflow pass is ours, because text
// converted from LegiScan HTML or PDF arrives with stray line breaks.
//
// Ids: `c<section>[-<sub>…]` for codified sections ("c22757.12-a-1" is
// § 22757.12 (a)(1)), `s<n>[-<sub>…]` for uncodified act sections. Ids are a
// pure function of the text and citation version. Keep the old outline for
// existing annotations: a reused id must never silently change its meaning.

export type CitationVersion = 1 | 2 | 3 | 4 | 5;

// Kansas uses “New Sec.” alongside ordinary “Sec.”. Recognizing a new
// parent changes descendant ids, so never reinterpret a saved v1/v2 link.
const NEW_ACT = /^New (Sec\.|Section)\s*(\d+)\.(?!\d)\s*(.*)$/;

export const CURRENT_OUTLINE = 5;

export type LineKind = "act" | "chapter" | "section" | "sub" | "prose";

export type BillLine = {
  id: string;
  kind: LineKind;
  depth: number; // 0 for headings; subdivisions count from 1 in the order each section introduces its markers
  label: string; // "Sec. 1", "§ 22602", "(b) (1)"
  text: string;
  paragraph?: number; // unnumbered operative prose under a provision, v4+
};

// Uncodified act sections: "SECTION 1.", "Sec. 2.", "Section 3." (not "Sec. 552.051.").
const ACT = /^(SECTION|Section|SEC\.|Sec\.)\s*(\d+)\.(?!\d)\s*(.*)$/;
const CHAPTER = /^(CHAPTER|SUBCHAPTER|SUBTITLE|ARTICLE|PART)\s+([\w.]+)\.\s*(.*)$/;
// Codified sections: California "22757.12. (a) …", Texas "Sec. 552.051.  HEADING. (a) …",
// Alaska "Sec. 15.80.009.", Vermont "§ 2031.", New York "§ 227-g.", South Carolina "Section 7-25-230.".
// The terminal period may not be followed by a digit, or "Section 541.001, …" would parse as § 541.
const SECTION = /^(?:(?:§|Sec\.|Section)\s*)?(\d{3,6}(?:\.\d+)?|\d+[A-Za-z]?(?:[.-][A-Za-z0-9]+)+)\.(?!\d)\s*(.*)$/;
// Subdivision markers only: (a) (12) (A) (iv) and hyphenated (b-1); not "(HIPAA)".
const LEAD = /^\(([a-z]|\d{1,3}|[A-Z]|[ivx]+|[IVX]+|[a-z]-\d{1,2}|\d{1,3}-[a-z])\)\s*/;
// Numbered subsections without parentheses, as in Nevada, New York, North Dakota: "1. Any communication…".
const NUM = /^(\d{1,2}|[a-z]|[IVX]{1,5})\.\s+(?=[A-Za-z"“(])/;
const CAPITAL = /^([A-Z])\.\s+(?=[A-Z"“(])/;
const SUBDIVISION = /^(Subd\.|Subdivision) (\d+)\.\s*(.*)$/;
// New Hampshire: "1 Department of Information Technology; Council. RSA 21-R:6 is repealed…" (number, heading, no period).
const NH_ACT = /^(\d{1,2}) ([A-Z][A-Za-z ,;'’-]{3,80}\.)\s+(.*)$/;
// Page furniture that PDFs and line-numbered HTML leave behind.
const JUNK = [
  /^[A-Z]{1,2}\.\s?\d+\s+\d+$/, // New York "A. 3930 2"
  /^\S+ - \d+ - LRB.*$/, // Illinois "SB2203 - 2 - LRB104 …"
  /^LRB\d+.*$/,
  /^LBD\d+.*$/,
  /^EXPLANATION--.*$/,
  /^\[ \] is old law to be omitted\.$/,
  /^\d{2}\.\d{4}\.\d{5}$/, // North Dakota "25.0912.01000"
];

function isMarker(line: string, version: CitationVersion): boolean {
  return ACT.test(line) || CHAPTER.test(line) || SECTION.test(line) || LEAD.test(line) || NUM.test(line)
    || (version >= 4 && (CAPITAL.test(line) || SUBDIVISION.test(line)));
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", sect: "§", mdash: "—", ndash: "–",
  ldquo: "“", rdquo: "”", lsquo: "‘", rsquo: "’", hellip: "…",
};

/**
 * Clean one converted text before parsing: decode entities the HTML pass
 * missed, undo letters split by markup ("S ECTION", "( A)"), strip PDF line
 * numbers when most lines carry them, and drop page furniture.
 */
export function normalize(raw: string): string[] {
  const decoded = raw
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCharCode(Number(d)))
    .replace(/&([a-z]+);/gi, (m, name: string) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/\u00a0/g, " ");
  let lines = decoded
    .split("\n")
    .map((l) => l.replace(/[\uE000-\uF8FF\u2022\u25A0-\u25FF]/g, " ").replace(/\s+/g, " ").trim())
    .filter((l) => l && !JUNK.some((j) => j.test(l)));
  const share = (re: RegExp) => lines.filter((l) => re.test(l)).length / Math.max(1, lines.length);
  // Leading line numbers: "12 (b) "Disparate impact analysis" means …".
  if (share(/^\d{1,3} \S/) >= 0.4) lines = lines.map((l) => l.replace(/^\d{1,3} (?=\S)/, ""));
  // Trailing line numbers glued to the text: "…A person may not6".
  if (share(/[^\d\s]\d{1,2}$/) >= 0.4) lines = lines.map((l) => l.replace(/(?<=[^\d\s])\d{1,2}$/, ""));
  lines = lines.map((l) =>
    l
      .replace(/^([A-Z]) (ECTION|ection|EC\.|ec\.)\b/, "$1$2") // "S ECTION 1." split by markup
      .replace(/\( ([A-Za-z0-9-]{1,3})\)/g, "($1)") // "( A)"
      .replace(/^NEW SECTION\.\s*/, "") // Washington
      .replace(/^["“](?=(?:§|Sec\.|Section|SECTION)\s*)/, "") // quoted new sections: "§ 163-278.18A. …
      .replace(/^((?:§|Sec\.|Section)\s*[\w.:-]*\d)\s+\./, "$1.") // Virginia, Michigan: "§ 59.1-200 ." with a space before the period
      .replace(/^§\s*(\d{1,2})\.(?![\d-])/, "Sec. $1."), // New York writes act sections as "§ 2."
  );
  return lines.filter(Boolean);
}

/** True when a line ends the way a provision ends. */
function closed(line: string): boolean {
  return /[.:;!?”"’')\]]$/.test(line);
}

// A single decimal could be part of a statute. Require a sequential
// page.line gutter and a numbered section before stripping MN line numbers.
function cleanLayout(raw: string): string {
  if (/^(\d+)\.1 .+\r?\n\1\.2 .+\r?\n\1\.3 /m.test(raw) && /^\d+\.\d+ Section \d+\./m.test(raw)) {
    raw = raw.replace(/^\d+\.\d+[ \t]+/gm, "");
  }
  return raw
    // Alaska alternates bill identifiers on odd/even pages. The session
    // number in a header is not the value of a threshold split over pages.
    .replace(/^\d{2}-LS\d+\\[A-Z0-9.]+[ \t]*$/gm, "")
    .replace(/^(?:[HS]B\d+[A-Z]* -\d+- (?:CS)?[HS]B \d+(?:\(\w+\))?|(?:CS)?[HS]B \d+(?:\(\w+\))? -\d+- [HS]B\d+[A-Z]*)[ \t]*$/gm, "")
    .replace(/^New Text Underlined \[DELETED TEXT BRACKETED\][ \t]*$/gm, "")
    .replace(/^START_STATUTE +/gm, "").replace(/ *END_STATUTE *$/gm, "")
    .replace(/^[ \t]*\( +([a-zA-Z]|\d{1,3}|[ivxIVX]+) +\)/gm, "($1)")
    .replace(/^\d{5}[HS]B\d+PN\d+ - \d+ - *$/gm, "")
    .replace(/^1\r?\n2\r?\n3\r?\n(?:\d{1,2}\r?\n){10,}/gm, "");
}

const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");

/** The number a line ends with when spelled out ("within thirty", "forty-five"). */
function spelled(line: string): number | undefined {
  const m = /\b(?:(twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[-\s](one|two|three|four|five|six|seven|eight|nine))?|(\w+))$/i.exec(line);
  if (!m) return undefined;
  if (m[1]) return (TENS.indexOf(m[1].toLowerCase()) + 2) * 10 + (m[2] ? ONES.indexOf(m[2].toLowerCase()) : 0);
  const i = ONES.indexOf(m[3]!.toLowerCase());
  return i >= 0 ? i : undefined;
}

/**
 * Re-join lines that a text conversion split apart, so each provision is one
 * line as the parser expects:
 * - "SECTION 1." or "13663." alone takes the following line.
 * - A line that starts no marker, follows an unclosed line, or begins in
 *   lower case, is a continuation of the previous line.
 * - So is a bare "Section 551.108." after an unclosed line: a cross-reference
 *   the conversion wrapped, not a heading.
 */
export function reflow(raw: string, version: CitationVersion = CURRENT_OUTLINE): string[] {
  const out: string[] = [];
  // Kansas PDFs put the entire line-number column and running header
  // between page fragments, sometimes halfway through a provision.
  const source = version >= 3
    ? raw.replace(/^1\r?\n2\r?\n3\r?\n(?:\d{1,2}\r?\n){20,60}(?:SB|HB) \d+ \d+\r?$/gm, "")
    : raw;
  for (const raw5 of normalize(version >= 4 ? cleanLayout(source) : source)) {
    // Alaska marks bill sections "* Section 1." / "* Sec. 2.", v5+.
    const line = version >= 5 ? raw5.replace(/^\* (?=(?:Section|Sec\.) \d+\.)/, "") : raw5;
    if (version >= 3 && NEW_ACT.test(line)) {
      // Keep the prefix until after reflow: unlike a standalone Sec. heading,
      // the rest of this line may be a wrapped first subdivision.
      out.push(line);
      continue;
    }
    const prev = out[out.length - 1];
    if (prev !== undefined) {
      // “... section 2(c) and” / “(g), and amendments thereto.”
      if (version >= 3 && /\)\s+(?:and|or)$/i.test(prev) && /^\([a-z]\),/.test(line)) {
        out[out.length - 1] = prev + " " + line;
        continue;
      }
      // "within thirty" + "(30) days": the numeral restates the word, v5+.
      const restated = version >= 5 ? /^\((\d{1,3})\)\s/.exec(line) : null;
      if (restated && spelled(prev) === Number(restated[1])) {
        out[out.length - 1] = prev + " " + line;
        continue;
      }
      // NJ PDFs wrap "... pursuant to subsection" / "b. of this section".
      // This is part of the sentence, not a new item in the outline.
      if (version !== 1 && /\b(?:subsection|paragraph|subparagraph|subdivision)$/i.test(prev)
        && /^(?:[a-z]|\d{1,2})\.\s+of\b/.test(line)) {
        out[out.length - 1] = prev + " " + line;
        continue;
      }
      const bareHeading =
        /^(SECTION|Section|SEC\.|Sec\.)(\s*\d+\.)?$/.test(prev) ||
        /^(?:(?:§|Sec\.|Section)\s*)?\d[\w.-]*\.$/.test(prev) ||
        /^(\(\w{1,4}\)\s*)+$/.test(prev) ||
        /^\d{1,2}\.$/.test(prev);
      if (bareHeading && (!isMarker(line, version) || LEAD.test(line) || NUM.test(line))) {
        out[out.length - 1] = prev + " " + line;
        continue;
      }
      // "…rights under" + "Section 551.108.": a spelled-out reference with nothing heading-like
      // after the number, following a line that stops mid-sentence. Headings are "Sec." or bare.
      const sm = /^(Section|§)\s/.test(line) && !ACT.test(line) ? line.match(SECTION) : null;
      const bareRef = !!sm && (sm[2] === "" || /^[a-z]/.test(sm[2]!)) && /[a-z]$/.test(prev);
      const continuation =
        (!isMarker(line, version) || bareRef) && !ACT.test(prev) && !CHAPTER.test(prev) && (!closed(prev) || (!bareRef && /^[a-z]/.test(line)));
      if (continuation) {
        // "auto-" + "mated": a word hyphenated across a wrapped line.
        const hyphenated = /[a-z]-$/.test(prev) && /^[a-z]/.test(line);
        out[out.length - 1] = hyphenated ? prev.slice(0, -1) + line : prev + " " + line;
        continue;
      }
    }
    out.push(line);
  }
  return out;
}

/** Sentence case for SHOUTED headings, as in the handoff. */
function titleCase(s: string): string {
  return s ? s.charAt(0) + s.slice(1).toLowerCase() : s;
}

type Marker = { s: string; bare: boolean }; // bare = "1." style, no parentheses

/** Marker classes; each section learns its own depth order from the order they first appear. */
type MarkerClass = "subdivision" | "capital-bare" | "num-bare" | "alpha-bare" | "alpha-lower" | "num" | "alpha-upper" | "roman-lower" | "roman-upper";

export function parseBill(raw: string, version: CitationVersion = CURRENT_OUTLINE): BillLine[] {
  const out: BillLine[] = [];
  let sec: string | null = null;
  // Per-section outline state: which marker classes have appeared, in depth order, and the current path.
  let order: MarkerClass[] = [];
  let path: (string | null)[] = [];

  const reset = () => {
    order = [];
    path = [];
  };

  const prevLetter = (l: string): string => String.fromCharCode(l.charCodeAt(0) - 1);

  // "(i)" is a roman numeral unless it continues an alphabetic run ("(h)" then "(i)").
  const classify = (m: Marker): MarkerClass => {
    const l = m.s;
    if (m.bare) {
      if (l.startsWith("subd")) return "subdivision";
      if (/^\d+$/.test(l)) return "num-bare";
      if (version >= 4 && /^[A-Z]$/.test(l) && (!/^[IVX]$/.test(l) || order.includes("capital-bare"))) return "capital-bare";
      if (/^[IVX]+$/.test(l)) return "roman-upper";
      // "4. a. (1) (c)" has four levels, not two sibling letters.
      return version !== 1 ? "alpha-bare" : "alpha-lower";
    }
    if (/^\d+$/.test(l)) return "num";
    const asAlpha = (cls: MarkerClass): boolean => {
      const d = order.indexOf(cls);
      return d >= 0 && path[d] === prevLetter(l);
    };
    if (/^[ivx]+$/.test(l)) {
      if (l.length === 1 && asAlpha("alpha-lower")) return "alpha-lower";
      if (l.length === 1 && !order.includes("roman-lower") && !order.includes("alpha-lower")) return "alpha-lower";
      return "roman-lower";
    }
    if (/^[IVX]+$/.test(l)) {
      if (l.length === 1 && asAlpha("alpha-upper")) return "alpha-upper";
      if (l.length === 1 && !order.includes("roman-upper") && !order.includes("alpha-upper")) return "alpha-upper";
      return "roman-upper";
    }
    if (/^[a-z](-\d+)?$/.test(l)) return "alpha-lower";
    if (/^[A-Z]$/.test(l)) return "alpha-upper";
    return "num";
  };

  const depthOf = (m: Marker): number => {
    const cls = classify(m);
    let d = order.indexOf(cls);
    if (d < 0) {
      order.push(cls);
      d = order.length - 1;
    }
    return d + 1;
  };

  // Track the enclosing path so "(2)" after "(b) (1)" resolves to b-2.
  const subId = (subs: Marker[]): { id: string; depth: number } => {
    let depth = 1;
    for (const m of subs) {
      depth = depthOf(m);
      path = path.slice(0, depth - 1);
      while (path.length < depth - 1) path.push(null);
      path.push(m.s);
    }
    return { id: (sec || "x") + "-" + path.filter(Boolean).join("-"), depth };
  };

  const leads = (text: string): { subs: Marker[]; rest: string } => {
    const subs: Marker[] = [];
    let rest = text;
    let m: RegExpMatchArray | null;
    for (;;) {
      if ((m = rest.match(LEAD))) subs.push({ s: m[1]!, bare: false });
      else if ((m = rest.match(NUM) ?? (version >= 4 ? rest.match(CAPITAL) : null))) subs.push({ s: m[1]!, bare: true });
      else break;
      rest = rest.slice(m[0].length);
    }
    return { subs, rest };
  };
  const label = (subs: Marker[]) => subs.map((m) => (m.bare ? `${m.s}.` : `(${m.s})`)).join(" ");
  const pushSub = (subs: Marker[], text: string) => {
    const { id, depth } = subId(subs);
    out.push({ id, kind: "sub", depth, label: label(subs), text });
  };
  // "Heading. (a) …" or "Heading. 1. …": a sentence-case heading followed by the first subdivision.
  const splitHeading = (rest: string): { head: string; rest: string } => {
    const sm = rest.match(/^([A-Z][^.]{0,80}\.)\s+((?:\(|\d{1,2}\.\s).*)$/);
    return sm ? { head: sm[1]!, rest: sm[2]! } : { head: "", rest };
  };

  const lines = reflow(raw, version);
  const lineNumbered = lines.filter((l) => /^\d{1,3} \S/.test(l)).length / Math.max(1, lines.length) >= 0.2;
  // A bare section can start directly with a child ("1. a. Definitions.").
  // Recognize it before consuming the child so even a one-section act has a
  // parent anchor and each new numbered section resets the nesting order.
  const numberedActs = version !== 1
    && !lines.some((l) => ACT.test(l) || (version >= 3 && NEW_ACT.test(l)) || SECTION.test(l) || (!lineNumbered && NH_ACT.test(l)))
    && /^\d{1,2}\. /.test(lines.find((l) => LEAD.test(l) || NUM.test(l)) ?? "");
  for (const rawLine of lines) {
    const line = numberedActs && /^\d{1,2}\. /.test(rawLine) && NUM.test(rawLine) ? `SECTION ${rawLine}` : rawLine;
    let m: RegExpMatchArray | null;
    if ((m = line.match(ACT) ?? (version >= 3 ? line.match(NEW_ACT) : null))) {
      sec = "s" + m[2];
      reset();
      const { head, rest } = splitHeading(m[3] ?? "");
      const { subs, rest: body } = leads(rest);
      out.push({ id: sec, kind: "act", depth: 0, label: "Sec. " + m[2], text: subs.length ? head : head ? head + " " + body : body });
      if (subs.length) pushSub(subs, body);
      continue;
    }
    if (!lineNumbered && (m = line.match(NH_ACT))) {
      sec = "s" + m[1];
      reset();
      const { subs, rest: body } = leads(m[3] ?? "");
      out.push({ id: sec, kind: "act", depth: 0, label: "Sec. " + m[1], text: subs.length ? m[2]! : m[2] + " " + body });
      if (subs.length) pushSub(subs, body);
      continue;
    }
    if ((m = line.match(CHAPTER))) {
      const kind = m[1]!.charAt(0) + m[1]!.slice(1).toLowerCase();
      out.push({
        id: m[1]!.toLowerCase() + m[2] + "-" + out.length,
        kind: "chapter",
        depth: 0,
        label: kind + " " + m[2],
        text: titleCase(m[3] ?? ""),
      });
      continue;
    }
    if ((m = line.match(SECTION))) {
      sec = "c" + m[1]!.replace(/-/g, "_");
      reset();
      let rest = m[2] ?? "";
      let head = "";
      const hm = rest.match(/^([A-Z][A-Z0-9 ,;:&'’()-]*?\.)\s*(.*)$/);
      if (hm && !/[a-z]/.test(hm[1]!)) {
        head = titleCase(hm[1]!);
        rest = hm[2]!;
      } else {
        ({ head, rest } = splitHeading(rest));
      }
      const { subs, rest: body } = leads(rest);
      const secText = head || (subs.length ? "" : body);
      out.push({ id: sec, kind: "section", depth: 0, label: "§ " + m[1]!, text: secText });
      if (subs.length) pushSub(subs, body);
      else if (head && body) out.push({ id: sec + "-p", kind: "prose", depth: 0, label: "", text: body });
      continue;
    }
    if (version >= 4 && (m = line.match(SUBDIVISION))) {
      reset();
      const { id, depth } = subId([{ s: `subd${m[2]}`, bare: true }]);
      const { head, rest } = splitHeading(m[3]!);
      const { subs, rest: body } = leads(rest);
      out.push({ id, depth, kind: "sub", label: `${m[1]} ${m[2]}.`, text: subs.length ? head : m[3]! });
      if (subs.length) pushSub(subs, body);
      continue;
    }
    if (LEAD.test(line) || NUM.test(line) || (version >= 4 && CAPITAL.test(line))) {
      const { subs, rest } = leads(line);
      pushSub(subs, rest);
      continue;
    }
    out.push({ id: "p" + out.length, kind: "prose", depth: 0, label: "", text: line });
  }
  // No headings at all, but top-level "1." "2." items: those are the act's sections.
  const anchored = out.some((l) => l.kind === "section" || l.kind === "act");
  const tops = out.filter((l) => l.kind === "sub" && l.depth === 1);
  if (!anchored && tops.length && tops.every((l) => /^\d+\.$/.test(l.label))) {
    for (const l of out) {
      if (!l.id.startsWith("x-")) continue;
      l.id = "s" + l.id.slice(2);
      if (l.depth === 1) {
        l.kind = "act";
        l.depth = 0;
        l.label = "Sec. " + l.label.slice(0, -1);
      }
    }
  }
  // Unnumbered definitions can carry the whole rule (e.g. who is covered).
  // Anchor them to the enclosing provision rather than to a line number.
  let parent = "";
  let paragraph = 0;
  const counts = new Map<string, number>();
  for (const l of out) {
    if (l.kind === "act" || l.kind === "section") {
      parent = l.id;
      paragraph = 0;
    }
    if (l.kind === "chapter") parent = "";
    if (version !== 1 && parent && l.kind === "prose") {
      const term = /^(?:An? |The )?["“]([^"”]{1,80})["”] (?:means|includes|does not include|is defined as)\b/i.exec(l.text);
      const slug = term?.[1]?.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
      if (slug) l.id = `${parent}:def:${slug}`;
      else if (version >= 4 && /:$|\b(?:shall|must|may|prohibited|required|applies|does not apply)\b/i.test(l.text)) {
        l.paragraph = ++paragraph;
        if (l.id !== `${parent}-p`) l.id = `${parent}:p:${paragraph}`;
      }
    }
    counts.set(l.id, (counts.get(l.id) ?? 0) + 1);
  }
  // Repeated headings, lists that restart, and even prose ids can collide.
  // Qualify *every* occurrence so an old ambiguous id matches none of them.
  const seen = new Map<string, number>();
  for (const l of out) {
    if (counts.get(l.id)! < 2) continue;
    const n = (seen.get(l.id) ?? 0) + 1;
    seen.set(l.id, n);
    l.id += `~${n}`;
  }
  return out;
}

/** "c22757.12-a-1" → "§ 22757.12 (a)(1)"; "s5-f" → "Sec. 5 (f)". */
export function cite(id: string): string {
  const [base, occurrence] = id.split("~");
  if (occurrence) return `${cite(base!)} · occurrence ${occurrence}`;
  const [section, paragraph] = id.split(":p:");
  if (paragraph) return `${cite(section!)} · paragraph ${paragraph}`;
  const [parent, term] = id.split(":def:");
  if (term) return `${cite(parent!)} · “${term.replace(/_/g, " ")}”`;
  const m = id.match(/^([cs])([\w.]+?)(?:-(.*))?$/);
  if (!m) return id.startsWith("x-") ? id.slice(2).split("-").map((s) => `(${s})`).join("") : id;
  const subs = m[3] ? " " + m[3].split("-").map((s) => s.startsWith("subd") ? `Subd. ${s.slice(4)}` : `(${s})`).join("") : "";
  return (m[1] === "c" ? "§ " : "Sec. ") + m[2]!.replace(/_/g, "-") + subs;
}

export type TextCounts = { sectionCount: number; subdivisionCount: number; wordCount: number };

export function countText(text: string, lines: BillLine[] = parseBill(text)): TextCounts {
  return {
    sectionCount: lines.filter((l) => l.kind === "section").length,
    subdivisionCount: lines.filter((l) => l.kind === "sub").length,
    wordCount: text.split(/\s+/).filter(Boolean).length,
  };
}

/** Only offer citations for complete passages the writer actually received.
 * Don't infer ids from brackets in the underlying legislative text. */
/** `skip`: lines shown for context but never offered as citations. */
export function writerSource(lines: BillLine[], limit: number, skip: ReadonlySet<string> = new Set()) {
  const citable = new Set(citableIds(lines).filter((id) => !skip.has(id)));
  const ids: string[] = [];
  const parts: string[] = [];
  let remaining = limit;
  for (const l of lines) {
    const tag = citable.has(l.id) ? `[${l.id}] ` : "";
    const body = `${l.label} ${l.text}`.trim();
    const line = (tag + body).trim();
    if (line.length > remaining) {
      if (!parts.length) parts.push(body.slice(0, limit));
      parts.push("[... truncated ...]");
      break;
    }
    if (tag) ids.push(l.id);
    parts.push(line);
    remaining -= line.length + 1;
  }
  return { text: parts.join("\n"), ids, structured: citable.size > 0 };
}

/** Ids a takeaway may cite: sections, subdivisions, definitions and act sections. */
export function citableIds(lines: BillLine[]): string[] {
  const anchored = lines.some((l) => l.kind === "section" || l.kind === "act");
  return lines
    .filter((l) => (l.kind === "section" || l.kind === "sub" || l.kind === "act" || l.id.includes(":def:") || l.paragraph) && !(anchored && l.id.startsWith("x-")))
    .map((l) => l.id);
}
