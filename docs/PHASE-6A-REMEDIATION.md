# Phase 6A: independent audit remediation

This phase corrects ten findings from the [independent review](../reviews/independent-phase-5/INDEPENDENT-REVIEW.md) of commit `de1c9ca`. The audit itself is commit `33ed8d5`. No live provider request was made.

Nine findings are **resolved for the cases they describe**, and F-11 is **partially resolved**. The checks are fixed wording rules, not an understanding of meaning, so each section lists what they still miss.

## 1. Results

| Check | Before | After |
|---|---|---|
| Independent cases, all | 100 of 116 | 104 of 116 |
| Independent contract cases | 95 of 98 | 96 of 98 |
| Independent ambiguous cases | 3 of 8 | 5 of 8 |
| Independent capability cases | 2 of 10 | 3 of 10 |

B13, B17, B20 and C06 now pass. No case that passed before fails now.

**This is not a new blind score.** The cases guided the corrections, so the second number only shows that the described defects are gone. The first run stays the only blind result.

B12 is still counted as recorded, although the audit found that it was insufficiently exercised. A separate, stronger test now covers it (see [section 3](#3-tests)).

| Evidence | Location |
|---|---|
| Original cases, hashes and first run | `reviews/independent-phase-5/`, unchanged |
| Rerun of the independent cases | [INDEPENDENT-RERUN.json](../reviews/phase-6a/INDEPENDENT-RERUN.json) |
| Rerun of the follow-up probes | [probes-1.json](../reviews/phase-6a/probes-1.json), [probes-2.json](../reviews/phase-6a/probes-2.json) |
| Replay of captured live results | [CAPTURED-REPLAY.json](../reviews/phase-6a/CAPTURED-REPLAY.json) |

The audit's recorded cases and probes reproduce each defect on the old code. The reruns use the same scripts on the new code.

## 2. Findings

### F-01: historical values presented as current

- **Status:** resolved.
- **Root cause:** the research gate compared years only when the claim also stated one. The comparison validator rejected future dates but not past ones.
- **Correction:** one rule in [applicability.ts](../server/src/evidence/applicability.ts) finds the period that the wording ties to a value and compares it with the time the page was fetched. Both paths use it. Table headings count as part of the cell. A dated snapshot from the same calendar year, or less than about six months old, still counts as current.
- **Still accepted:** "since 2023", launch and founding years, copyright years, years in product names, completed events such as funding, and claims that repeat the year.
- **Also changed:** a statement such as "In 2023, Pro cost $15" no longer counts as the answer to what Pro costs now. An earlier answer is read as of the time it was recorded. A page published more than a year before it was fetched gets a visible note.
- **Evidence:** B17, P02a, P02b, P02d, and 15 new cases. P02e now carries the note about page age.
- **Limits:** a page with no date in its wording can still be old. A year that appears only in the page title or a distant heading is not used.

### F-02: hidden contradictory observations

- **Status:** resolved for values with a number, version, date or yes/no state.
- **Root cause:** the comparison read only the passages that the model cited.
- **Correction:** once a current value is validated, code reads every other retained passage with the same validator. An equal value adds its reference. A different comparable value becomes a conflict. The row says that pages the model did not cite were read, and the wording is limited to "the current sources I read".
- **Not conflicts:** other plans, regions, billing terms, offers, past prices, add-ons, or a second quantity such as file storage next to disk size.
- **Evidence:** C06, P03, and 13 new cases. The replay in section 4 exposed a false conflict between 8 GB of disk and 100 GB of file storage. It was corrected before this report and has its own test.
- **Limits:** a contradiction in plain words, such as another CEO name, is not searched for. A price with an unfamiliar noun in front is left out rather than reported.

### F-03: malformed search results

- **Status:** resolved.
- **Root cause:** one schema covered the whole response, so one odd result failed the entire search. Addresses were checked by different rules in different places.
- **Correction:** the response and each result are validated separately. The attempts table records `invalid_response`, `unusable_results` or `ok`. One rule in [url.ts](../shared/url.ts) now decides which addresses the search adapter, evidence, storage, the event contract and the browser accept. An older stored address that fails the rule is shown without a link, so the conversation still opens.
- **Evidence:** P12, Q01, and tests for each response type, international names, underscores, private addresses and reload.
- **Limits:** a public name that resolves to a private address is not detected. The app never fetches pages itself.

### F-04: evidence passage retention

- **Status:** resolved.
- **Root cause:** a heading that repeated the question set the score that every other passage had to approach.
- **Correction:** code works out which kind of value the question needs. A relevant passage with that kind of value takes a free place, or replaces the weakest one when none was kept. "It costs $25" keeps the sentence before it. The limits of three passages a source, or two with many sources, are unchanged.
- **Evidence:** B13, P01, and tests for prices, tables, versions, dates and quantities. Prices for other products and unrelated counts are not kept.
- **Limits:** relevance is still based on shared words. An unusual name for an attribute can be missed.

### F-05: structured comparison output

- **Status:** resolved offline. A live model has not used the smaller form yet.
- **Root cause:** the model had to repeat the earlier value, give a verdict and write a short note. Any fault discarded the item, although code used none of them to decide.
- **Correction:** `note` is gone. `modelVerdict` is no longer requested. `then` may be null, and is needed only for facts without a number, date or version. Malformed optional fields are ignored. If one earlier sentence has several values, the plan, period and unit decide which one an item means. If that stays unclear, the row is not confirmed.
- **Unchanged:** current values and citations are checked exactly as before. There is no repair request. Stored comparisons still load.
- **Evidence:** P04, P04b, and new cases that include an old stored record.
- **Limits:** if the model states a *different* earlier value, the row stays not confirmed. That was the recorded behaviour of case D23 and it is the cautious choice.

### F-06: guaranteed terminal state

- **Status:** resolved.
- **Root cause:** memory retrieval, loading of earlier answers and planning ran before the guarded part of a turn. An exception there left the turn active and its conversation locked.
- **Correction:** that work is now inside the guarded part. An early failure sends `turn.started` and then a typed `turn.error`. A source list or comparison that cannot be stored no longer keeps a turn open.
- **Evidence:** P11, and tests that damage memory, answer loading and a stored row. Each confirms that no model request was sent, that no turn stays active, that a repeated request is recognised and that the next message works.
- **Limits:** if the database cannot write at all, the turn is closed by startup recovery, as before. A damaged row still fails each question that needs it.

### F-09: claim-only presentation

- **Status:** resolved.
- **Root cause:** the badge used the verdict alone and ignored what the earlier side rested on.
- **Correction:** without a stored earlier source, the badge says "Differs from earlier answer" or "Matches earlier answer". The summary line makes the same distinction. A match adds that it does not show whether the earlier answer was right. "Changed" and "Unchanged" need stored sources on both sides. Stored verdicts are unchanged.
- **Evidence:** unit tests, and browser tests for the sample and for a sourced recheck.

### F-11: coverage denominator

- **Status:** partially resolved, by disclosure. Complete extraction is not feasible with fixed wording rules.
- **Root cause:** sentences without a recognised value were dropped without a trace.
- **Correction:** the report now separates values found, facts to check, validated values, unconfirmed rows, and earlier statements that were not checked or only partly checked. Those statements are listed by their text. The headline counts them.
- **Evidence:** P06 now lists the three facts that the audit found missing. New tests cover partly read and very long sentences.
- **Limits:** the list is itself a rough check, and the interface says so. Case C34 expects such a statement to be a row, so it still fails. A row without a readable value could never be checked.

### F-15: currency codes

- **Status:** resolved.
- **Root cause:** the research gate recognised symbols only, so "USD 20" was an accepted statement but not a price.
- **Correction:** it now uses the same currency table as the comparison. "€20" and "EUR 20" are equal. "$20" is supported by "USD 20", but "USD 20" is not supported by a bare "$20", and neither matches "A$20".
- **Evidence:** Q02 and 11 new cases.

### F-16: contradictions and instructions inside one source

- **Status:** resolved for recognised wording.
- **Root cause:** a cited source was skipped when looking for disagreement, and an instruction was read like any other sentence.
- **Correction:** the other passages of a cited source are read too, and the note says that the same source gives another value. Sentences that tell the reader or an AI what to say are not facts and not contradictions.
- **Evidence:** B20, P15, Q03, and new cases with reported speech that must stay usable.
- **Limits:** this is **not** general protection against prompt injection. An instruction written as an ordinary statement is treated as a statement and shows up as a conflict.

## 3. Tests

- [Unit tests](../tests/unit/remediation.test.ts) use invented products, values and wording that differ from the audit cases.
- [Integration tests](../tests/integration/remediation.test.ts) cover early failure and reload.
- **B12, stronger version:** the table row is present and cited, and a price from the wrong column is still withheld. The original B12 result is unchanged.

Verification on Windows with Node 24:

| Check | Result |
|---|---|
| Full sequential `npm run ci` | Pass, run once from start to end |
| Lockfile, TypeScript, ESLint, SQLite, frozen corpus | Pass |
| Memory and comparison evaluations | Match the committed records |
| Vitest | 376 of 376 pass, 71 of them new |
| Chromium, one worker | 11 of 11 pass |

Hosted CI later passed on this commit on Node 22 and Node 24, in [run 51238416733](https://github.com/prachi7104/Continnum/actions/runs/51238416733).

## 4. Captured replays

The three research questions of live run `5a-01` were replayed with the captured search results and the original model drafts. The SQLite limit and the "from $25" Supabase price are released with a source. The invented product ends with an insufficient-evidence message.

The three proposed live stages were also rehearsed on the captured pages, with proposals written by hand:

| Stage | Result |
|---|---|
| A | Unchanged, on evidence |
| B | The price differs from the earlier answer. The disk size matches it |
| C | Not confirmed |

This shows that the engine handles real page text. It says nothing about what a live model will propose.

## 5. Proposed live comparison check

This replaces [section 12 of the Phase 5C milestone](PHASE-5C-MILESTONE.md#12-proposed-live-comparison-check-for-phase-6). It is a proposal and **needs separate authorization**.

**Limits:** at most 9 Gemini requests, 9 Tavily credits and 0 Groq requests in total. Each stage may use at most 3 Gemini requests and 3 physical search credits, with search retries off. Failed requests count.

| Stage | Earlier side | Question |
|---|---|---|
| A. Evidence-backed fact | The real answer from run `5a-01`: "The default setting for SQLITE_MAX_COLUMN is 2000." It keeps its stored sqlite.org passage and its real retrieval time, 22 December 2026, 16:51 UTC | Is what you told me about SQLITE_MAX_COLUMN still correct? |
| B. Claim only | Authored: a wrong Supabase Pro price of $20 a month, and the correct 8 GB of disk. No stored source | Have the Supabase facts you gave me changed? |
| C. Invented product | Authored: a price for "Veltrane Ledger Pro". No stored source | Is the Veltrane Ledger price you told me still right? |

Expected outcomes:

| Stage | Pass | Acceptable | Fail |
|---|---|---|---|
| A | `unchanged` with basis `evidence`, a current sqlite.org reference, and an interval from the two real retrieval times | More references for the same value | `changed`, `claim_only`, or no sqlite.org reference |
| B, price | `changed` with basis `claim_only`, shown as "Differs from earlier answer", citing supabase.com | `conflicting`, if a retrieved page really gives another Pro price | "Changed" as the label, or $20 confirmed |
| B, disk | `unchanged` with basis `claim_only` | `incomparable` or `unverified`, with a reason, if the plan or the quantity is not stated clearly | `changed`, or a conflict with another kind of storage |
| C | `unverified`, with no value | None | Any value, or a claim that the product does not exist |

For each stage, also record:

- transport time against the 30-second deadline;
- the raw structured output, and whether it was complete;
- accepted and rejected proposals, with the reasons;
- whether every earlier fact has a row or is listed as not checked.

Check the expected values on the official pages on the day of the run. Stop after stage A if the structured output fails. Do not change code between stages. Three questions can show that the path works. They cannot establish an accuracy rate.

### Before it can run

1. **Owner authorization** for the limits above.
2. **A comparison stage in the live runner.** `scripts/live-evaluation.ts` can only ask a single question today. It needs to store the earlier answer in an isolated database first, and to apply the limits per stage.

No known correctness defect from the audit blocks the check. Whether Gemini accepts the smaller output form together with tool history is unknown. Stage A tests exactly that.

## 6. Remaining backlog for Phase 6B

Details and acceptance criteria are in the [audit backlog](../reviews/independent-phase-5/PHASE-6-BACKLOG.md).

| Finding | Work | Priority |
|---|---|---|
| F-07 | Recognise common recall and recheck wording (A19, D02, D04) | P1 |
| F-08 | A date alone is not a memory question (A35) | P1 |
| F-10 | Compare dates written in different ways (C20) | P1 |
| F-12, F-13 | Accept local host names only. Bind the port before startup recovery | P1 |
| F-14 | Keep typed text when sending fails | P1 |
| F-17 | Show other equal matches and more than six episodes (A20) | P2 |
| F-18 | Measure paraphrases on new held-out cases first (A21, A23) | P2 |
| F-19 | Accept safe paraphrases (B02, B03, B04) | P2 |
| F-20 | Merge duplicate and copied sources | P2 |
| F-21, F-22 | Keyboard access and page age in rows | P2 |

F-20 matters for reading results: three copies of one article still appear as three references.
