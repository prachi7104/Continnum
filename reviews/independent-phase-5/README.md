# Independent review of Continuum, phases 0 to 5C

**Verdict: PASS WITH FINDINGS.** Fix the five P0 items in [PHASE-6-BACKLOG.md](PHASE-6-BACKLOG.md) before the live comparison evaluation.

| | |
|---|---|
| Target commit | `de1c9cae64c90cb8d572489690c0f9d5065317a6` |
| Hosted CI for that commit | Success on Node 22 and 24 ([run 51168222144](https://github.com/prachi7104/Continnum/actions/runs/51168222144)) |
| Review dates | 22 and 23 December 2026 |
| Production code, frozen fixtures, earlier results | Not changed |
| Live provider requests | None. Every model and search response was scripted, and `.env` was not read |

## Read in this order

1. [INDEPENDENT-REVIEW.md](INDEPENDENT-REVIEW.md): summary, results, findings, request trace, AI quality, live proposal and interface.
2. [PHASE-6-BACKLOG.md](PHASE-6-BACKLOG.md): what to do, in priority order.
3. [SECURITY-REVIEW.md](SECURITY-REVIEW.md): threat model and the version 2 migration.
4. [PORTFOLIO-ASSESSMENT.md](PORTFOLIO-ASSESSMENT.md): what to claim, what not to claim, and what to demonstrate.
5. [EVALUATION-DESIGN.md](EVALUATION-DESIGN.md): how the cases were written and frozen.
6. [POST-RUN-NOTES.md](POST-RUN-NOTES.md): B12, the two paraphrase figures and the limits of the recorded order.

## Method

1. Read the specification, architecture, decisions, README and shared contracts only.
2. Wrote 116 cases, froze them and recorded their hashes.
3. Ran them once through the real `createApp` with scripted providers and temporary databases. That output is [FIRST-RUN-RESULTS.json](FIRST-RUN-RESULTS.json) and has not been edited.
4. Read the production code, then wrote probes to explain failures and test suspicions. Probes are **implementation-informed** and are not part of the score.
5. Tested the database upgrade, drove the interface without keys, and ran the project's own checks.

## Files

| Path | Holds |
|---|---|
| `fixtures/` | The four frozen case files, their hashes and the freeze time |
| `scripts/run-evaluation.mjs` | The evaluation runner |
| `scripts/run-evaluation.first-run.txt` | The exact runner used for the first run |
| `scripts/author-fixtures.mjs` | The generator that wrote the cases |
| `scripts/ui-audit.mjs`, `UI-AUDIT-RESULTS.json` | The keyless interface check and its measurements |
| `probes/*.mjs`, `probes/*.results.json` | Follow-up probes and their recorded output |

After the first run, one unused variable was removed from the runner so that the repository's lint check passes. A rerun gave the same result for all 116 cases.

## Run it again

From the repository root:

```powershell
node --no-warnings --import tsx reviews/independent-phase-5/scripts/run-evaluation.mjs reviews/independent-phase-5/fixtures tmp/independent-rerun.json
```

The runner refuses to overwrite an existing file. Probes run the same way and print their results. `ui-audit.mjs` needs ports 5190 and 8791 to be free.
