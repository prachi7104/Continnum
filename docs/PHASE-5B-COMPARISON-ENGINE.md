# Phase 5B: comparison engine

22 December 2026 · offline only · zero provider requests

## Summary

Continuum can now take an earlier answer, find its factual claims, check them against current evidence and give each one a verdict in code. The engine is a set of pure functions. It is **not connected to chat yet**: Phase 5C adds the turn orchestration, saving and interface.

It has been tested on authored cases, plus a few captured pages. It has not run on live model output, so its accuracy on real questions is unmeasured.

| File | Does |
|---|---|
| `shared/comparison.ts` | Validated contracts: model item, value, observation, claim, row, report |
| `server/src/validate/values.ts` | Reads and compares values |
| `server/src/validate/observe.ts` | Checks one proposed value against one cited passage |
| `server/src/validate/relations.ts` | Checks direction and negation for a few relationships |
| `server/src/validate/claims.ts` | Finds claims in stored answers |
| `server/src/validate/compare.ts` | Verdicts, coverage, basis and headline |
| `Repo.historicalAnswers` | Loads earlier answers and their stored sources from one workspace |

## Earlier claims

Only complete, real answers can be a baseline. Cancelled, partial, failed and scripted answers are excluded with a reason. Sample answers count only inside the Lab and are labelled in the row and headline.

Each claim keeps its exact sentence, an `H<message>.<sentence>` ID, the conversation date, the real recording time, and the sources cited with their real retrieval times.

| Standing | Meaning |
|---|---|
| `statement` | The assistant said it. No stored source supports it |
| `evidence_backed` | A stored, cited source states the value, but a qualifier is missing |
| `comparable_observation` | A stored, cited source states the value with what a comparison needs |
| `incomplete` | The sentence does not make clear what it is about |

## Verdicts

Rules run in this order, and the first match wins. The model's own verdict is recorded but never used.

| Verdict | When |
|---|---|
| Unverified | No supported current value, or no supported earlier value |
| New | No earlier record, and the user asked what is new |
| Incomparable | Both sides are supported, but no current value describes the same thing |
| Conflicting | Comparable current sources give different values |
| Unchanged | One comparable current value, equal to the earlier one |
| Changed | One comparable current value, different from the earlier one |

`changed` and `unchanged` also say what they rest on:
- **`claim_only`**: only the earlier answer. The text says that the earlier answer may have been wrong.
- **`evidence`**: a stored source that the earlier answer cited for the same offer.

The interval between retrievals uses real timestamps only. Under 24 hours, the row says it shows a difference between retrievals, not a dated change. A change date appears only if a current source states one. A Lab date never enters either.

## Values

| Kind | Rules |
|---|---|
| Money | Symbols and codes: `$25`, `25 USD`, `EUR 25`, `₹40,000`, `$1.5M`. No currency conversion |
| Bare `$` | Compared with `USD`, with a note. Not comparable with `AUD`, `CAD` or other dollars |
| Quantity | Converted only by exact definition: `1 TB` = `1000 GB`, not `1 GiB` = `1 GB`. Bits and bytes stay separate |
| Percentage, count, usage limit | "Per day" and "per month" limits are not comparable |
| Version | Pre-releases differ from releases. `24` against `24.11.0` is a precision mismatch, not a change |
| Date | Same precision rule. Impossible dates are rejected |
| Availability | Available, supported, included or enabled, with negation |
| Text | Equal, or clearly different. Partly matching names are not comparable |

Forms that can be read two ways, such as `€1.234`, `1/2/2026` and `24/7`, are left unread.

**What makes two prices comparable.** Currency, billing period and plan must be known and equal. Region, unit and other conditions block a comparison when both sides state them and differ. When only one side states them, the verdict stands with a note. This follows the frozen contract.

**One interpretation to review.** The frozen contract lists "billed annually" under conditions, where a one-sided condition does not block a verdict. That would report a $25 monthly price against $20 billed annually as a change. The engine treats annual billing, introductory, promotional, legacy, education and nonprofit offers like a plan name, so these are `incomparable`.

## Coverage

- Every value in an earlier checkable sentence gets a row, and so does every requested entity and attribute.
- A row the model leaves out becomes `unverified` with `not_returned_by_model`. This works inside a sentence too: with three prices in one sentence, checking one leaves two unconfirmed.
- Items nobody asked for go to `unrequested` and never count.
- Two items about the same earlier value become one row.

The report counts requested, validated, comparable, conflicting, unsupported and missing rows. A test checks that every row is counted once.

## Citation and source checks

A value counts only if the cited passage passes every check:
- **Right side:** earlier values cite the earlier answer, and current values cite this turn's evidence.
- **Right subject:** the passage names the entity next to the value. A page title can name it only on a page about one product.
- **Right attribute:** RAM is not storage, and a setup fee is not the plan price.
- **True now:** not future, past, negated or only possible.
- **Latest:** an old release is not the latest one unless the passage says so.

Plan, period, region and offer are read from the passage. If the model states one that the passage does not, it is dropped and noted.

## Relationships

`relations.ts` recognises fixed sentence patterns for acquisition, ownership, dependency, inclusion, availability, greater or less than, and before or after. It handles active, passive and negated forms, and returns supported, contradicted or unknown. Unknown never passes as supported in a comparison.

The live answer gate now also withholds a claim that these patterns contradict, so "Beta acquired Acme" no longer passes on "Acme acquired Beta". **This is not general entailment.** A reversal in any other wording can still pass the live gate.

## Evaluation

The cases were written before the engine and split into two files in `eval/comparison/`. Products and companies are fictional. Scripted items stand in for model output.

| Set | Comparisons | Relationships | Values | Total |
|---|---|---|---|---|
| Development, now | 44/44 | 17/17 | 16/16 | 77/77 |
| Held-out, **first run** | 25/26 | 11/12 | 12/12 | **48/50** |
| Held-out, now | 26/26 | 12/12 | 12/12 | 50/50 |

- The first held-out run is the more meaningful number. H24 and HR09 failed because of two pattern errors, which were then fixed.
- I wrote the engine and both sets, so the held-out set is not an independent evaluation.
- Passing 100% of authored cases does not mean 100% accuracy. Probing found faults that neither set caught:
  - "is not the CEO" and "interviewed the CEO" were accepted.
  - A rival's price on a page titled "Hostly alternatives" was credited to Hostly.
  - `SQLITE\_MAX\_COLUMN`, as real pages write it, was not recognised.

  All are fixed and have tests.
- On captured pages from live run `5a-01`, SQLite's limit is `unchanged` with an evidence basis, and Supabase's $25 price is `unchanged`. An invented earlier price of $20 is `changed`, based on the claim only.

Run `npm run eval:comparison` to reproduce it. The record is `eval/results/phase-5b-comparison.json`.

## Verification

| Check | Result |
|---|---|
| TypeScript, ESLint, lockfile, SQLite, frozen corpus, memory evaluation | Pass |
| Comparison evaluation | Pass |
| Vitest | 259 passed: 195 unit, 64 integration |
| Chromium, one worker | 7 passed |
| Three captured research replays | All applicable grades pass |
| `eval/fixtures`, earlier results and 24 live receipts | Unchanged |
| Gemini, Tavily and Groq requests | 0 |

Unit and integration tests ran as two one-worker processes beside the static checks. Hosted CI passed on Node 22 and 24 for `67c8a28`. It has not run on this phase.

## Changes outside the engine

- Price extraction accepts currency codes, such as "25 USD".
- The live gate rejects recognised reversed relationships.
- `npm run ci` includes the comparison evaluation.

## Limitations

- **English patterns only.** Unusual wording usually gives `unverified`, so real coverage may be low.
- **One-off prices are never comparable.** The frozen contract requires a billing period, so "$499" against "$449" for a device is `incomparable` unless both say "one-time".
- **A one-sided region is only a note.** This follows the frozen contract, but could still mislead.
- **Source quality is not judged.** Two pages repeating one wrong price count as agreement.
- **Text attributes are strict.** The passage must state the value directly beside the attribute.
- **Model behaviour is untested.** Whether Flash Lite returns usable items is a question for Phase 5C.
