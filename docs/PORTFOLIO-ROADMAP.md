# Continuum portfolio roadmap

Continuum is now an independent, long-term portfolio project. This file sets the order of work and replaces the schedule, submission tasks and hiring-challenge goals in [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md). The technical contracts in [ARCHITECTURE.md](ARCHITECTURE.md) and the method in [EVALUATION.md](EVALUATION.md) still apply.

## Status

| Phase | Scope | Status |
|---|---|---|
| 0–1 | Provider qualification, streamed chat, durable turns | Done |
| 2 | Bounded research with evidence checks | Built and tested offline. Live criterion closed on one SQLite answer, in run `5a-01` |
| 3 | Temporal resolver, episodic memory, clarification | Done, with two known paraphrase misses |
| 3.5 | Cross-platform CI, evaluation reconciliation, repositioning | Done locally. The first hosted run failed on a browser-test race, fixed in `b26e833`. Hosted CI has since passed on Node 22 and 24. See [stabilization notes](PHASE-3.5-STABILIZATION.md) |
| 4 | Timeline Lab and a keyless demo path | Done locally. See [milestone](PHASE-4-MILESTONE.md) |
| 5A | Research readiness: provider recovery, evidence checks, live plan | Live evaluation done and reviewed: one fully useful answer in three research questions. The defects are corrected offline. See [report](PHASE-5A-RESEARCH-READINESS.md) |
| 5B | Comparison engine: claims, values, six verdicts, coverage | Built and tested offline. Connected to chat in 5C. See [report](PHASE-5B-COMPARISON-ENGINE.md) |
| 5C | Reverification in chat, and the Then vs Now view | Built and tested offline, with a provisional layout. Not run live. See [milestone](PHASE-5C-MILESTONE.md) |
| Audit | Independent full-system review of `de1c9ca` | Done: pass with findings. See [review](../reviews/independent-phase-5/INDEPENDENT-REVIEW.md) |
| 6A | Corrections for ten audit findings | Done offline. Nine resolved, F-11 partially. See [report](PHASE-6A-REMEDIATION.md) |
| 6B | Remaining audit findings, retrieval quality, local security, live comparison runner | Done offline. See [report](PHASE-6B-QUALITY-AND-HARDENING.md) |
| 6C, part 1 | Live comparison check | Done: two stages passed and one failed on citations. The defect is open. See [results](PHASE-6C-LIVE-RESULTS.md) |
| 6C, part 2 | Comparison with a simpler agent | Not started. Needs its own budget. See [method](PHASE-6C-EVALUATION-METHOD.md) |
| 7 | Portfolio presentation | Not started |

## Functional scope today

| Area | Available | Missing |
|---|---|---|
| Chat | Streaming, cancel, partial save, reload, delete through the API | Delete, rename and search in the interface |
| Research | Two search rounds, evidence selection, citation checks, withheld-statement count | Measured live reliability. Semantic checking of claims |
| Memory | Date and topic recall, time zones, clarification, summary from exact stored sentences, further matches in a list | Matching by meaning when no words are shared |
| Time travel | Timeline Lab: start, advance, sample history, reset, keyless recall by date | Final visual design |
| Reverification | Recheck by chat, six verdicts, coverage, stored results, keyless demonstration | Reliable official citations for named plans. Final visual design |
| Operations | Local single user, loopback only, one process per data folder, a backup before each migration | Hosted demo, accounts, multi-user isolation |

## Tracked limitations

**Open defect:** official pages are rejected when the company is in the title and the plan is in the text. A disagreeing official price can then go unmentioned. See the [live results](PHASE-6C-LIVE-RESULTS.md#defect-official-pages-rejected-when-they-split-the-product-name).

These were known before Phase 4, apart from the last one, and were deliberately left alone during it.

| Limitation | Evidence | Planned |
|---|---|---|
| The pricing and abstention corrections have not run live | [Corrected offline](PHASE-5A-RESEARCH-READINESS.md#9-corrections-after-the-live-run) after live run `5a-01` | Phase 6C |
| The evidence gate can accept a reversed relationship in wording it does not recognise | It checks fixed patterns, not meaning. "Beta acquired Acme" is now caught. See [Phase 5B](PHASE-5B-COMPARISON-ENGINE.md#relationships) | Not planned |
| Comparison accuracy on real model output is unmeasured | Three live questions show that the path works, not how often it is right | Phase 6C, part 2 |
| Coverage counts only facts whose wording is recognised. Other earlier statements are listed as not checked | [Phase 6A, F-11](PHASE-6A-REMEDIATION.md#f-11-coverage-denominator) | Not planned |
| Instructions hidden in pages are caught only in recognised wording | [Phase 6A, F-16](PHASE-6A-REMEDIATION.md#f-16-contradictions-and-instructions-inside-one-source) | Not planned |
| A rewritten copy of an article still counts as a separate source | [Phase 6B](PHASE-6B-QUALITY-AND-HARDENING.md) marks only repeated addresses and nearly identical passages | Not planned |
| There is no usable fallback model | Gemini 3.6 Flash took 16.2 to 25.3 s, against a 12 s limit, so it is now skipped | Phase 6C |
| Questions that share few words with the earlier chat are often missed: 8 of 18 new cases found, and 1 of 9 in the held-out half | [Phase 6B measurements](PHASE-6B-QUALITY-AND-HARDENING.md#retrieval-measurements) | Revisit if real use shows it matters |
| Nine lockfile entries, including `react` and `zod`, have no integrity hash. npm 11.6.1 damages the lockfile on `npm install` | [Stabilization notes](PHASE-3.5-STABILIZATION.md) | Next deliberate dependency update |

## Next phases

### Before Phase 5: close live research acceptance

Phase 5 depends on live research, so this gap comes first.

Live run `5a-01` produced a correct answer with a persisted official citation, so the original Phase 2 criterion is closed. General research reliability is not established. The [Phase 5A report](PHASE-5A-RESEARCH-READINESS.md#8-live-evaluation-results) records the run and the offline corrections that followed. Phase 5B can start.

### Phase 5: Then vs Now

Extract the earlier claim, research the present state, and show a validated comparison with provenance. This is the feature that sets the project apart. It is built and tested offline, and an independent review has followed.

### Phase 6: evaluation and quality

Phase 6A corrected the audit findings that would have undermined a live comparison. Phase 6B covered the rest offline. Phase 6C measures the result with real providers, following [its method](PHASE-6C-EVALUATION-METHOD.md):

- Review and correct the citation defect found by the live comparison check.
- Decide on a budget for the comparison with a simpler agent.

The accessibility pass moves to Phase 7, with the final interface.

### Phase 7: portfolio presentation

- The final interface, with an accessibility pass: focus after loading, a skip link and page headings (audit finding F-22).
- Short design write-up whose numbers all trace to committed results.
- Screenshots or a brief recording.
- A decision on hosting. The app has no authentication and must not be exposed as it stands.
- A licence. The public repository has none.

## Standing rules

- Frozen fixtures and strict results never change. Corrections go in a separate, explained view.
- Live requests need an explicit budget, recorded in [the ledger](../eval/budget.md).
- Hosted CI counts as passing only after a GitHub Actions run succeeds.
