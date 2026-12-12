import type { Doc } from "../_generated/dataModel";

// Reviewed against the exact text on display, not inferred from duplicate ids.
// Migration hints only. These must still pass the independent judge.
// Each row is all-or-nothing: never mix outline versions within an area.
type Review = {
  state: string;
  version: 2 | 3;
  externalId: string;
  textHash: string;
  area: string;
  claims: { title: string; from: string[]; to?: string[] }[];
};

const reviews: Review[] = [
  {
    // KS SB 51 as introduced. This maps the existing takeaways to that
    // draft, not to the enrolled substitute or to a different bill.
    state: "KS", version: 3,
    externalId: "1931363",
    textHash: "389aa47cae0eaacbab6d6a8a1e712b88",
    area: "dc",
    claims: [
      {
        title: "Must meet big investment and jobs test",
        from: ["s4-z-xxxx"], to: ["s2-a", "s2-b-2", "s2-b-4"],
      },
      { title: "Construction, equipment and labor exempt", from: ["s4-z-xxxx"] },
      {
        title: "Exemption length scales with investment",
        from: ["s4"], to: ["s3-b", "s3-b-1", "s3-b-2", "s3-b-3"],
      },
      {
        title: "Secretary certification and agreement required",
        from: ["s4-z-xxxx"], to: ["s2-b-1", "s2-b-4", "s2-g", "s3-c"],
      },
      {
        title: "Audits, reporting and recapture powers",
        from: ["s4-z-xxxx"], to: ["s2-c", "s2-d-1", "s2-d-2", "s2-d-2-A", "s2-f", "s3-d"],
      },
    ],
  },
  {
    state: "NJ", version: 2,
    externalId: "2092601", // NJ A 4015, P.L. 2026 c.73
    textHash: "6ee25f2e24745ec44809182af6467d8c",
    area: "chatbots",
    claims: [
      {
        title: "Chatbot features alone don't trigger coverage",
        from: ["s3-a-1", "s3-a-2", "s3-a-3", "s3"],
        to: ["s3:def:online_service~1", "s3:def:covered_online_service_provider~2", "s3-a-1", "s3-a-2", "s3-a-3"],
      },
      { title: "Services must address compulsive use", from: ["s12-a", "s6-a", "s6-b"] },
      {
        title: "The strongest privacy settings come first",
        from: ["s4-c", "s4-a-1", "s4-a"],
        to: ["s4-a", "s4-a-1", "s4-a-1-c"],
      },
      { title: "Young users get control over recommendations", from: ["s7-a-2", "s10-a-1", "s10-a-2", "s10-b"] },
      { title: "Young users and parents can sue", from: ["s14-c-1", "s14-c", "s14-d"] },
    ],
  },
  {
    state: "NJ", version: 2,
    externalId: "2109445", // NJ S 3379, P.L. 2026 c.75
    textHash: "fe097d2e4fd8fb4e9872d1109d41ee93",
    area: "dc",
    claims: [
      {
        title: "Reports are due twice a year",
        from: ["s1-d-2", "s1-b"],
        to: ["s1-b", "s1-b-2", "s1-b-2-a", "s1-b-2-c", "s1-b-2-e", "s1-b-2-f"],
      },
      {
        title: "State incentives require extra reporting",
        from: ["s1-c-1", "s1-b-2"],
        to: ["s1-c-1", "s1-c-1-a", "s1-c-1-b-i", "s1-c-1-b-ii", "s1-c-1-b-iii", "s1-c-1-b-iv", "s1-c-2"],
      },
      { title: "Basic reports go online within 30 days", from: ["s1-d-1"] },
      { title: "Major changes require 60 days’ notice", from: ["s1-e"] },
      { title: "Reporting starts with a three-year period", from: ["s1-f"] },
    ],
  },
];

type Annotation = Doc<"billRegulationAreas">;

/** A stored annotation is not necessarily published. Keep legacy rows
 * available to the migration, not to public readers or the tier agent. */
export function publishedTakeaways(row: Annotation) {
  if (!row.evidenceVersion || !row.citationVersion) return [];
  return row.takeaways.filter((t) => t.evidenceHash && t.sectionIds.length > 0);
}

export function reviewedCitations(row: Annotation): Annotation {
  if (row.citationVersion || row.reviewedAt) return row;
  const review = reviews.find((r) => r.state === row.state && r.externalId === row.externalId && r.textHash === row.textHash && r.area === row.regulationArea);
  if (!review || review.claims.length !== row.takeaways.length) return row;
  const takeaways: Annotation["takeaways"] = [];
  for (const [i, { title, from, to }] of review.claims.entries()) {
    const claim = row.takeaways[i]!;
    if (claim.title !== title || JSON.stringify(claim.sectionIds) !== JSON.stringify(from)) return row;
    takeaways.push(to ? { ...claim, sectionIds: to } : claim);
  }
  return { ...row, takeaways, citationVersion: review.version };
}
