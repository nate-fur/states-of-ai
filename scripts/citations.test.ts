import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import { reviewedCitations } from "../convex/legiscan/citationReviews";
import schema from "../convex/schema";
import { citableIds, cite, parseBill, writerSource } from "../src/lib/bill/parse";

// Abridged NJ chaptered texts. Keep the original marker styles and wraps.
const privacy = `3. As used in this act:
"Covered online service provider" means:
a. a legal entity:
(1) that operates an online service;
(2) that conducts business in this State;
(3) whose services are reasonably likely to be accessed by a child.
A "covered online service provider" does not include an entity that solely provides a direct messaging service.
"Online service" means a service with user interaction as a central feature.
"Online service" does not include:
a. a telecommunications service.
4. a. A provider shall configure the highest level of privacy:
(1) for a provider that uses an algorithmic recommendation system:
(a) not displaying content;
(b) not displaying media;
(c) prohibiting direct messaging;
(2) prohibiting display of location.
b. Providers shall not prompt changes.
c. Providers shall offer individual settings.
6. A provider shall not:
a. send notifications by default;
b. send notifications at night.
7. a. A provider shall not:
(1) process personal data;
(2) use personal data for recommendations.
10. a. Users may:
(1) communicate preferences;
(2) review and change personal data.
b. Recommendations shall follow preferences.
12. a. Take steps against compulsive use.
14. c. Injured children may sue:
(1) $5,000 per violation or treble damages.
d. Violations constitute injury.`;

const reporting = `1. a. Definitions.
b. No later than six months, and semi-annually thereafter:
(1) basic information:
(a) name;
(b) owner;
(c) address;
(d) month and year;
(2) information related to energy and water usage:
(a) total energy;
(b) utility;
(c) on-site power;
(d) IT;
(e) daily water input;
(f) source of water.
c. (1) Incentive recipients must report:
(a) performance calculations;
(b) sustainability indicators:
(i) air temperature;
(ii) waste heat temperature;
(iii) electricity;
(iv) waste heat reuse.
(2) Other centers may report voluntarily.
d. (1) Within 30 days of receiving a report pursuant to subsection
b. of this section, the board shall publish it, except information under subsection
c. of this section.
(2) Nothing abridges disclosure duties.
e. A center reporting under subsection
b. of this section shall notify the board at least 60 days before a change.
f. The requirement shall apply for three years.`;

test("bare letters and parenthesized letters retain separate parent paths", () => {
  const lines = parseBill(privacy);
  const byId = new Map(lines.map((l) => [l.id, l]));
  expect(byId.size).toBe(lines.length);
  expect(byId.get("s4-a-1-c")?.text).toContain("prohibiting direct messaging");
  expect(byId.get("s4-a-2")?.text).toContain("location");
  expect(byId.get("s4-c")?.text).toContain("individual settings");
  expect(cite("s4-a-1-c")).toBe("Sec. 4 (a)(1)(c)");
  expect(citableIds(parseBill(privacy, 1))).not.toContain("s4-c");
});

test("wrapped references stay attached to the duty and do not reset nesting", () => {
  const lines = parseBill(reporting);
  const byId = new Map(lines.map((l) => [l.id, l.text]));
  expect(byId.size).toBe(lines.length);
  expect(byId.get("s1-d-1")).toContain("the board shall publish");
  expect(byId.get("s1-e")).toContain("at least 60 days");
  expect(byId.get("s1-f")).toContain("three years");
  expect(byId.get("s1-b-2")).toContain("energy and water");
  expect(byId.get("s1-c-2")).toContain("voluntarily");
  expect(byId.get("s1-c-1-b-iv")).toContain("waste heat reuse");
});

test("even the first duplicate is qualified; bare legacy links cannot pick a winner", () => {
  const lines = parseBill("SECTION 1. First.\n(a) Duty.\nSECTION 1. Second.\n(a) Exception.");
  expect(citableIds(lines)).toEqual(["s1~1", "s1-a~1", "s1~2", "s1-a~2"]);
  expect(cite("s1-a~2")).toBe("Sec. 1 (a) · occurrence 2");
  const source = writerSource(lines, 1000);
  expect(source.text).toContain("[s1-a~2] (a) Exception.");
  expect(source.ids).not.toContain("s1-a");
});

test("the writer can cite only complete passages within its input budget", () => {
  const lines = parseBill("SECTION 1. See [s42].\n(a) A long provision.\n(b) More.");
  const source = writerSource(lines, 30);
  expect(source.ids).toEqual(["s1"]);
  expect(source.text).not.toContain("[s1-a]");
  expect(writerSource(parseBill("Scanned unstructured text."), 100).ids).toEqual([]);
});

const modules = import.meta.glob("../convex/**/*.ts");

test("MN page.line numbers do not hide a duty or collide across subdivisions", () => {
  const text = `1.1 A bill for an act
1.2 relating to the judiciary.
1.3 Section 1. [484.721] COURT RECORD.
1.4 Subdivision 1. Definitions. (a) For purposes of this section:
1.5 (b) "Court" means any district court.
1.6 Subd. 2. Human oversight. (a) AI alone is insufficient.
2.1 (b) An AI tool must have human oversight by a qualified court
2.2 reporter. Human oversight includes:
2.3 (1) verification of the transcript.`;
  const lines = parseBill(text);
  expect(citableIds(lines)).toContain("s1-subd2-b");
  expect(lines.find((l) => l.id === "s1-subd2-b")?.text).toContain("qualified court reporter");
  expect(cite("s1-subd2-b")).toBe("Sec. 1 Subd. 2(b)");
  expect(citableIds(parseBill(text, 2))).toEqual([]);
  expect(parseBill("1.5 percent of receipts.")[0].text).toContain("1.5 percent");
});

test("AZ nested spaced markers and bare capitals have distinct paths", () => {
  const text = `Section 1. Amendment.
START_STATUTE 15-120.08. Policies
A. Each school shall adopt:
1. Policies including at least one of the following:
( a ) A system that must include:
( i ) Human review.
( iii ) Bias mitigation measures.
B. Each school shall provide training. END_STATUTE`;
  const lines = parseBill(text);
  expect(citableIds(lines)).toContain("c15_120.08-A-1-a-iii");
  expect(lines.find((l) => l.id === "c15_120.08-B")?.text).toBe("Each school shall provide training.");
  expect(citableIds(parseBill(text, 3))).not.toContain("c15_120.08-A-1-a-iii");
});

test("PA prose duties are citable under their section, not the heading or preamble", () => {
  const text = `A bill which shall establish rules.
Section 3. Disclosure requirement.
An employer serving written notice shall disclose whether layoffs
are related to its use of artificial intelligence.
Section 5. Exemptions.
This act shall not apply to seasonal employees.`;
  const source = writerSource(parseBill(text), 2000);
  expect(source.ids).toEqual(["s3", "s3:p:1", "s5", "s5:p:1"]);
  expect(source.text).toContain("[s3:p:1] An employer serving written notice shall disclose");
  expect(cite("s3:p:1")).toBe("Sec. 3 · paragraph 1");
  expect(citableIds(parseBill(text, 2))).toEqual(["s3", "s5"]);
});

test.each([
  {
    externalId: "2092601", textHash: "6ee25f2e24745ec44809182af6467d8c", regulationArea: "chatbots", text: privacy,
    claims: [
      { title: "Chatbot features alone don't trigger coverage", sectionIds: ["s3-a-1", "s3-a-2", "s3-a-3", "s3"] },
      { title: "Services must address compulsive use", sectionIds: ["s12-a", "s6-a", "s6-b"] },
      { title: "The strongest privacy settings come first", sectionIds: ["s4-c", "s4-a-1", "s4-a"] },
      { title: "Young users get control over recommendations", sectionIds: ["s7-a-2", "s10-a-1", "s10-a-2", "s10-b"] },
      { title: "Young users and parents can sue", sectionIds: ["s14-c-1", "s14-c", "s14-d"] },
    ],
    evidence: [
      /central feature.*solely provides/, /compulsive use.*notifications/,
      /highest level of privacy.*prohibiting direct messaging/, /recommendations.*preferences/,
      /treble damages.*may sue/,
    ],
  },
  {
    externalId: "2109445", textHash: "fe097d2e4fd8fb4e9872d1109d41ee93", regulationArea: "dc", text: reporting,
    claims: [
      { title: "Reports are due twice a year", sectionIds: ["s1-d-2", "s1-b"] },
      { title: "State incentives require extra reporting", sectionIds: ["s1-c-1", "s1-b-2"] },
      { title: "Basic reports go online within 30 days", sectionIds: ["s1-d-1"] },
      { title: "Major changes require 60 days’ notice", sectionIds: ["s1-e"] },
      { title: "Reporting starts with a three-year period", sectionIds: ["s1-f"] },
    ],
    evidence: [
      /semi-annually.*on-site power.*source of water/, /Incentive recipients.*voluntarily/,
      /30 days.*shall publish/, /notify the board at least 60 days/, /apply for three years/,
    ],
  },
])("review hints for revision $textHash resolve but cannot bypass verification", async ({
  externalId, textHash, regulationArea, text, claims, evidence,
}) => {
  const t = convexTest(schema, modules);
  const ref = { state: "NJ", externalId };
  const id = await t.run(async (ctx) => {
    await ctx.db.insert("bills", {
      ...ref, textHash, number: "Test", title: "", shortTitle: "", status: "enacted", date: "2026-08-27",
      url: "", session: "", changeHash: "", gist: "", regulationAreas: [regulationArea],
    });
    return ctx.db.insert("billRegulationAreas", {
      ...ref, textHash, regulationArea, summary: "", takeaways: claims.map((c) => ({ ...c, text: c.title })),
    });
  });
  const review = async () => reviewedCitations(await t.run(async (ctx) => (await ctx.db.get(id))!));
  const row = await review();
  expect(row.citationVersion).toBe(2);
  expect(await t.query(api.billRegulationAreas.list, {})).toEqual([]);
  const detail = await t.query(api.bills.detail, ref);
  expect(detail?.regulationAreas[0].takeaways).toEqual([]);
  const lines = parseBill(text);
  row.takeaways.forEach((claim, i) => {
    const passages = claim.sectionIds.map((id) => {
      const matches = lines.filter((l) => l.id === id);
      expect(matches).toHaveLength(1);
      return matches[0].text;
    });
    expect(passages.join(" ")).toMatch(evidence[i]);
  });
  await t.run((ctx) => ctx.db.patch(id, { textHash: "later" }));
  expect((await review()).takeaways).toMatchObject(claims);
  await t.run((ctx) => ctx.db.patch(id, { textHash, takeaways: row.takeaways.slice(0, 2) }));
  expect((await review()).citationVersion).toBeUndefined();
});
