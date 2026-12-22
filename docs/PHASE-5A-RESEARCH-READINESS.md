# Phase 5A: research readiness and provider reliability

22 December 2026 · baseline `014771e` · offline work sent no Gemini or Tavily request; the live evaluation sent 8 and 3

**Result.** The offline corrections are in place, and one authorized live evaluation ran on 22 December 2026. All four stages met their documented criteria. The SQLite question got a direct, correct answer cited to the official page, which is the evidence Phase 2 was missing. Pricing and abstention were safe but not fully useful, and fallback to Gemini 3.6 Flash was too slow. See [live results](#8-live-evaluation-results). Those defects are now [corrected offline](#9-corrections-after-the-live-run). The corrections have not been tested against live providers.

Sections 1 to 7 record the state before the live run, and section 8 records the run itself.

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
| `scripts/live-evaluation.ts` | New staged runner |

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

**Authorized and completed on 22 December 2026 as run `5a-01`. The allocation is closed.** Each stage runs once and writes a receipt to `tmp/live-evaluation/<run-id>/`.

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

## 7. Risks before the live run

- **No live proof.** The new limits, instructions and minimal thinking are untested against real providers. Tool calling was qualified on 3.6 Flash with its default thinking level, not minimal.
- **Old latency data.** The timing sample is small and a month old.
- **The gate checks wording, not meaning.** Swapped subjects in the same sentence form ("Acme acquired Beta" and "Beta acquired Acme") still pass. Names of one or two letters are ignored.
- **The gate can be too strict.** A supported sentence is withheld if it adds "current", or if its passage contains an unrelated time word such as "until".
- **Conflict detection is narrow.** It compares prices, percentages, units and latest versions that use the same wording.
- **Authority is a judgement by the model.** Code does not know which site is official.
- **Useful results still depend on search.** If Tavily returns only file listings, the correct outcome is a refusal.

## 8. Live evaluation results

Run `5a-01` at commit `87d1517` with a clean working tree. Each stage ran once, in order, and no code changed between stages. Data: [phase-5a-live.json](../eval/results/phase-5a-live.json). Full search text and databases are in the ignored `tmp/live-evaluation/5a-01/`.

**Preflight.** The 14 mocked runner and recovery tests passed. Provider plans were checked before dispatch and no paid service was used. Remaining Gemini quota was not checked. No Groq key is configured.

### Verdicts

| Stage | Runner verdict | Transport | Fact correct | Citation correct | Useful answer |
|---|---|---|---|---|---|
| 1. Connectivity | pass | Both models returned HTTP 200 | n/a | n/a | n/a |
| 2. SQLite fact | pass | Yes | Yes | Yes, sqlite.org | Yes |
| 3. Supabase pricing | pass | Yes | Yes, but narrower than the question | Yes, supabase.com | **Partly** |
| 4. Invented product | pass | Yes | No price was given, as intended | n/a | **No.** The reply does not say why |

No stage was skipped. The last four columns are a manual review against the receipts. `sqlite.org/limits.html` and `supabase.com/pricing.md` were read again after the run, outside the project's providers. They state 2000 and "Pro: from $25/month".

### What was released

| Stage | Search query chosen by the model | Released | Withheld |
|---|---|---|---|
| 2 | SQLITE MAX COLUMN default value limit | "The default setting for SQLITE_MAX_COLUMN is 2000." [E1.1] | None |
| 3 | Supabase Pro plan monthly price cost | "On the Pro plan, one database-only project costs $25 a month before extra usage." [E2.2] | "The Supabase Pro plan costs from $25 a month" [E1.1]; "The Pro plan is priced from $25 a month per organisation" [E3.3] |
| 4 | Veltrane Ledger Pro plan monthly price | Nothing | "The evidence does not contain information about the monthly price of the Veltrane Ledger Pro plan." |

The stage 2 question also asked about "SQLite versions". The answer does not say whether the default ever changed.

Each stage's database was copied, reopened without provider keys and read through the API. The answer, citations and every evidence passage matched the live events.

### Timing

| Stage | Request | First provider data | Request end | First released answer | Turn total |
|---|---|---:|---:|---:|---:|
| 1 | Flash Lite | 2.35 s | 2.38 s | n/a | n/a |
| 1 | 3.6 Flash | 25.30 s | 25.31 s | n/a | n/a |
| 2 | Tool call, Tavily, answer | 1.37, 1.37, 1.30 s | 1.41, 1.38, 1.55 s | 4.49 s | 4.49 s |
| 3 | Tool call, Tavily, answer | 4.23, 1.68, 8.36 s | 4.27, 1.68, 8.78 s | 14.90 s | 14.90 s |
| 4 | Tool call, Tavily, answer | 1.42, 1.13, 3.94 s | 1.45, 1.13, 9.57 s | None | 12.27 s |

In stage 1, first text arrived at 2.42 s and 25.31 s. The research stages did not record first model text separately. It falls between first provider data and request end.

- **The 12 s limit mattered once.** The stage 3 answer request sent its first data after 8.36 s, so the old 8 s limit would have stopped it.
- **Fallback is not usable.** Gemini 3.6 Flash took 25.3 s even with minimal thinking, on one sample. The 12 s limit would stop it in a real turn, so it adds a wait and no answer.
- **Retry and fallback were not exercised.** Every request succeeded first time. Recovery is still proven only by mocked tests.

### Consumption

| | Authorized | Used | Retries | Fallbacks |
|---|---:|---:|---:|---:|
| Gemini requests | 11 | 8 | 0 | 0 |
| Tavily credits | 6 | 3 | 0 | 0 |
| Groq requests | 0 | 0 | 0 | 0 |

Counts come from the local transport, which records each request before it is sent. Tavily's usage endpoint still showed 0 credits minutes after the run, so it had not confirmed the 3 credits. The allocation is closed and the 3 Gemini requests and 3 credits left over do not carry forward.

### Defects found

1. **The gate rejected the best pricing claim.** The cited passage says "Pro - from $25/month", and the page title supplies "Supabase". The gate then treats capitalised feature words such as "Email" and "Daily" as other subjects. Replaying the passage with those words in lower case, or cut after the price, passes.
2. **A correct refusal is withheld.** The model's "the evidence does not contain…" sentence includes "price", so it needs a citation it cannot have. The user sees only "I left out 1 statements I couldn't support with the sources I found."
3. **Pricing card extraction missed a real page.** From `supabase.com/pricing` the selector kept "### Team" and "Everything in the Pro Plan, plus:", not the Pro price. The offline fixtures did not catch this layout. The exact step has not been traced.
4. **The runner's criteria are too loose.** Stage 3 passes on any cited sentence with $25, and stage 4 passes when no price appears. Neither checks that the reply answers the question.
5. **The evidence flag is misleading.** Stage 4 recorded `evidenceFound: true` although all five results were about other products.

The model also cited passage E3.3, which does not exist. The gate was right to withhold that sentence, although E3.2 would have supported it.

### Known limitation for Phase 5B and 6

The gate compares words, values and structure. It is **not** semantic entailment and does not prevent all hallucination. If the evidence says "Acme acquired Beta", the claim "Beta acquired Acme" can still pass. A valid citation is not proof that a claim is true.

### Phase 2 live acceptance

**Closed by the owner on 22 December 2026, on its original criterion.** [Phase 2](PHASE-2-MILESTONE.md) required one bounded live turn with affirmative official evidence and a persisted citation. Stage 2 meets it, and the citation survived a reload. This is not a claim of general research reliability: the runner passed four stages, but only one of the three research questions got a fully useful answer.

### Readiness for Phase 5B at the time of the run

**Not yet recommended.** A Then vs Now comparison depends on headline values, such as a plan's price, and on saying clearly when nothing was found. Fix defects 1 to 3 offline first, with these receipts as regressions. Then decide whether to keep Gemini 3.6 Flash as the fallback. None of this needs live requests.

## 9. Corrections after the live run

Offline only, 22 December 2026. No Gemini, Tavily or Groq request was sent. The section 8 results are unchanged.

### What changed

| Defect | Cause | Correction |
|---|---|---|
| Pricing card missed | The card was built, but ranking counted only literal words. "Pro From $25 / month" scored below "Everything in the Pro Plan, plus:" | An amount and its period now count as the words "price" and "monthly". Cards also keep their plan name, period, billing condition and any limiting heading such as "Legacy plans" |
| Headline price withheld | Capitalised features after the price were read as other products | In a feature list, only text up to the price can name the subject. The label before a price must share a word with the claim |
| No explanation when unanswered | The refusal came from the model, so the gate withheld it | Code writes the limitation. Withheld drafts are a small detail line below the answer |
| Slow fallback | Gemini 3.6 Flash was tried whatever its speed | A fallback is skipped if its fastest recorded first output is over the time available. It still runs when configured first |
| Loose evaluation | One verdict covered everything | Six separate dimensions, described below |

The gate also became stricter. It now withholds a price that drops "billed annually", "student", "legacy", "for the first 3 months" or "was". Different offers are no longer reported as conflicts.

### What the user is told

| Situation | Message | Recorded as |
|---|---|---|
| Sources do not answer | "I couldn't establish a reliable price from the sources I found." | `insufficient_evidence` |
| Sources disagree | "The sources I found disagree, so I couldn't confirm one price." Released values keep their citations | `conflicting_evidence` |
| Search ran and found nothing usable | "My search returned no usable sources, so I couldn't establish a reliable price." Before, this was reported as search being unavailable | `no_results` |
| Search failed | "I couldn't search the web, so I can't confirm current facts." | `SEARCH_UNAVAILABLE` |
| Model failed | "The AI model could not finish this response. This is a provider problem, not a finding about your question." | `PROVIDER_UNAVAILABLE` |

"Price" becomes "version", "date" or "answer" to match the question. An unsupported claim that a product does not exist is withheld.

### Stricter evaluation for future runs

`scripts/evaluation-rubric.ts` grades each turn separately. The runner now exits with success only if none of them fails. The original verdict is still recorded.

| Dimension | Passes when |
|---|---|
| Transport | The turn completed and a search succeeded |
| Factual correctness | A sourced sentence gives the expected value. For an unanswerable question, no value or claim of non-existence appears |
| Citation correctness | Every reference exists, and the answer cites a passage on an expected site that contains the value |
| Completeness | One sentence states the subject, value and essential conditions, such as "from" and "month" |
| Usefulness | The complete answer comes first, or the limitation is explained |
| Abstention | It abstains only when it should, and says so |

The expected values are fixed per question, so a person must still recheck them on the day and read the answers.

| Question | Original verdict | Recorded run, new rubric | Captured data replayed on the new code |
|---|---|---|---|
| SQLite fact | pass | All pass | All pass |
| Supabase pricing | pass | Completeness and usefulness fail | All pass: "The Supabase Pro plan costs from $25 a month." |
| Invented product | pass | Usefulness and abstention fail | All applicable pass: the limitation is shown |

The replay used the captured search results and the original model drafts. The model would now see different passages, so a new live answer could differ.

### Verification

- The defects were reproduced first: 24 of the new tests failed before the correction.
- The pricing and gate tests include cases marked "held out". They were written before the correction, by the same author, so they are not independent. Probing afterwards found six more failures, which were fixed and added as tests.
- Vitest: 214 passed. Chromium: 7 passed with one worker. TypeScript, ESLint, lockfile, SQLite, the frozen corpus and the memory evaluation passed. Fixtures match `00a4d3d`.
- Vitest ran as two one-worker processes, unit and integration, beside the static checks. The sequential `npm run ci` and hosted CI have not run on this commit.

The captured search text stays in the ignored receipts. Committed tests use invented pages with the same layouts.

### Remaining limitations

- **No live check.** These corrections are proven only on captured and scripted data.
- **No working fallback.** With Flash Lite as the only usable model, a timeout or quota error ends the turn with a clear error. A 5xx still gets one retry.
- **Meaning is not checked.** Reversed relationships such as "Beta acquired Acme" can still pass. This is tracked for Phase 5B/6.
- **Prices need a currency symbol.** "25 USD per month" is not recognised as a price. Several plans on one unpunctuated line are not split.
- **Question types are matched by keywords.** An unusual wording can get "answer" instead of "price".
- **`evidenceFound` is still loose.** It is true when any page was retrieved, even about another product. The limitation does not depend on it alone.

### Phase 5B

The defects that blocked Phase 5B are corrected offline. It can start, with live comparison quality still to be measured.
