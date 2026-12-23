# Phase 6C part 1: live results

Run `6c-01`, 23 December 2026, on commit `90c730e`. This was a genuine run with real providers. The owner authorized at most 9 Gemini requests, 9 Tavily credits and 0 Groq requests.

**Outcome:** the recheck works with real providers, and it released no unsupported claim. Two stages passed. The Supabase stage failed because correct official citations were rejected. That is a real defect and has not been fixed.

Three questions show whether the path works. They are not an accuracy rate.

## Results

| Stage | Result | What happened | Time |
|---|---|---|---|
| SQLite fact with a stored source | **Pass** | `unchanged` on evidence, citing sqlite.org. The two retrievals are 773 minutes apart | 6.3 s |
| Supabase, earlier answer without a source | **Fail** | $25 "Differs from earlier answer" ($20), and 8 GB of disk matches. Both cite only a third-party site | 5.0 s |
| Invented product | **Pass** | Left unconfirmed. Prices of similarly named products were not used | 9.7 s |

The fail is the runner's own result, from criteria written before the run. The price itself is correct.

| Dimension | SQLite | Supabase | Invented |
|---|---|---|---|
| Transport | pass | pass | pass, after one 503 |
| Structured output | pass | pass | pass |
| Factual correctness | pass | pass | pass |
| Citation | pass | **fail** | not applicable |
| Comparison | pass | pass | pass |
| Coverage | pass | pass | pass |
| Abstention | not applicable | not applicable | pass |
| Usefulness | acceptable | acceptable | acceptable |

These grades are the reviewer's judgement, and the reasons are in the [result file](../eval/results/phase-6c-live.json). All stages used Gemini 3.5 Flash Lite and stayed inside the 30-second limit. Each comparison was the same after the database was opened again.

## What the run established

- Gemini returns complete structured output after a search. This combination had never been tested live.
- The answer from run `5a-01` was found again and compared through its stored source and real retrieval time.
- A claim without a source was not presented as a real-world change.
- Disk and file storage (8 GB and 100 GB) were kept apart.
- A real 503 was retried within the limits.

## Defect: official pages rejected when they split the product name

**Severity: high.** It should be fixed before relying on rechecks of paid plans.

**Cause.** The earlier answer said "Supabase Pro", so the model used that name. The official pages say "Supabase" in the title or site name and "Pro" in the text. `observe()` in `server/src/validate/observe.ts` (lines 240 to 256) looks for the whole name in one place and rejects the page with `entity_not_in_source`. Six citations of three official pages were lost this way.

**Reproduction.** It uses the recorded data and sends nothing:

```powershell
node --no-warnings --import tsx reviews/phase-6c/reproduce-entity-name.mjs
```

| Evidence | Name used: "Supabase Pro" | Name used: "Supabase" |
|---|---|---|
| Recorded live data | $25 from the third-party site | $25 from three official pages and the third-party site |
| Synthetic: without the third-party page | Nothing confirmed | $25 from three official pages |
| Synthetic: the third-party page still says $20 | **Unchanged, $20** | Sources conflict: $25 and $20 |

The last row is why this is serious. A stale third-party price would be reported as matching, and the official pages that disagree would not be mentioned. This did not happen in the live run. It is the Phase 6A contradiction check (F-02) failing for the same reason.

**Why earlier tests missed it.** The Phase 6A replay named the company only. The mocked runner tests used a page that says "Supabase Pro" in one sentence.

**Possible direction, for review.** Let the title or official domain supply the company and the passage supply the plan. The plan must still be stated, so that a price for Team is never accepted as Pro.

## Smaller observations

| Observation | Effect |
|---|---|
| "This will hit the SQLite limit … which defaults to 2000" was read as a future value | One extra source was ignored |
| Notes about ignored citations appear next to a correct result | The SQLite row looks less certain than it is |
| The invented-product answer does not say that the pages were about other products | Honest, but less helpful |
| One search was made per question, so both Supabase facts relied on the same search | Enough here. Not tested with several products |

## Checks before the run

- Local and remote `main` were at `90c730e` with a clean tree.
- [Hosted CI](https://github.com/prachi7104/Continnum/actions/runs/51247123073) passed on Node 22 and Node 24, with 482 Vitest tests and 14 Chromium scenarios each.
- Frozen evidence matched its hashes, and all earlier allocations were closed.
- The owner confirmed that Gemini billing is disabled and that Tavily is on the free plan. The app cannot check this itself.
- The official pages were read at 04:32 UTC, 72 minutes before the run. [SQLite](https://www.sqlite.org/limits.html) gives 2000. [Supabase](https://supabase.com/pricing.md) gives Pro from $25 a month with 8 GB of disk per project. No expected value was changed.

## Usage

| | Gemini | Tavily | Groq |
|---|---|---|---|
| SQLite | 2 | 1 | 0 |
| Supabase | 2 | 1 | 0 |
| Invented product | 3, one of them a 503 | 1 | 0 |
| **Used / authorized** | **7 / 9** | **3 / 9** | **0 / 0** |

The allocation is closed, including the unused part. No stage was skipped, repeated or restarted, and no code changed between stages.

## Limits of this record

- The runner saved the passages it kept and the number of results, but not the full raw search results.
- The list of accepted and rejected proposals comes from running the same validator again on the recorded output. It agrees with the stored rows.
- The Supabase and invented earlier answers were written for this check. Only the SQLite one is real history.
