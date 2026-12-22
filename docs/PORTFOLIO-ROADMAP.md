# Continuum portfolio roadmap

Continuum is now an independent, long-term portfolio project. This file sets the order of work and replaces the schedule, submission tasks and hiring-challenge goals in [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md). The technical contracts in [ARCHITECTURE.md](ARCHITECTURE.md) and the method in [EVALUATION.md](EVALUATION.md) still apply.

## Status

| Phase | Scope | Status |
|---|---|---|
| 0–1 | Provider qualification, streamed chat, durable turns | Done |
| 2 | Bounded research with evidence checks | Built and tested offline. **Live acceptance open** |
| 3 | Temporal resolver, episodic memory, clarification | Done, with two known paraphrase misses |
| 3.5 | Cross-platform CI, evaluation reconciliation, repositioning | This phase. See [stabilization notes](PHASE-3.5-STABILIZATION.md) |
| 4 | Timeline Lab and a keyless demo path | Not started |
| 5 | Reverification and Then vs Now | Not started |
| 6 | Live evaluation, retrieval quality, hardening | Not started |
| 7 | Portfolio presentation | Not started |

## Functional scope today

| Area | Available | Missing |
|---|---|---|
| Chat | Streaming, cancel, partial save, reload, delete through the API | Delete, rename and search in the interface |
| Research | Two search rounds, evidence selection, citation checks, withheld-statement count | A passing live run. Semantic checking of claims |
| Memory | Date and topic recall, time zones, clarification, summary from exact stored sentences | Paraphrase matching. Results beyond six episodes |
| Time travel | Separate `lab` workspace and logical clock in the database and server | Lab API and interface |
| Reverification | Earlier answers are marked as usable or unusable baselines | Comparison, verdicts and the Then vs Now card |
| Operations | Local single user, loopback only | Hosted demo, accounts, multi-user isolation |

## Next phases

### Before Phase 5: close live research acceptance

Phase 5 depends on live research, so this gap comes first.

1. Decide the first-byte limit from evidence. The current 8 seconds is close to or below measured response times.
2. Choose an acceptance question whose official source states the answer in one passage.
3. Authorize one bounded live run.

### Phase 4: Timeline Lab and keyless demo

Lab start, advance and reset. Sample history with visible labels. A visitor can see temporal memory work without a key. Acceptance follows plan tasks 4.1 and 4.2.

### Phase 5: Then vs Now

Extract the earlier claim, research the present state, and show a validated comparison with provenance. This is the feature that sets the project apart. Acceptance follows plan tasks 5.1 to 5.6.

### Phase 6: evaluation and quality

- Run the minimum live evaluation against the baseline agent.
- Address P05 and P07. Compare a small synonym list with embeddings, and keep the zero false-memory requirement. Add new held-out cases first, because tuning on the frozen cases would inflate the score.
- Decide how to page through more than six matching episodes.
- Add an accessibility pass and the wider browser suite.

### Phase 7: portfolio presentation

- Short design write-up whose numbers all trace to committed results.
- Screenshots or a brief recording.
- A decision on hosting. The app has no authentication and must not be exposed as it stands.
- A licence. The public repository has none.

## Standing rules

- Frozen fixtures and strict results never change. Corrections go in a separate, explained view.
- Live requests need an explicit budget, recorded in [the ledger](../eval/budget.md).
- Hosted CI counts as passing only after a GitHub Actions run succeeds.
