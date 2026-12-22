# Evaluation design

## Sources used before the freeze

The cases came from the product specification, architecture contracts, corrections, approved decisions, README and shared event and comparison contracts. Existing tests, comparison fixtures and failure investigations were not opened.

**Limits of the blinding**

- Test file names were visible in a git listing. Their contents were not read.
- The hashes were recorded locally and not committed before the run. Git cannot prove the order ([details](POST-RUN-NOTES.md#order-of-events)).
- One reviewer wrote the cases, the runner and the judgement of each failure.

## Cases

| Set | Subject | Cases |
|---|---|---:|
| A | Dates and episodic memory | 35 |
| B | Evidence grounding | 26 |
| C | Comparison | 34 |
| D | End-to-end reverification | 21 |
| | **Total** | **116** |

Each case has a kind, fixed before the run:

| Kind | Meaning | Cases |
|---|---|---:|
| Contract | The documents require this result. A failure is a defect | 98 |
| Capability | A useful result that the documents do not promise | 10 |
| Ambiguous | The documents conflict or leave the result open | 8 |

The kinds matter more than the total. A single percentage would mix broken promises with extra ability.

## Frozen hashes

Frozen at 2026-12-22T21:01:44Z (SHA-256):

| File | Hash |
|---|---|
| `a-memory.json` | `851ef1f0ae89e8d5a0e20ba77d00398d5d65bcac527b69993b69a840b0b7883b` |
| `b-grounding.json` | `2cf695ff2fa1a3ead1ae0a29ea51ab034bfd1e4067425feb8fa7fbc6b345cb33` |
| `c-comparison.json` | `baa9b8570b57b90496817ce6e4f3a9aed69d9f62fa6325109580b713ccf5b4f0` |
| `d-end-to-end.json` | `31204d61c980ceeb0cd04cd4e7c387afbb18daf6e68c43e53b16e09061149e43` |

| Output | Hash |
|---|---|
| First-run runner | `3ef15bbaeb7a3838ea85206ca4d03bc9c829e9483c150907bccd7b2881106923` |
| `FIRST-RUN-RESULTS.json` | `59ef41ba281e8762518192510033e1d3cd961f646c18dcf57e76bf434b484ab1` |

All fixture hashes still matched at the end of the review.

## What the runner does

It sends requests through the real API with a temporary database, a fixed clock and scripted model and search providers. It checks stored rows and streamed events, not internal functions. The scripted model returns whatever a case specifies, so a pass shows that the code handled that output correctly. It says nothing about how often Gemini would produce it.

## Corrections to expectations

No expected result was changed. One pass is weaker than it looks: **B12** (value from the wrong table column) passed because its citation did not resolve, so the column check was never reached. It is insufficiently exercised and is not evidence for that check. The recorded result is preserved ([details](POST-RUN-NOTES.md#b12-is-insufficiently-exercised)).
