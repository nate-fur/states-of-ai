# Bill takeaway handoff — December 12, 2026

Continue on `cursor/takeaway-evidence-2d49`, [PR #4](https://github.com/nate-fur/states-of-ai/pull/4), base `main`. **Research checkpoint, not ready for nationwide rollout.** The user asked to stop here to limit coding-agent costs. Don't start another paid run, change caps, deploy, merge or migrate production without a new go-ahead. No trial results were written to production. An earlier five-bill preview used Sol and reviewed mappings; it is not evidence of the current results.

## Goal and work saved

Every clickable title and explanation should be supported by the exact visible highlight, not a nearby heading. Fix generation upstream; no recovery writer, guessed links, or forced takeaways. The original example is KS SB 51 (`1931363`), introduced text §3(b)(1)–(3): 15/30/60 years at $250M/$500M/$1B. Choosing the correct legislative **draft** is a separate issue the user deferred.

- The existing branch selects passages, writes from each isolated group, checks quantities and semantic support with Jev, and pins the words and ids with a hash. The reader hides unsupported or stale links. Verification-only migration is **not** regeneration: it discards failed claims and does not refresh grades. See [pipeline](pipeline.md#citation-accuracy).
- `11aec57`: outline v4 in `src/lib/bill/parse.ts` restores MN numbered PDF subdivisions, AZ nested markers and PA unnumbered duties. Old outlines stay readable. Schema, ingestion and reader tests updated.
- `df2a193`: `evidenceGroups` in `src/lib/bill/evidence.ts` completes list lead-ins and recognized exclusions in reading order before `convex/legiscan/describe.ts` drafts or migrates. Missing required text drops the group. `convex/legiscan/evidence.ts` checks scope, polarity and paraphrases; cutoff remains 0.80. Luna low reasoning is conditional on the configured model. No production switch or OpenRouter integration.
- Offline checks passed: `npm test` (53 tests + four parser checks), `npx tsc --noEmit --incremental false`, `npx tsc -p convex/tsconfig.json`, changed-file ESLint and `git diff --check`. The last two structural fixes (combined markers following a sibling and AK page headers/threshold lists) were tested offline **after** the paid run. Do not attribute improved coverage to them yet.

## Evidence, costs and limits

The same nonrandom 30 bills span 15 states, nine categories and 46 bill/category pairs. Counts below are distinct accepted takeaways, **not** human accuracy scores. The original refined Luna run covered 26/30 bills with 99 claims. Revised Luna `scope1` covered **25/30 with 92**: 115 writing attempts, 3 empty, 1 filtered before the judge, 111 judged, 19 rejected. MN SF 5303, AZ HB 4040 and PA HB 2669 regained takeaways; review AZ's long group and MN's conditional exception wording. KS's duration claim cited exactly `s3-b` and its three children.

Jev classified all 16 labeled examples correctly in one live batch (`scripts/evidence-cases.ts`, `scripts/evidence-calibration.ts`). This checks the judge, not end-to-end accuracy. DeepSeek Flash and GLM Legal both turned PA SB 1349's “may not strip” into a requirement when the parent was missing. Check that and CA SB 243's **known minors** limitation on every iteration. Do not lower the threshold just to raise coverage.

Trial budget: $5 total; last metered estimate $1.50 plus $0.15 unresolved request holds. These are provider costs only, **not coding-agent charges**. Full regeneration target under $20; Luna roughly $3 for takeaways on 1,465 bills before captions/retries, versus ~$51 for Sol. Not a guarantee. The 8,000 monthly OpenAI call cap could stop regeneration; estimate actual headroom and add a dollar stop before requesting rollout. Do not raise it now.

## Session 2 (Dec 12): offline fixes from the stored texts

Texts were read from production with the public `bills:detail` query (no key; personal cloud environment `states-of-ai` allows `superb-hippopotamus-315.convex.cloud`). No paid calls, writes or deploys. Three texts are fixtures in `data/samples/evidence/`.

| Bill | Cause found | Status |
|---|---|---|
| AK SB 250 | Exclusion thresholds are clean (no "34"). Lead-ins without colons ("must", "to obtain", "will take to") left items such as the waste-heat duty as orphaned fragments. Also: new subsection (r) of AS 42.05.381, the central cost-allocation rule, parses as uncitable `x-r` (no section anchor for "AS 42.05.381 is amended by adding a new subsection"). | Lead-ins fixed in `evidenceGroups`. `s1-r` citable in outline v5. |
| PA SB 806 | "Subsection (a) shall not include content that is:" was not a recognized exclusion, so the selector had to pick one broad group. | Fixed: attaches to groups citing (a). Text also carries `<--` margin markers. |
| PA SB 1344 | The whole repealed Article XXIX-D (`[` … `]`, 156 of 182 lines) was offered as current law. | Fixed: bracketed lines are never offered or cited; only Sections 2–3 (transfer, reporting, spending condition) remain. |
| PA HR 564 | The study and report directives are `RESOLVED` clauses inside one uncitable preamble paragraph (`p1`) or appended to list items (`x-2~1`, `x-12`). This print also interleaves struck lowercase text with inserted CAPS text; plain text cannot tell them apart, so items can cite deleted wording. | Not fixed. User decision (Dec 12): accept struck-through text for now; no special handling. `RESOLVED` splitting not done. |
| NJ A 4015 | Kids Code / age-appropriate design bill with no chatbot provisions; its stored summary says so. An empty `chatbots` area is the correct abstention. | Not a takeaway bug: the classifier tag is wrong. |

Regression check on all 30 sample texts (single-id groups, old vs new `evidenceGroups`): changes only in AK, PA SB 806, PA SB 1344, RI S 2499, TN HB 1898 and WA HB 1170. The RI/TN/WA changes join a truncated lead-in to its items. RI "thirty (30) days" and TN "one (1) or more" were parser splits (a parenthesized number read as a marker), fixed in outline v5 along with RI S 2010 "five (5) years". v5 changes no other citable id in the 30-bill sample. **Schema:** v5 adds `v.literal(5)` to `citationVersion`, so it needs a deploy before any v5 write. A first draft that treated headings as lead-ins dropped all of AZ HB 4080; it is excluded and recorded here as a trap.

Not yet checked: published takeaways elsewhere that cite bracketed (deleted) text. The reader does not apply `deletedIds`. The user declined a reader-side check (Dec 12); a verification-only migration would drop them when authorized.

## Session 2 trial rerun (Dec 12)

Same 30 bills, current stored texts, `gpt-6-luna` + Jev, run from the cloud session with `scripts/trial-rerun.mts` (keys injected by the environment proxy; no Convex writes). Results: `data/trials/rerun-2026-12-12-21-08.json` (full) and `-21-10.json` (AK SB 250, PA SB 806, PA SB 1344 after the repeal-lead-in fix).

- Full run: **27/30 bills, 104 takeaways** (was 25/30, 92), 147 OpenAI + 28 Jev calls, 194k input / 45k output tokens, 0 errors. Lost rules: 19 judge vetoes, 10 incomplete groups, 2 no-selection, 1 local filter, 1 writer abstention. Highlights: median 4 lines / 653 chars, max 23 lines / 3,505 chars; 11 of 104 span more than one section.
- Recovered: AK SB 250, PA HR 564. Subset rerun then recovered PA SB 806 (3), AK SB 250 (3) and PA SB 1344 (1: the repeal itself). Only NJ A 4015 is empty, correctly. **Runs are not deterministic:** PA SB 806 went 0 → 3 between runs on the same code path, so treat single-run counts as noisy.
- Judge spot-check: it vetoed AK's "excludes centers below **either** threshold" (the text requires both) at 0.41. Good.
- Open quality issues: the selector still builds multi-rule groups (AK's first kept takeaway spans 13 lines across AS 42.05.381(r) and four subsections of 42.05.435; PA SB 806's transparency group includes the whole "clear and conspicuous" definition). PA SB 1344's group for Section 2 (18 lines) failed because quoted definitions parsed as paragraphs break the `(e)` list. Writer phrasing "The excerpt repeals…" is awkward.

**Prompt experiment (reverted).** Adding "Never merge separate duties to fit more rules under the limit; with more than five, keep the five most important" to the selector prompt gave 28/30 bills and 108 takeaways (`rerun-2026-12-12-21-18.json`), but highlights got broader, not narrower: max 42 lines (was 23), 16 multi-section (was 11), 21 over eight lines (was 16). The widest were the model's own selections (PA SB 1384: 28 and 42 lines across 3–6 sections), not automatic completion. Per-bill counts swung both ways (PA SB 1349 8→3, MN SF 5303 4→7, DE HB 404 2→0), so run-to-run noise exceeds the effect. The "one rule per group" design predates this work (see `selectPrompt` at `587bb32`); a code guard that splits groups was rejected because it could separate a duty from an unrecognized exception.

## Next steps, in order

1. Reproduce the five empty results offline. **AK SB 250:** confirm the exclusion includes both thresholds, not page header “34”. **PA HR 564:** `RESOLVED` directives were merged with preamble prose; isolate the actual study and reporting obligation without implying a mandate on data centers. **PA SB 806:** one overly broad advertising group scored 0.73; separate duties and keep the subsection (b) exceptions. **PA SB 1344:** separate repeal, reporting, transfer and spending conditions; do not present the bracketed repealed incentive as current. **NJ A 4015:** child privacy bill tagged chatbots; evaluate the tag rather than inventing a chatbot rule.
2. **Partly done (Dec 12, second session):** `describeBill`/`migrateTakeaways` now return unpersisted `diagnostics` with a reason per lost rule and kept-highlight size/scope ([pipeline](pipeline.md#citation-accuracy)); tested offline only. Still to do: regression fixtures for the five bills above (blocked on this VM: no bill text, Convex or LegiScan access). Original item: add small regression fixtures, record why each area is empty (no anchor, no selection, incomplete group, abstention, local filter, judge veto), and measure highlight length and scope, not just counts. Avoid attaching unrelated clauses or treating all exceptions as a single rule.
3. If authorized, rerun the same sample and automate a **fresh** 100–150-bill holdout, with manual review of difficult cases. Proposed target: ≥95% coverage of genuinely relevant bills, all omissions explained, no material reversals in review. Report before any nationwide action.

## Reproduction

On the original VM only, `/tmp/compare-2d49/` holds `inputs.json` (text, hashes and tags), `balanced-*.json`, `scope1-*.json`, cached `call-*.json`, `meter.json` and `meter-router.json`. `node /tmp/estimate-models.mjs balanced scope1` reads those offline. `/tmp/compare-takeaways.mjs` makes **paid** requests, depends on temporary compiled bundles and skips completed variant names. Do not reuse it blindly or reset its ledgers. For a fresh VM, reconstruct inputs via the read-only `bills:list`, `bills:detail` and `regulationAreas:list` queries, recording text hashes; changed versions are not like-for-like. Run `describeBill` with a metered provider harness, not a publishing mutation. Never commit keys, signed URLs or raw provider logs.

LegiScan external IDs in original order:

```
1931363 2109445 1903879 1970030 2060937 2092601 1949687 2035307 2072055 2117138
2131588 2153541 2051282 2148684 2069496 2110864 2090126 2118926 2157542 2157228
2155198 2154558 2109776 2112166 2152957 2152950 2150392 2149138 2155692 2154566
```
