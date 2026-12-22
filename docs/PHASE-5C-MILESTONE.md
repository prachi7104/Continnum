# Phase 5C: Then vs Now, end to end

You can now ask Continuum whether an earlier answer still holds. It finds that answer, researches the same facts again, compares both sides in code and stores the result.

All verification here is offline. **Accuracy with a live model has not been measured.** Phase 5C made no Gemini, Tavily or Groq request.

## 1. Workflow

1. `recheckIntent` recognises a request to check earlier facts again.
2. `recheckMemory` finds the earlier answer, asks which one you meant, or reports that there is none.
3. `planRecheck` extracts the checkable claims from the stored answer.
4. The first model call may only search. Code adds up to two searches for subjects that the model skipped or that returned nothing.
5. The second model call has no tools. It proposes structured items, with each current value tied to a source passage.
6. The Phase 5B engine checks citations, normalizes values, assigns verdicts and counts coverage.
7. The comparison is stored in the same transaction as the end of the turn, then sent to the browser.

A recheck uses at most two generations and one search round. The existing deadline, request accounting, cancellation, idempotency, retry and fallback rules apply unchanged.

## 2. Decisions

The approved offer rule and the choices below are recorded in [DECISIONS.md](DECISIONS.md#phase-5c-decisions).

- **A separate retrieval path for rechecks.** Ordinary recall and its frozen evaluation are unchanged.
- **The final request omits tools.** Structured output combined with earlier tool messages has not been tried against the live model. This is the first thing for a live run to check.
- **Failures keep the facts visible.** If search or the model fails, every earlier fact is stored as unverified with the reason. A cancelled turn stores no comparison.
- **A comparison or a recall summary is never a baseline.** Checking one again goes back to the original answer.
- **Sample answers never start a live search,** even when keys are configured.

## 3. Routing

| Request | Behaviour |
|---|---|
| "What did you tell me about Hostly?" | Recall from the database. No search |
| "What does Hostly cost now?" | Current research. No comparison |
| "Has the Hostly price changed?" | Recheck, if there is an earlier answer. Otherwise ordinary research |
| "Is the recommendation you gave me last Tuesday still valid?" | Recheck. If two answers fit, it asks which one |
| "Is the Hostly price you told me still right?", with no record | Says that no earlier answer exists, then researches the current price |
| "Have the prices changed?", with no record | Says that there is nothing to compare and asks for a name |

A recheck of a recommendation checks the facts behind it. The answer says that the recommendation itself was not judged again.

## 4. Database and API

- **Schema version 2** adds `comparisons.details_json`. Version 1 databases upgrade when the app starts and keep their conversations. An older build cannot open an upgraded database.
- **Events:** `turn.started` can carry the route `reverify`, and a `comparison` event is sent just before the terminal event. ARCHITECTURE §10.5 planned one event per item. One event for the whole result keeps the live view and the reloaded view identical.
- **Conversation detail** returns the stored comparison, so a reload needs no model or search request.

## 5. Contracts

`comparisonViewSchema` in `shared/comparison.ts` wraps the Phase 5B report. It adds:

- whether the result is `live` or `sample`, and the failure reason, if any;
- each earlier answer, with its conversation, conversation date, recorded time and stored sources;
- the claims, with their stable identifiers and standing;
- the authored notes, for a sample comparison.

The model's own verdict is stored only to count disagreements. It never affects a result. Long claim identifiers are shortened to `H1.1` in the prompt and mapped back afterwards. Output that was cut short keeps its complete items, and the remaining facts are unverified.

## 6. Example results

These come from the sample demonstration. The products are fictional.

| Fact | Then | Now | Verdict |
|---|---|---|---|
| Nimbora price | Pro $20 per month | Pro $24 per month | Changed |
| Nimbora storage | Pro 200 GB | Pro 200 GB | Unchanged |
| Fernhost price | $12 per month | $9 per month, billed annually | Not comparable |
| Skylark price | $15 per month | $15 and $18 per month | Sources conflict |
| Dunegrid price | $10 per month | No source states it | Not confirmed |
| Palewind price | No earlier record | $7 per month | New |

Three replays used web results captured in Phase 5A, with an authored earlier answer and scripted model output. "$25 a month" for Supabase Pro came back unchanged, "$20 a month" came back changed, and the SQLite column limit of 2000 came back unchanged. All three were marked as based only on the earlier statement.

## 7. Demonstration without keys

1. Start the app with no keys and open **Timeline Lab**.
2. Choose **Load sample data**, then **Run sample comparison**.
3. Read the six verdicts. Both sides are labelled as authored, and no search is shown.
4. Reload the page. The comparison is the same.
5. Choose **Open Photo storage: four services compared** to see the original answer.

You can also type `Have the prices changed since our Larkline comparison?` or `Has anything changed since 3 November?`.

I ran steps 1 to 3 in a browser against a new, empty database with no keys. The Chromium suite covers the whole walkthrough.

## 8. Tests

| Check | Result |
|---|---|
| Vitest unit tests | 218 passed |
| Vitest integration tests | 87 passed |
| Chromium, one worker | 11 passed |
| Types, lint, lockfile, SQLite, frozen corpus, build | Passed |
| Memory and comparison evaluations | Match the committed records |

These ran as separate commands, with unit, integration and static checks side by side. The sequential `npm run ci` was not run locally. Hosted CI runs it after a push.

`tests/integration/reverify.test.ts` covers the scenarios in the brief through real SSE and SQLite with scripted providers. Two of its tests use a real HTTP server. `e2e/recheck.spec.ts` covers progress, clarification, stopping, provider failure and reload in the browser.

## 9. Evaluation and failures found

The frozen datasets and earlier results are unchanged. Ten frozen memory questions ask for a recheck. The first version of the new retrieval path matched the expected result on **7 of 10**. It missed Q14, Q17 and Q29. After the fixes it matches 10 of 10. Those questions guided the fixes, so 10 of 10 is a regression check and not an independent score.

Problems found while testing, now fixed and covered by tests:

- A failed final request did not move on to a second model.
- "$9 monthly with 5 GB of storage" gave the storage a monthly period, so storage was wrongly called not comparable. This was a Phase 5B defect.
- "Since 3 November" offered every later conversation instead of the one from that day.
- "Is Postgres still the best database?" was treated as a recheck.
- Without keys, the app offered to look up current values.

One browser run failed on a five-second wait while unit tests ran beside it. The scripted turn needs several searches, so that wait is now 15 seconds.

## 10. Limitations

- Accuracy and speed with a real model are unmeasured.
- Rechecks are recognised from English wording patterns. Unusual phrasing falls through to ordinary routing.
- Claims are found by pattern, so some facts in an earlier answer produce no row.
- There is no usable fallback model. A timeout or quota error ends with every fact unverified.
- If an earlier answer has no stored source, a "changed" result may only mean that the earlier answer was wrong. The text says so.
- The Then vs Now layout is provisional. Final design is Phase 7.

Five improvements are tracked for Phase 6 in the [roadmap](PORTFOLIO-ROADMAP.md#phase-6-evaluation-and-quality): regions stated on one side only, one-time prices, ambiguous currency symbols, source quality and independence, and meaning beyond fixed patterns.

## 11. Provider usage

Gemini 0, Tavily 0, Groq 0.

## 12. Proposed live comparison check for Phase 6

This is a proposal. It needs separate authorization and a small new runner stage.

| Stage | Earlier answer | Question | Gemini cap | Tavily cap |
|---|---|---|---|---|
| A | An authored statement with the right SQLite column limit | Is the column limit you told me still current? | 3 | 3 |
| B | An authored statement with a wrong Supabase Pro price, plus one correct fact | Have the prices changed? | 3 | 3 |
| C | An authored statement about an invented product | Is that price still right? | 3 | 3 |

**Total cap: 9 Gemini requests and 9 Tavily credits.** Each stage normally needs two Gemini requests. The third allows one retry.

The earlier answers are written by hand and stored in an isolated database, so the expected verdict is known. They are test inputs, not evidence.

Judge these separately for each stage:

- **Transport:** all requests finish inside the 30-second deadline.
- **Structured output:** the model returns items that pass the contract, with no truncation. Record the raw output.
- **Proposal quality:** how many proposed values and citations the engine accepts, and why it rejects the others.
- **Verdict:** A is unchanged, B is changed with the claim-only wording, C is unverified.
- **Coverage:** every earlier fact has a row.
- **Usefulness:** a person reading only the answer learns whether the fact still holds.

Stop after stage A if structured output fails, because the later stages depend on it. Do not change code between stages. Three questions can show that the path works. They cannot establish an accuracy rate.
