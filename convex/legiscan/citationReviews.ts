import type { Doc } from "../_generated/dataModel";

// Reviewed against the chaptered texts, not inferred from duplicate ids.
// Apply on read so a rollout needs neither a rewrite nor new model calls.
// Each row is all-or-nothing: never mix outline versions within an area.
type Review = {
  externalId: string;
  textHash: string;
  area: string;
  changes: { title: string; from: string[]; to: string[] }[];
};

const reviews: Review[] = [
  {
    externalId: "2092601", // NJ A 4015, P.L. 2026 c.73
    textHash: "6ee25f2e24745ec44809182af6467d8c",
    area: "chatbots",
    changes: [
      {
        title: "Chatbot features alone don't trigger coverage",
        from: ["s3-a-1", "s3-a-2", "s3-a-3", "s3"],
        to: ["s3:def:online_service~1", "s3:def:covered_online_service_provider~2", "s3-a-1", "s3-a-2", "s3-a-3"],
      },
      {
        title: "The strongest privacy settings come first",
        from: ["s4-c", "s4-a-1", "s4-a"],
        to: ["s4-a", "s4-a-1", "s4-a-1-c"],
      },
    ],
  },
  {
    externalId: "2109445", // NJ S 3379, P.L. 2026 c.75
    textHash: "fe097d2e4fd8fb4e9872d1109d41ee93",
    area: "dc",
    changes: [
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
    ],
  },
];

type Annotation = Doc<"billRegulationAreas">;

export function reviewedCitations(row: Annotation): Annotation {
  if (row.state !== "NJ" || row.citationVersion || row.reviewedAt) return row;
  const review = reviews.find((r) => r.externalId === row.externalId && r.textHash === row.textHash && r.area === row.regulationArea);
  if (!review) return row;
  const takeaways = [...row.takeaways];
  for (const { title, from, to } of review.changes) {
    const index = takeaways.findIndex((t) => t.title === title && JSON.stringify(t.sectionIds) === JSON.stringify(from));
    if (index < 0) return row;
    takeaways[index] = { ...takeaways[index]!, sectionIds: to };
  }
  return { ...row, takeaways, citationVersion: 2 };
}
