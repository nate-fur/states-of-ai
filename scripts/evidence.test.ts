import { expect, test, vi } from "vitest";
import type { Doc } from "../convex/_generated/dataModel";
import { reviewedCitations } from "../convex/legiscan/citationReviews";
import { checkEvidence } from "../convex/legiscan/evidence";
import { ask } from "../convex/legiscan/typesafe";
import { readFileSync } from "node:fs";
import { deletedIds, evidenceGroups, evidenceIds } from "../src/lib/bill/evidence";
import { citableIds, parseBill, writerSource } from "../src/lib/bill/parse";
import { foldPlan } from "../src/lib/bill/fold";

vi.mock("../convex/legiscan/typesafe", () => ({ ask: vi.fn() }));

// KS SB 51, introduced PDF, p. 5. An existing id for the next section
// used to pass validation even though none of the terms appear there.
const draft = `New Section 1. Definitions.
(a) "Secretary" means the secretary of commerce.
New Sec. 3. (a) On and after July 1, 2025, a qualified firm that meets
the requirements of section 2 may be eligible for a sales tax exemption.
(b) The sales tax exemption shall be valid:
(1) For 15 years after the date of commencement of operations for
qualified firms making an investment of at least $250,000,000 in a
qualified data center;
(2) for 30 years after the date of commencement of operations for
qualified firms making an investment of at least $500,000,000 in a
qualified data center; or
(3) for 60 years after the date of commencement of operations for
qualified firms making an investment of at least $1,000,000,000 in a
qualified data center.
Sec. 4. K.S.A. 2024 Supp. 79-3606 is hereby amended to read as
follows: 79-3606. The following shall be exempt from the tax imposed by this act:`;
const claim = {
  title: "Exemption length scales with investment",
  text: "Exemption terms: 15 years for $250M investment, 30 years for $500M, and 60 years for $1B.",
  sectionIds: ["s4"],
};
const lines = parseBill(draft);
const passages = new Map(lines.map((l) => [l.id, l]));

test("children retain prohibitions but do not inherit the previous sibling's restrictions", () => {
  const lines = parseBill(`Section 4. Platform duties.
(a) A provider may not:
(1) Strip a provenance label.
(b)(1) A provider must publish contact details.`);
  const complete = evidenceGroups(lines, new Map(lines.map((l) => [l.id, l])));
  expect(complete(["s4-a-1"])).toEqual(["s4-a", "s4-a-1"]);
  expect(complete(["s4-a"])).toEqual([]);
  expect(complete(["s4-b-1"])).toEqual(["s4-b-1"]);
});

test("AK SB 250: a page header cannot become an exclusion threshold", () => {
  const lines = parseBill(`Sec. 42.05.435. Contracts for data centers.
(a) Utilities must file contracts.
(l) This section does not apply to a data center that consumes less than
34-LS1378\\G
SB0250B -5- CSSB 250(CRA)
New Text Underlined [DELETED TEXT BRACKETED]
(1) 15 megawatts of peak power demand from an electric utility; and
(2) 1,500,000,000 standard cubic feet of gas annually from a gas utility.`);
  const byId = new Map(lines.map((l) => [l.id, l]));
  expect(byId.get("c42.05.435-l")?.text).toMatch(/less than$/);
  expect(evidenceGroups(lines, byId)(["c42.05.435-a"])).toEqual([
    "c42.05.435-a", "c42.05.435-l", "c42.05.435-l-1", "c42.05.435-l-2",
  ]);
  byId.delete("c42.05.435-l-2");
  expect(evidenceGroups(lines, byId)(["c42.05.435-a"])).toEqual([]);
});

test("the Kansas takeaway highlights the schedule in the displayed draft, not the amendment heading", () => {
  const titles = [
    "Must meet big investment and jobs test", "Construction, equipment and labor exempt",
    claim.title, "Secretary certification and agreement required", "Audits, reporting and recapture powers",
  ];
  const row = {
    state: "KS", externalId: "1931363", textHash: "389aa47cae0eaacbab6d6a8a1e712b88", regulationArea: "dc",
    takeaways: titles.map((title) => title === claim.title ? claim : { title, text: title, sectionIds: ["s4-z-xxxx"] }),
  } as Doc<"billRegulationAreas">;
  const result = reviewedCitations(row);
  expect(result.citationVersion).toBe(3);
  expect(reviewedCitations({ ...row, textHash: "different" }).takeaways[2]).toEqual(claim);
  expect(citableIds(parseBill(draft, 2))).not.toContain("s3-b-1");
  expect(passages.get("s3-a")?.text).toContain("may be eligible");
  expect(evidenceIds(claim, passages)).toEqual([]);
  const ids = evidenceIds(result.takeaways[2], passages);
  expect(ids).toEqual(["s3-b", "s3-b-1", "s3-b-2", "s3-b-3"]);
  expect(writerSource(lines, 4000).ids).toEqual(expect.arrayContaining(ids));
  const positions = ids.map((id) => lines.findIndex((l) => l.id === id));
  const windows = foldPlan(lines, positions, {});
  for (const i of positions) expect(windows.some((w) => w.kind === "lines" && w.from <= i && i <= w.to)).toBe(true);
  expect(evidenceIds({ ...claim, sectionIds: ids.slice(0, -1) }, passages)).toEqual([]);
});

test.each([
  ["The operator shall report within thirty (30) days.", "Report within 30 days.", true],
  ["Developers shall report within seventy-two hours.", "Developers must report within 72 hours.", true],
  ["Developers shall report within twenty-four (24) hours.", "Developers must report within 4 hours.", false],
  ["Fees are ten thousand dollars per violation.", "Fees are $10,000 per violation.", true],
  ["The operator shall report within 30 months.", "Report within 30 days.", false],
  ["Fees are $5,000 per violation.", "Fees are $50,000 per violation.", false],
  ["The tax rate is 5 percent.", "Tax rate is 5%.", true],
  ["The tax rate is 5 percent.", "Tax rate is 6%.", false],
  ["The board shall publish its meeting schedule.", "Operators must audit privacy controls.", false],
  ["Privacy controls are hereby amended to read as follows:", "Operators must audit privacy controls.", false],
  ["Data center tax exemptions.", "Data center tax exemptions apply to operators.", false],
])("screens the passage %s against %s", (body, text, matches) => {
  const [line] = parseBill(`Sec. 1. ${body}`);
  expect(evidenceIds({ title: "", text, sectionIds: ["s1"] }, new Map([["s1", line]]))).toEqual(matches ? ["s1"] : []);
});

test("the judge sees only each claim's exact evidence and can veto a plausible word match", async () => {
  const claims = [
    { ...claim, sectionIds: ["s3-b", "s3-b-1", "s3-b-2", "s3-b-3"] },
    { title: "No sales tax exemption", text: "A qualified firm is never eligible for a sales tax exemption.", sectionIds: ["s3-a"] },
    { ...claim },
  ];
  vi.mocked(ask).mockResolvedValueOnce({
    model: "test", usage: { input_tokens: 0, output_tokens: 0 },
    answers: { support_0: { type: "noul", noul: 0.96 }, support_1: { type: "noul", noul: 0.15 } },
  });
  const { calls, accepted } = await checkEvidence({} as Parameters<typeof ask>[0], claims, passages);
  expect(calls).toBe(1);
  const { questions } = vi.mocked(ask).mock.calls[0][1];
  expect(Object.keys(questions)).toEqual(["support_0", "support_1"]);
  expect(questions.support_1.instructions).toMatchObject({ evidence: [passages.get("s3-a")!.text] });
  expect([...accepted.values()]).toEqual([{ ...claims[0], evidenceHash: expect.stringMatching(/^[a-f0-9]{64}$/) }]);
});

// Stored production texts of bills that came back empty in the December
// 2026 trial (data/samples/evidence/README.md).
function stored(bill: string) {
  const lines = parseBill(readFileSync(new URL(`../data/samples/evidence/${bill}.txt`, import.meta.url), "utf8"));
  const known = new Set(citableIds(lines));
  return { lines, complete: evidenceGroups(lines, new Map(lines.filter((l) => known.has(l.id)).map((l) => [l.id, l]))) };
}

test("AK SB 250: a lead-in without a colon governs its items", () => {
  const { complete } = stored("AK_SB250");
  const exclusion = ["c42.05.435-l", "c42.05.435-l-1", "c42.05.435-l-2"];
  // "The community benefit agreement ... must" / "(1) require the customer ... to" / "(A) submit ..."
  expect(complete(["c42.05.435-j-1-A"])).toEqual(["c42.05.435-j", "c42.05.435-j-1", "c42.05.435-j-1-A", ...exclusion]);
  expect(complete(["c42.05.435-g-2"])).toEqual(["c42.05.435-g", "c42.05.435-g-2", ...exclusion]);
  // "The financial security must" cannot be highlighted without an item.
  expect(complete(["c42.05.435-g"])).toEqual([]);
  // A stand-alone duty is unchanged.
  expect(complete(["c42.05.435-b"])).toEqual(["c42.05.435-b", ...exclusion]);
  // Unnumbered lead-in after an empty "(a)": "The plan must specify the actions the person will take to"
  expect(complete(["c46.03.125-a-1"])).toEqual([
    "c46.03.125:p:1", "c46.03.125-a-1", "c46.03.125-c", "c46.03.125-c-1", "c46.03.125-c-2",
  ]);
});

test("PA SB 806: a subsection's exceptions travel with it, not with its neighbors", () => {
  const { complete } = stored("PA_SB806");
  expect(complete(["s4-a", "s4-a-1"])).toEqual(["s4-a", "s4-a-1", "s4-b", "s4-b-1", "s4-b-2", "s4-b-3"]);
  expect(complete(["s4-c"])).toEqual(["s4-c"]);
  expect(complete(["s5-c-1"])).toEqual(["s5-c", "s5-c-1"]);
});

test("PA SB 1344: the bracketed repealed article is never offered or cited", () => {
  const { lines, complete } = stored("PA_SB1344");
  const deleted = deletedIds(lines);
  expect(deleted.has("c2911_D-a")).toBe(true);
  expect(deleted.has("c2942_D-c")).toBe(true);
  expect(complete(["c2911_D-a"])).toEqual([]);
  expect(complete(["c3003.26-b", "c3003.26-b-1"])).toEqual(["c3003.26-b", "c3003.26-b-1"]);
  const offered = writerSource(lines, 1e6, deleted).ids;
  expect(offered.filter((id) => id.endsWith("_D") || id.includes("_D-") || id.includes("_D:"))).toEqual([]);
  expect(offered).toContain("c3003.26-d");
  // The repeal itself stands: "Article XXIX-D ... is repealed:" lists only deleted text.
  expect(complete(["s1", "s1:p:1"])).toEqual(["s1", "s1:p:1"]);
  // AK prints "[DELETED TEXT BRACKETED]" in page headers; nothing operative is deleted there.
  expect(deletedIds(stored("AK_SB250").lines).size).toBe(0);
});

test("only lines wholly inside a matched bracket are deleted", () => {
  const lines = parseBill(`Section 1. Duties.
(a) The agency [shall] MAY publish a report.
(b) [The agency shall audit vendors.]
(c) The agency shall consult [the public.`);
  expect([...deletedIds(lines)]).toEqual(["s1-b"]);
});

test("outline v5: Alaska bill sections anchor new subsections; restated numerals are not markers", () => {
  const text = readFileSync(new URL("../data/samples/evidence/AK_SB250.txt", import.meta.url), "utf8");
  const v5 = citableIds(parseBill(text));
  expect(v5).toContain("s1-r"); // AS 42.05.381(r), the cost-allocation rule
  expect(v5).not.toContain("c42.05.435:p:1"); // "* Sec. 3. AS 46.03 is amended ..." is a heading, not a duty
  expect(citableIds(parseBill(text, 4))).not.toContain("s1-r"); // saved v4 links keep their meaning

  const ri = `Section 1. Disclosure.
(b) An employer shall disclose the decision within thirty
(30) days of the decision.
(c) A developer shall report an incident involving one
(1) or more models.`;
  const lines = parseBill(ri);
  expect(lines.map((l) => l.id)).toEqual(["s1", "s1-b", "s1-c"]);
  expect(lines[1].text).toBe("An employer shall disclose the decision within thirty (30) days of the decision.");
  expect(parseBill(ri, 4).map((l) => l.id)).toContain("s1-b-30");
});
