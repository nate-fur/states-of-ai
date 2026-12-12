# Data pipeline

Convex cron jobs pull data from outside APIs, process it, and save it to Convex so the app can show it. Everything runs in TypeScript inside Convex. The API calls and classifier calls happen in Convex actions. No outside scheduler is needed.

Sources:

- LegiScan for bills
- Compute Atlas for data center facilities

The first run pulls everything to fill the database. Later runs only process what changed since the last run.

```mermaid
flowchart LR
  L[LegiScan bills job] --> B[(bills)]
  B --> T[(tiers)]
  C[Compute Atlas job] --> F[(facilities)]
  T --> S[state scores]
  F --> S
```

## LegiScan bills

For each state:

1. Search for all bills that have anything to do with AI. The phrases below go into one search joined with OR, so a state costs one call instead of seven. Each phrase is quoted so LegiScan matches the exact phrase. Unquoted, "data center" turns into data AND center and matched 1,533 California bills instead of 61.
   - "artificial intelligence"
   - "automated decision"
   - "algorithmic"
   - "deepfake"
   - "synthetic media"
   - "chatbot"
   - "data center"

   Later runs use LegiScan's raw search. It returns IDs and change hashes, usually in a single call. Follow additional pages and check the unique result count against the source total. The first fill uses the full search instead, which is paged 50 at a time but carries each bill's last action date, so bills older than the start date (2021) are dropped before spending anything on them.
2. Compare each result's change hash to the one saved in Convex. Skip bills whose hash has not changed. Keep new bills and bills whose hash is different. Bills dropped on an earlier run (not about AI, vetoed or failed, no text yet) are remembered with their hash too, so they are skipped for free until something about them changes. The remaining bills are worked through in small scheduled batches, since one Convex action cannot run longer than ten minutes.
3. For each remaining bill, get the full details. Batch these requests.
   Bills that are only introduced (LegiScan status 1, our `proposed`) are dropped here as well. Nothing grades them, so they are not worth the text or the agents; the skip is keyed to the change hash, so a bill that advances is picked up then. Bills saved as proposed before this rule (September 2026) are still in the database.
4. Get the latest text of each bill. Titles are often vague, so the classifier needs the full text. LegiScan returns it as HTML or PDF depending on the state. HTML is stripped to plain text. PDF is converted to plain text once with a PDF library. The full text is stored in Convex file storage, with no size cap, so the classifier can be re-run later without another LegiScan call. Each text also has a hash. If the text hash matches the saved one, skip the classifier and only update the bill's status. If it differs, the stored text is replaced.
5. Jev (TypeSafe's System One model) scores relevance and each regulation area separately. Long bills go in parts of about 40,000 characters, and each probability is the highest across the parts. Keep bills with relevance at least 0.5. Each area independently needs 0.5 to count. An AI bill outside the nine rubrics still gets a title, gist and reader, but no area annotations or contribution to a grade.

   For bills that pass, OpenAI (`CLASSIFIER_MODEL`) writes the title, gist and area summaries, and selects groups of provisions for each area Jev picked. It then writes one takeaway at a time using only the selected passages. Jev checks each draft against those same passages. Zero to five takeaways can be published per area.

6. Publish the bill, text pointer, annotations, hashes and grade invalidations in one transaction. A writer failure leaves the previously published version intact.
7. Re-tier queued areas, including prior failures. For each of those areas, load the state's enacted bills in the area with their per-area summaries and takeaways, and ask Jev to score them against the area's five-line rubric (what tier 0 to 4 means for that area): once for the state's enacted law taken together, and once per bill on its own. The tier is the level Jev puts the most probability on; its confidence is saved with the grade, so a flat answer (a bill the rubric does not describe well) is easy to spot. The basis bills are the enacted bills that reach at least Light on their own. Pending bills do not raise a tier, so they are left out of the grading. The writer then puts the tier and its basis into a one-sentence note.

8. Save the tiers, notes, and basis bills to Convex.
9. Recompute the state scores for any state whose tiers changed. The AI regulation score (0 to 6) comes from the state's tiers across all areas. The data center posture score (-3 to +3) comes from the data center tier plus the state's facilities. Both use a plain formula, not an agent. The formulas are not decided yet.
10. Save the scores to Convex.

```mermaid
flowchart TD
  A[Search AI phrases for the state] --> H{Change hash same as saved?}
  H -- yes --> X1[Skip]
  H -- no --> D[Get full details]
  D --> TX[Get latest text]
  TX --> TH{Text hash same as saved?}
  TH -- yes --> ST[Update status only]
  TH -- no --> CL[Classifier: Jev]
  CL --> R{Really about AI?}
  R -- no --> X2[Drop]
  R -- yes --> WR[Summarize and select evidence]
  WR --> DR[Draft from each group of passages]
  DR --> EV[Check claims against passages with Jev]
  EV --> SV[Save bill, summaries, approved takeaways and hashes]
  ST --> SV
  SV --> CH{Any grade work pending?}
  CH -- no --> X3[Done]
  CH -- yes --> TR[Tier agent per changed area: Jev, then a note]
  TR --> SC[Recompute state scores]
  SC --> X4[Done]
```

### Citation accuracy

The writer and reader use the same outline for a given text hash and `billRegulationAreas.citationVersion`. Version 2 distinguishes bare letters from nested parenthesized letters (`4. a. (1) (c)` → `s4-a-1-c`), joins wrapped subsection references and labels definitions. Repeated ids get occurrence suffixes on **all** matches (`s1-a~1`, `s1-a~2`). An unsuffixed legacy id never selects an arbitrary match.

Version 3 recognizes `New Sec.` / `New Section` headings. Version 4 also handles page.line gutters, `Subd.` headings, spaced markers, bare capitals and unnumbered operative paragraphs. New writes use version 5, which adds Alaska `* Sec.` bill sections and restated numerals (`thirty (30)`). Reads still use the saved version.

Only complete provisions in the selection input are eligible. A missing or unknown id in a selected group fails the write. Before drafting, `evidenceGroups` adds governing list introductions and recognized act/section exclusions in source order. A dangling introduction or missing required passage drops the group. Migration also completes groups before verification, without rewriting claims. A line that has items and runs into them without a colon (Alaska's "The financial security must" / "(1) be ...") is a lead-in too; headings and "Headnote.--" labels are not. "Subsection (a) shall not include ..." attaches to groups citing subsection (a), with all its items. Lines wholly inside a matched `[...]` span (text the bill deletes or repeals) are shown to the selector untagged and can never be cited; a selection that copies one loses that rule with reason `deleted-text`. This is structural, not a general resolver of exceptions or cross-references.

Unstructured bills and areas without self-contained evidence can have summaries but no takeaways. The selection step cannot write a takeaway, and the draft step cannot change citations: code attaches the completed ids. Identical groups share one draft per bill. When `CLASSIFIER_MODEL=gpt-6-luna`, only selection and takeaway drafts use low reasoning; this does not switch the configured model.

Before publication, local checks reject incomplete groups, empty lines and amendment headings, and screen for topical overlap and explicit amounts, percentages and durations. Jev then checks **both the headline and explanation** against the highlighted bodies, excluding labels and surrounding text. Each question contains its own evidence; questions are batched up to 40,000 characters. A score below 0.8, an abstention or evidence too large to check intact drops the whole takeaway. Provider errors and malformed verdicts abort the write, preserving the previous revision. These checks reduce errors; they cannot establish that the supplied bill is the final legislative version.

`describeBill` and `migrateTakeaways` also return `diagnostics`, never persisted: per area, one omission per lost rule (`no-anchor`, `no-selection`, `incomplete-group`, `oversized`, `writer-abstained`, `local-filter`, `judge-veto` with its score, or `deleted-text`, or `stale-outline` in migration) and the line count, characters and top-level sections of every kept highlight. Use them in trials to explain empty areas and to catch over-broad highlights; counts alone do not.

The reader recomputes a SHA-256 hash of the title, explanation, ids and exact passage bodies using the stored text. Missing or changed evidence hides the takeaway. Reads never call a model or search for a substitute passage.

**Rollout:** deploying the publication check hides unverified legacy takeaways from readers, exports and the tier agent without deleting them. Bills and summaries remain available. Deployment does not run a migration. Plan the paid, scoped `redescribe` runs below before enabling this in production.

### Monitoring and recovery

`npm test` generates local bindings and uses in-memory Convex with mocked providers. No deployment or paid calls are needed.

The weekly `legiscan` parent stays open until all 51 children finish. Check `pipelineRuns:list` for the latest parent and failed `legiscan:XX` summaries. A watchdog fails unfinished children after two hours, including hard timeouts or memory exhaustion. A partial historical search, provider error or outstanding work prevents a successful run. Success measures completion of discovered work, not recall of every law. LegiScan's paged search can truncate at 450 hits. `verifiedAt` advances on successful scheduled state syncs, not facility updates or partial repairs.

`billQueue` holds discovered IDs before applying `LEGISCAN_MAX_BILLS_PER_STATE`. Subsequent weekly syncs include older unfinished IDs even across session changes. `gradeQueue` survives unchanged bill hashes. Every new change replaces its area's marker; a concurrent older grade cannot clear a newer marker. The grade, score and acknowledgement commit together. If provider authorization fails, repair the credential in the deployment dashboard before retrying.

Use the following **read-only** checks per state on the intended deployment. The plan reports historical outside-rubric skips, texts without a bill or skip, mismatched/missing text pointers, grades older than their bills and invalid basis references. Dates are a lower bound on stale grades, not proof of freshness. Preview seeds omit texts and skips; do not use them to infer production coverage.

```sh
npx convex run legiscan/recovery:plan '{"state":"CA"}'
npx convex run legiscan/db:pendingWork '{"state":"CA"}'
```

After reviewing the plan, stage only approved IDs and area keys. `stage` rechecks eligibility and queues work for the next sync. It does not contact providers itself. Example initial recovery for CA AB 2013, AB 1405, SB 813 and SB 1159, the PA/NJ text mismatches, and stale PA/NY grades:

```sh
npx convex run legiscan/recovery:stage '{"state":"CA","externalIds":["1834299","1980302","1980543","2119723"],"gradeKeys":[]}'
npx convex run legiscan/recovery:stage '{"state":"PA","externalIds":["2038380"],"gradeKeys":["transparency","deepfakes"]}'
npx convex run legiscan/recovery:stage '{"state":"NJ","externalIds":["2092601","2109445"],"gradeKeys":[]}'
npx convex run legiscan/recovery:stage '{"state":"NY","externalIds":[],"gradeKeys":["chatbots"]}'
```

To process a state's queue immediately, inspect `pendingWork` first: **all queued grades** and up to the specified number of bills can incur provider charges. This manual action bypasses the cron gate. Do not overlap with another sync for that state. Recheck the plan, queue and state run after completion; a scheduled batch is not a completed run. Use `--prod` only after verifying the target and approving production changes.

```sh
npx convex run legiscan/sync:syncState '{"state":"CA","queuedOnly":true,"maxTotal":4}'
```

### Re-running the agents without LegiScan, from the stored texts

- `reclassify` re-runs the classifier (Jev) on every saved bill, or one state's, or a list of ids. Bills that no longer pass are dropped. Bills whose areas changed are handed to the writer again, since summaries and takeaways are per area; bills whose areas stayed the same keep their text and only get fresh probabilities. Touched areas are re-tiered. Use it after changing an area's description or rubric, or the thresholds. Cost: one Jev call per text part, OpenAI calls only where tags moved.
- `redescribe` re-runs the writer on saved bills without changing their tags, then re-tiers their areas. Cost: one OpenAI selection call per bill plus one per distinct eligible group, Jev evidence checks and re-tiering. Sync and rerun default to one bill per scheduled action to allow for the additional calls.
- `redescribe` with `unverifiedOnly: true` is a **Jev-only historical cleanup**. It requires a state or specific bill IDs. It skips completed bills, checks existing claims against matching text, and replaces the stored takeaway lists with only the approved claims, even if none pass. Reviewed id corrections for NJ A 4015, NJ S 3379 and the KS SB 51 **introduced** draft are migration hints only, restricted to exact revisions and still subject to verification.

  There are no replacements, OpenAI calls, grade refreshes or new grade queue entries in this mode. Existing summaries, tags, grades and captions stay as they were; the next normal re-tier uses the verified inputs. Check `pipelineRuns:list` for `migrateTakeaways:XX`: kept/checked claims, bills left with none (including the enacted subset), missing texts, errors and call counts. Counts cover successfully migrated bills in that run only. Run separately from state syncs. For any later, separately approved rewrites, target specific `externalIds` with the ordinary `redescribe` command. That command incurs writer and re-tiering costs.
- `retier` re-runs the tier agent (Jev, plus one note per area from the writer) for every graded area and rescores. Use it after changing a rubric.

```
npx convex run legiscan/rerun:reclassify '{}'
npx convex run legiscan/rerun:redescribe '{"state":"CA"}'
npx convex run legiscan/rerun:redescribe '{"state":"KS","externalIds":["1931363"],"unverifiedOnly":true}'
npx convex run legiscan/rerun:retier '{}'
```

Before trusting a change to the questions, `node scripts/check-jev-tags.mts` and `node scripts/check-jev-tiers.mts` run the Jev side locally over every saved bill and print how the tags and tiers would move, writing nothing back (run them with `npx tsx` if Node refuses the extensionless imports).

Every outside call reserves budget first (`apiUsage`), under `LEGISCAN_MONTHLY_CAP`, `TYPESAFE_MONTHLY_CAP`, and `OPENAI_MONTHLY_CAP`. Jev is about a thousand times cheaper than the generative model and answers in under a second, so the classifier and tier agent can be re-run freely; the writer is the cost to watch.

How the hashes work: LegiScan gives every bill a change hash that updates when anything about the bill changes, and every bill text a text hash. Saving both lets a run tell what is new without a date filter. Search calls are cheap. Details, text, and classifier calls are not, so the hashes are what keep later runs small.

## Compute Atlas facilities

Compute Atlas is one public API call that returns every US data center. There is no per-state loop and no hashes. Each run replaces the whole facilities table.

1. Fetch the full facility list. About 1,600 records come back in one call. Also fetch the stats endpoint to record which edition of the dataset this is.
2. Keep only records where the facility type is data center. Drop cancelled facilities.
3. Map each record to a Facility: name, operator, state, status, and capacity in MW. Compute Atlas has five statuses and our model has three, so permitted becomes proposed. Operational, under construction, and proposed stay as they are.
4. Replace the facilities table in Convex with the new list. Match on the Compute Atlas ID so a facility keeps its record across runs.
5. Recompute the data center posture score for every state whose facilities changed. This is the same formula as step 9 of the bills job. It uses the state's data center tier plus its facilities. The formula is not decided yet.
6. Save the scores to Convex.
