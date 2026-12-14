# Bill takeaway handoff — December 12, 2026

> **Update, December 14, 2026 (second agent session).** Work continued on branch `claude/friendly-dijkstra-nlqkra`, which contains every PR #4 commit plus the session 2 commits. No pull request is open for it; PR #4 itself was not changed. The sections below are kept as written. Amendments are marked "Session 2". Start with [Session 2 summary](#session-2-summary-dec-14), then [Verification requested](#verification-requested-from-the-next-agent) and [Next steps from Dec 14](#next-steps-from-dec-14). Nothing was deployed, merged or written to production.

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

## Next steps, in order (original, Dec 12; status in [Session 2 summary](#session-2-summary-dec-14))

1. Reproduce the five empty results offline. **AK SB 250:** confirm the exclusion includes both thresholds, not page header “34”. **PA HR 564:** `RESOLVED` directives were merged with preamble prose; isolate the actual study and reporting obligation without implying a mandate on data centers. **PA SB 806:** one overly broad advertising group scored 0.73; separate duties and keep the subsection (b) exceptions. **PA SB 1344:** separate repeal, reporting, transfer and spending conditions; do not present the bracketed repealed incentive as current. **NJ A 4015:** child privacy bill tagged chatbots; evaluate the tag rather than inventing a chatbot rule.
2. **Partly done (Dec 12, second session):** `describeBill`/`migrateTakeaways` now return unpersisted `diagnostics` with a reason per lost rule and kept-highlight size/scope ([pipeline](pipeline.md#citation-accuracy)); tested offline only. Still to do: regression fixtures for the five bills above (blocked on this VM: no bill text, Convex or LegiScan access). Original item: add small regression fixtures, record why each area is empty (no anchor, no selection, incomplete group, abstention, local filter, judge veto), and measure highlight length and scope, not just counts. Avoid attaching unrelated clauses or treating all exceptions as a single rule.
3. If authorized, rerun the same sample and automate a **fresh** 100–150-bill holdout, with manual review of difficult cases. Proposed target: ≥95% coverage of genuinely relevant bills, all omissions explained, no material reversals in review. Report before any nationwide action.

## Session 2 summary (Dec 14)

Status of the original next steps:

1. **Done.** All five empty results were reproduced from the stored production texts and explained (table under "Session 2: offline fixes"). AK SB 250, PA SB 806 and PA SB 1344 were fixed; PA HR 564 regained takeaways through the parser and grouping changes; NJ A 4015 is correctly empty (wrong classifier tag).
2. **Done.** Per-area `diagnostics` (reason for every lost rule, highlight size and scope) are returned by `describeBill` and `migrateTakeaways`, never persisted. Judge-vetoed and filtered drafts keep their wording. Regression fixtures: `data/samples/evidence/` (AK SB 250, PA SB 806, PA SB 1344) with tests in `scripts/evidence.test.ts`.
3. **Partly done.** The same 30-bill sample was rerun three times (results in `data/trials/`). The holdout was **not** started.

Code changes (all offline-tested; 59 tests, both typechecks, ESLint and parser checks pass):

- `src/lib/bill/evidence.ts`: lead-ins without colons (subdivisions and paragraphs only, never headings or `Headnote.--`); "Subsection (a) shall not include …" attaches to groups citing (a) with all its items; `deletedIds` marks lines wholly inside matched `[...]` (repealed or deleted text) as never citable; a lead-in followed only by deleted text ("… is repealed:") stands on its own; `highlightStats`.
- `convex/legiscan/describe.ts` / `evidence.ts`: deleted lines are shown to the selector untagged; a selection that copies one loses only that rule (`deleted-text`).
- `src/lib/bill/parse.ts`: **outline v5** (now `CURRENT_OUTLINE`). Alaska `* Sec. 1.` reads as a bill section (AK SB 250 subsection (r) becomes citable as `s1-r`); restated numerals ("thirty (30) days", "one (1) or more", "five (5) years") stay in the sentence. v4 parses are unchanged. `convex/schema.ts` and `convex/legiscan/db.ts` accept `citationVersion: 5`, so **a deploy is required before any v5 write**.
- `scripts/trial-rerun.mts`: paid, read-only rerun of the 30-bill sample (production read queries only; no Convex writes; call caps 220 OpenAI / 60 Jev; five bills at a time; `TRIAL_IDS` for a subset).

Trial results (`gpt-6-luna` + Jev, same 30 bills):

| Run | Bills with takeaways | Takeaways | Notes |
|---|---|---|---|
| Original refined Luna (Dec 12, before session 2) | 26/30 | 99 | from this doc |
| Revised Luna `scope1` (Dec 12) | 25/30 | 92 | from this doc |
| `rerun-2026-12-12-21-08.json` | 27/30 | 104 | session 2 fixes |
| `rerun-2026-12-12-21-10.json` | 3/3 | 7 | AK SB 250, PA SB 806, PA SB 1344 after the repeal fix |
| `rerun-2026-12-12-21-18.json` | 28/30 | 108 | with a selector prompt sentence that was then **reverted** |

Runs are noisy: the same bill can swing from 8 to 3 or from 0 to 3 between runs, so a single run's counts are not reliable. Only NJ A 4015 is expected to be empty. Spend was not metered in dollars: about 310 OpenAI calls and 59 Jev calls across the three runs, each run similar in volume to the earlier ~$1.50 trial. Check the provider dashboards before more paid runs.

Decisions the user made in this session:

- Struck-through text in amended PA prints (e.g. PA HR 564, PA HB 2006) gets **no special handling** for now. Plain text from the PDF cannot tell struck from inserted wording.
- **No reader-side check** that hides already-published takeaways citing `[...]` text. A verification-only migration would drop them when authorized.
- "One rule per group" was already the design (`selectPrompt` at `587bb32`). A code guard that splits groups was rejected because it can separate a duty from an exception the code does not recognize.

Environment notes for a cloud session: the personal environment `states-of-ai` allows `superb-hippopotamus-315.convex.cloud` (public read queries need no key) and has network secrets for `api.openai.com` and `api.typesafe.ai`. Node needs `NODE_USE_ENV_PROXY=1`; pass placeholder keys (`proxy-injected`) so the code starts. There is no Convex deploy key in the environment.

## Verification requested from the next agent

Before building on this work, confirm each item and record anything that is wrong:

1. **Checks pass:** `npm test` (59 tests and four parser checks), `npx tsc --noEmit --incremental false`, `npx tsc -p convex/tsconfig.json`, ESLint on changed files, `git diff --check`.
2. **Grouping changes do only what is claimed.** For the 30 sample texts (fetch with the `bills:list` / `bills:detail` read queries), compare single-id `evidenceGroups` results against `587bb32`. Expected changes: AK SB 250, PA SB 806, PA SB 1344, WA HB 1170 (lead-ins without colons). A heading must never become a lead-in (an earlier draft dropped all of AZ HB 4080).
3. **Outline v5 ids:** compare `citableIds` at v4 and v5 for the same texts. Expected changes only in AK SB 250, RI S 2010, RI S 2499 and TN HB 1898, and v4 output identical to `587bb32`.
4. **Deleted text:** PA SB 1344's repealed Article XXIX-D (156 of 182 lines) is never offered or cited; AK's `[DELETED TEXT BRACKETED]` page headers delete nothing; partially bracketed lines stay citable.
5. **Takeaway accuracy, by hand:** read a sample of kept takeaways in `data/trials/` against their highlighted passages, at least AK SB 250, PA SB 806, PA SB 1344, PA HR 564, TN HB 1898 and two bills not named here. Watch for dropped conditions, "either" vs "both" thresholds, permissions read as duties, and PA HR 564 items that may be struck text.
6. **Nothing reader-facing changed:** `diagnostics` never reaches stored annotations (`regulationAreas` keys stay `key`, `summary`, `citationVersion`, `takeaways`), and the reader does not use `deletedIds`.
7. **The prompt revert is complete:** `git diff 587bb32 -- convex/legiscan/describe.ts` must show no change to `selectPrompt` or the writer prompt.
8. **No secrets or signed URLs** in commits or `data/trials/`.

## Next steps from Dec 14

1. **Verify** (section above). Fix and document anything that fails before going further.
2. **Holdout (needs user approval; paid).** Draw a fresh 100–150-bill sample not in the 30, stratified by state, category and status, and run `scripts/trial-rerun.mts` against it (it needs a sample-list option). Hand-review the difficult cases. Targets: ≥95% coverage of genuinely relevant bills, every omission explained by its diagnostic reason, no material reversals. Because single runs are noisy, consider two runs per bill and report the spread.
3. **Broad highlights.** Still open: 16 of 108 highlights span several sections (PA SB 1384 up to 42 lines). Options: leave as is (judge-verified), or raise the five-group limit for bills with many rules (more writer calls). Do not add an automatic splitter.
4. **Known gaps, lower priority:** NJ A 4015's wrong `chatbots` tag (classifier); PA SB 1344 Section 2 group fails because quoted definitions break its `(e)` list; writer phrasing "The excerpt repeals …"; PA `<--` margin markers left in text; struck text in amended PA prints (accepted for now).
5. **Before any rollout (each needs approval):** deploy (schema accepts v5); add a dollar stop and confirm headroom under the 8,000-call monthly OpenAI cap; then a scoped `redescribe`, or a verification-only migration to drop published claims that cite repealed text. Report results before any nationwide action.

## Reproduction

On the original VM only, `/tmp/compare-2d49/` holds `inputs.json` (text, hashes and tags), `balanced-*.json`, `scope1-*.json`, cached `call-*.json`, `meter.json` and `meter-router.json`. `node /tmp/estimate-models.mjs balanced scope1` reads those offline. `/tmp/compare-takeaways.mjs` makes **paid** requests, depends on temporary compiled bundles and skips completed variant names. Do not reuse it blindly or reset its ledgers. For a fresh VM, reconstruct inputs via the read-only `bills:list`, `bills:detail` and `regulationAreas:list` queries, recording text hashes; changed versions are not like-for-like. Run `describeBill` with a metered provider harness, not a publishing mutation. Never commit keys, signed URLs or raw provider logs.

LegiScan external IDs in original order:

```
1931363 2109445 1903879 1970030 2060937 2092601 1949687 2035307 2072055 2117138
2131588 2153541 2051282 2148684 2069496 2110864 2090126 2118926 2157542 2157228
2155198 2154558 2109776 2112166 2152957 2152950 2150392 2149138 2155692 2154566
```
