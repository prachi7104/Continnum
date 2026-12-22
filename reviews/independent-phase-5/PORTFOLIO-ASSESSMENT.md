# Portfolio assessment

This is a senior engineer's view of the repository. It uses only evidence from the repository and this review.

## Overall

Continuum is a strong portfolio project because it has a clear opinion: an earlier AI answer is not a fact. Code, not the model, decides each verdict. The reliability work is above what most portfolio projects show. **The gap is live evidence.** The main feature, Then vs Now, has never run against the real model.

## Strongest achievements

1. **Verdicts are assigned by code.** The model proposes values and citations. Deterministic checks accept or reject them.
2. **It separates "my earlier answer was different" from "the world changed".** Few memory products make this distinction.
3. **Work is bounded.** Generations, searches, attempts, credits and time are limited and counted, including retries.
4. **State is reliable.** Repeated turns, cancellation, restarts and reloads are handled. The version 2 migration survived a process kill in this review.
5. **Failures are recorded.** Earlier live failures and first-run misses remain in the repository instead of being replaced.
6. **The demonstration needs no key** and labels its data as fictional.

## Defensible numbers

| Claim | Source | Say it with |
|---|---|---|
| 95 of 98 documented requirements passed in an independent review | `FIRST-RUN-RESULTS.json` | "Scripted providers", and that an AI reviewer wrote the cases. The full set was 100 of 116 |
| No false memories in the 116 independent cases | Same | The number of cases |
| 48 of 50 on the first held-out comparison run | `docs/PHASE-5B-COMPARISON-ENGINE.md` | "Written by the same author". The later 50 of 50 is after fixes |
| At most 3 generations, 2 search rounds and 10 queries for each turn | `server/src/engine/budget.ts` | It is a limit, not an average |
| Version 1 data unchanged through upgrade, failure and process kill | `probes/migration.results.json` | "In six tested failure cases" |
| 305 unit and integration tests and 11 browser tests, on Node 22 and 24 | CI | As engineering practice, never as AI accuracy |

## Claims to avoid

| Avoid | Why |
|---|---|
| "X% accurate", or any accuracy from test counts | Providers were scripted. The live sample is tiny |
| "83% paraphrase recall" (10 of 12) | Five hard-coded words and one rewrite match the test questions. Without the five words it is 7 of 12. Without the rewrite as well, it is 6 of 12 |
| "Prevents hallucinations" or "prevents prompt injection" | It checks citations. A false statement on a page can still be released (F-16) |
| "Detects real-world changes" | It detects differences between recorded observations |
| "Semantic memory" or "vector search" | It uses SQLite full-text search. That is a good choice, so say so |
| "Production-ready" or "multi-user" | It is a local, single-user application |
| "Automatic model fallback works in practice" | The fallback model took 25.3 seconds in the only recorded live check |
| "Independently audited" without explanation | This review was done by an AI system, in one session |

If AI coding tools wrote parts of the project, describe that accurately when asked, and be ready to explain every design decision.

## Best demonstration

About two minutes, with no key:

1. Open the Timeline Lab and load the sample.
2. Run the comparison. Start with the summary line.
3. Compare **Nimbora price** (differs) with **Fernhost price** (not comparable, because one price needs annual billing).
4. Show **Skylark** (sources conflict) and **Dunegrid** (not confirmed). The product says when it does not know.
5. Open the original conversation from the comparison.
6. Advance the date and ask "What did I ask yesterday?"

Fix F-09 first: the first row now says "Changed", which contradicts the message of the demonstration. After the live evaluation, add one real evidence-backed recheck.

## Missing documentation

- A licence. Without one, others may not reuse the code.
- A short README opening: the problem, one screenshot and the one-click demonstration.
- One architecture picture and one page on design decisions. The existing documents are thorough but about 3,600 lines long.
- A results page that separates scripted, held-out and live results and lists known limits.
- A note on the hard-coded paraphrase words.

## Reproducibility

- **Good:** locked dependencies, hashed fixtures, committed results, scripted providers and two Node versions in CI.
- **Weak:** live results cannot be repeated exactly, and their raw receipts are stored outside git.
- **Weak:** fixtures and code had the same author. In this review, the hashes were not committed before the run.
- **Small error:** one resolver fixture hash in `docs/DECISIONS.md` has 67 characters instead of 64.

## Unnecessary complexity

- **Phase and milestone documents** are the largest burden on a reader. Move them to an archive folder and keep three or four current documents.
- **Text rules** in `support.ts` and `observe.ts` overlap: each has its own number, currency and past-tense rules. F-01 and F-15 come partly from this. Share one parser before adding more rules.
- **The model fallback** adds branches for a model that has not been useful. Keep it only if a faster model qualifies.

The orchestration and storage are appropriately simple. Leave them alone.

## Highest-value improvements

1. Fix the five P0 items, because they affect trust in the main feature.
2. Run and publish the small live evaluation, including failures.
3. Put the sample comparison one click from the first screen.
4. Add a licence, a short README and a screenshot.
5. Host the keyless Lab, so that reviewers do not need to install anything.

New AI features would add less than any of these.
