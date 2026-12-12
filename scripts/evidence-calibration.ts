import { checkEvidence } from "../convex/legiscan/evidence";
import type { BillLine } from "../src/lib/bill/parse";
import { evidenceCases } from "./evidence-cases";

// Offline fixture runner: the caller supplies its own metered context.
// Exercise the same local filters, prompt and cutoff as publication.
export async function calibrate(ctx: Parameters<typeof checkEvidence>[0]) {
  const passages = new Map<string, BillLine>();
  const cases = evidenceCases.flatMap(({ rule, evidence, supported, unsupported }, i) => {
    const sectionIds = evidence.map((text, j) => {
      const id = `s${i}-${j}`;
      passages.set(id, { id, text, kind: "sub", depth: 1, label: "" });
      return id;
    });
    return [supported, unsupported].map(([title, text], j) => ({
      rule, expected: j === 0, claim: { title, text, sectionIds },
    }));
  });
  const { accepted } = await checkEvidence(ctx, cases.map((c) => c.claim), passages);
  return cases.map(({ rule, expected, claim }) => ({ rule, expected, accepted: accepted.has(claim) }));
}
