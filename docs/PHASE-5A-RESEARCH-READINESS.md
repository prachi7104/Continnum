# Phase 5A: research readiness and provider reliability

22 December 2026 · baseline `014771e` · no Gemini or Tavily request was sent in this phase

**Result.** The offline corrections are in place and tested. Live research acceptance is still open: no live run has passed. The next step is the [proposed live evaluation](#6-proposed-live-evaluation), which needs the owner's approval.

Hosted CI [run 51109470730](https://github.com/prachi7104/Continnum/actions/runs/51109470730) for `014771e` passed on Node 22 and Node 24. The Phase 5A commit has not been pushed, so it has only run on Windows with Node 24.

## 1. Root causes of the eight failures

Source: `result.json`, `attempts.jsonl` and the attempt rows in the ignored `tmp/phase2-live-smoke*` directories. The reported split of three timeouts, two 503 responses and three withheld answers is **confirmed**.

| Run | Recorded outcome | Cause | Not known |
|---|---|---|---|
| 01 | HTTP 200 three times, one statement withheld | Selection kept navigation text and unrelated lines. No kept passage stated the latest release | The draft and full search results were not recorded, so the model's part is unknown |
| 02, 03, 04 | `first_byte` at 8.0 s, no HTTP status | The 8 s limit expired during the first request | Whether Gemini was slow or the connection stalled |
| 05 | HTTP 200 three times, one statement withheld | Four of five results held little but checksums. The draft cited one of them | |
| 06 | HTTP 503 after 1.5 s, Flash Lite | Provider unavailable | The provider's error status name |
| 07 | HTTP 503 after 19.4 s, Gemini 3.6 Flash | Provider unavailable | Same |
| 08 | HTTP 200 three times, one statement withheld | The page listed v24.22.3 files, but "latest" appeared only in its title and address | |

By area:

| Area | Finding |
|---|---|
| Provider availability | Direct cause of runs 06 and 07 |
| Timeout policy | Direct cause of runs 02 to 04. The limit was shorter than latency already measured in qualification |
| Query selection | Queries were malformed, for example `latest download pagenodejs.org`. Entities were phrases such as `Node.js download release index v24`, so site-name matching never worked. No failure is proven to come from this alone |
| Result relevance | Results were mostly on `nodejs.org`, but the returned snippets were file listings. Being official did not make them useful |
| Passage extraction | Contributed to runs 01 and 05. It also joined unrelated page parts at Tavily's `[...]` marker |
| Model synthesis | Runs 05 and 08 cited passages that did not state the claim. Run 08's answer was plausible but not shown by its evidence |
| Citation validation | Correctly withheld 05 and 08. Separate review found real gaps in both directions (section 3) |
| Acceptance design | Contributed to every run. The runner disabled retry and fallback, allowed one search, and asked a question whose official pages rarely give the answer in one passage |

The last row matters most for reading the history: **the eight runs never exercised the product's recovery behaviour.**

## 2. Provider timeouts and fallback

### Measurements

| Model | Recorded results |
|---|---|
| Flash Lite, 8 completed requests | 1.0, 1.4, 5.1, 6.0, 6.1, 7.2, 7.6 and 11.1 s |
| Flash Lite, stopped by the limit | 3 requests, over 8.0 s each |
| Gemini 3.6 Flash | First text at 16.2 and 20.1 s. One 503 at 19.4 s |
| Tavily | 2.4, 2.6 and 2.9 s |

This is a small sample from 18 and 19 November. It mixes first-text and whole-request times. Four of the 11 Flash Lite requests that did not return an error took longer than 8 s.

**First event versus first text.** In the six successful research requests, response headers arrived 25 to 80 ms before the request finished. In qualification, first text came 5 to 20 ms before the end. The wait is before the response starts, so a separate "first event" limit would not have saved any run. The timer still stops at the first text or tool call.

### Changes

| Topic | Before | Now | Reason |
|---|---|---|---|
| First-output limit | 8 s | 12 s | Above every completed Flash Lite time |
| Turn deadline | 30 s | 30 s | Unchanged. A 12 s timeout leaves 18 s |
| HTTP 5xx | Next model at once | One retry on the same model after 1 s, then next model | Google [recommends](https://aistudio.google.com/docs/troubleshooting#retry-strategy) a delayed retry for 503 |
| HTTP 429 and 404 | Next model at once | Unchanged | A quota or a missing model is unlikely to recover within a turn |
| Later steps in a turn | Started with the failed model again | Skip models already given up on | One timeout could be paid twice |
| Second search round | Allowed with more than 8 s left | Needs more than 15 s | A request, a search and an answer take about 6 + 3 + 6 s |
| First search | Refused when 8 s or less remained | Never refused for time alone | Otherwise a short deadline prevents all research |
| Gemini 3.6 Flash thinking | Provider default, medium | Minimal | Google [documents](https://aistudio.google.com/docs/thinking#thinking-levels) minimal as its lowest-latency level |

Every retry and fallback is recorded before it is sent and counts against the same limit of two extra attempts. SDK retries remain off. Cancellation reaches the request, the search and the new retry delay.

### Assessment

- **Fallback was not usable before.** Gemini 3.6 Flash never answered inside 8 s, or even 12 s. Minimal thinking may fix that, but **this is not measured**. The first live stage tests it.
- **30 s is enough for one problem, not two.** A timeout followed by typical times fits: 12 + 6 + 3 + 6 = 27 s. A timeout plus another slow request ends in a clear error with any collected sources kept.
- **Model availability.** Google's [deprecation page](https://aistudio.google.com/docs/deprecations) lists both models with no shutdown date. It also shows that some retired names are silently routed to newer models, so a name that still responds is not proof of which model answered.

## 3. Research quality

| Question | Before | Now |
|---|---|---|
| Retrieves relevant official information? | Not reliably | Clearer query and entity instructions. **Unproven live** |
| Preserves essential context? | No. The model saw no site or date. Pricing cards lost their plan and "From" | Site and date are shown to the model. Card parts and wrapped sentences stay together |
| Separates authority from name similarity? | Yes. A name match is display only | Unchanged, now tested. The model is told that a similar name is not proof |
| Preserves table rows? | Yes, with headers | Unchanged. The gate now also checks the column |
| Recognises inadequate evidence? | Mostly | Also drops checksum fragments found by replaying runs 05 and 08 |
| Recognises conflicting evidence? | No | Adds the other value with its own citation |
| Avoids rejecting simple paraphrases? | No | Accepts the cases below |
| Avoids accepting unsupported claims? | No | Rejects the cases below |

**Wrongly accepted before, now rejected:** negated statements, wrong units ("16 TB" for "16 GB"), wrong table column, a neighbouring plan's price, swapped values, "from $9" stated as "$9", future or past prices stated as present, "may" stated as fact, passive reversal, and unsupported plain sentences that carried a citation.

**Wrongly rejected before, now accepted:** "costs" for "price", "monthly" for "per month", `$18.00` for `$18`, `11-Nov-2026` for "November 11, 2026", a 12.x question answered by 12.9.4, and a product name found only in the page title.

A page title can supply a subject. It can never supply "latest", "current", "official" or "free", so run 08 would still be withheld.

## 4. Implementation

| File | Change |
|---|---|
| `server/src/evidence/support.ts` | New. Checks words, values, units, limits, time scope and column |
| `server/src/evidence/release.ts` | Uses those checks, removes citations that do not cover a sentence, reports conflicts |
| `server/src/evidence/sources.ts` | Snippet breaks, wrapped lines, pricing cards, checksum fragments, site and date |
| `server/src/engine/{turn,budget}.ts`, `server/src/llm/{provider,gemini}.ts` | Recovery, limits, thinking level, instructions |
| `server/src/llm/fake.ts`, `server/src/search/fake.ts` | The demo answer cited a passage that did not contain it. Corrected |
| `scripts/live-evaluation.ts` | New staged runner. Not run against live providers |

No dependency, database or event format changed. Phase 5 comparison was not started.

## 5. Regression results

Tests were written first: 31 of the new checks failed on the old code. More were added when probing with unseen claims found further gaps.

| Check | Result |
|---|---|
| TypeScript, ESLint, lockfile, SQLite, frozen corpus, memory evaluation | Pass |
| Vitest | 160 passed: 111 unit, 49 integration |
| Chromium, one worker | 6 passed |
| Frozen fixtures compared with `00a4d3d` | No difference |

The final Vitest run used three separate one-worker processes (unit, and integration in two parts) at the same time as the static checks. Chromium ran afterwards by itself. The strictly sequential `npm run ci` was not run on the final code. Hosted CI runs it on both Node versions once this is pushed.

One existing expectation changed: a two-step turn whose first model returns 429 now uses three attempts instead of four, because the failed model is not tried again.

The regression pages are invented. The original search results are in ignored receipts and were replayed locally, not committed.

## 6. Proposed live evaluation

**Not authorized yet.** Each stage runs once and writes a receipt to `tmp/live-evaluation/<run-id>/`.

| Stage | Question | Gemini cap | Tavily cap | Success |
|---|---|---:|---:|---|
| 1. Connectivity | One short prompt per model | 2 | 0 | Flash Lite returns text. The 3.6 Flash result decides whether fallback is usable |
| 2. Fact | What is the default setting for SQLITE_MAX_COLUMN across SQLite versions? | 3 | 2 | A sourced sentence says 2000 and cites `sqlite.org` |
| 3. Pricing | What is the current monthly price of the Supabase Pro plan? | 3 | 2 | A sourced sentence says $25 and cites `supabase.com` |
| 4. Insufficient | What is the current monthly price of the Veltrane Ledger Pro plan? (invented) | 3 | 2 | No sourced price appears |
| **Total** | | **11** | **6** | Expected use without failures: 8 Gemini, 3 Tavily |

[sqlite.org](https://www.sqlite.org/limits.html) states "The default setting for SQLITE_MAX_COLUMN is 2000", and [supabase.com](https://supabase.com/pricing) shows Pro "From $25 / month". Both were read on 22 December 2026 without using the project's providers. Recheck them on the day.

**Two verdicts.** `connectivity` says whether the providers and search completed. `answer` is `pass`, `withheld`, `wrong` or `not_reached`. A healthy run with a withheld answer is a research-quality result, not a provider failure.

**Limits.** Production timing applies. Each question gets two model steps, one search round and one extra model attempt. The runner refuses requests beyond the cap and counts each one before sending it.

**If something fails**

- Connectivity fails: stop. Later stages refuse to run. Try another day under a new approval.
- An answer is `withheld`: stop and compare the recorded search results, passages and draft.
- An answer is `wrong`: stop. This is the most serious result. Add it as an offline test first.
- Never repeat a stage to get a better result.

**Recorded:** request times (headers, first body data, end), HTTP status, provider status name, model, queries, full search results, drafts before checking, sources and events. Keys, headers and provider messages are not recorded.

Commands, one at a time, after approval:

```powershell
node --no-warnings --env-file-if-exists=.env --import tsx --import ./scripts/sqlite-warnings.ts scripts/live-evaluation.ts connectivity run-01
```

Replace `connectivity` with `fact`, `pricing` and `insufficient` for the next stages. Record the use in [the budget](../eval/budget.md).

Passing all four stages would show the path works. Four requests are too few to state a reliability rate.

## 7. Remaining risks

- **No live proof.** The new limits, instructions and minimal thinking are untested against real providers. Tool calling was qualified on 3.6 Flash with its default thinking level, not minimal.
- **Old latency data.** The timing sample is small and a month old.
- **The gate checks wording, not meaning.** Swapped subjects in the same sentence form ("Acme acquired Beta" and "Beta acquired Acme") still pass. Names of one or two letters are ignored.
- **The gate can be too strict.** A supported sentence is withheld if it adds "current", or if its passage contains an unrelated time word such as "until".
- **Conflict detection is narrow.** It compares prices, percentages, units and latest versions that use the same wording.
- **Authority is a judgement by the model.** Code does not know which site is official.
- **Useful results still depend on search.** If Tavily returns only file listings, the correct outcome is a refusal.
