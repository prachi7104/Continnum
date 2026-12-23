# Phase 6B: quality and hardening

Offline work after [Phase 6A](PHASE-6A-REMEDIATION.md). No live provider request was made, and nothing was pushed or deployed.

**Outcome:** no known defect blocks the live comparison check. It needs the owner's authorization. How the system performs with real providers is still unmeasured.

## Finding by finding

| Finding | Correction | Status |
|---|---|---|
| F-07 Common recall and recheck wording | Memory questions are recognised by who said something to whom, not by a list of phrases. "This" means the subject of the open chat | Resolved for tested wording |
| F-08 A date triggers recall | A date alone no longer searches memory | Resolved |
| F-10 Release dates cannot be rechecked | Equal dates match in any common notation. A month or year alone is too vague to confirm an exact date | Resolved |
| F-11 Coverage | Unchanged since 6A: statements that were not checked are listed | Accepted limitation |
| F-12 A second process ends the first one's answer | One process owns a data folder | Resolved |
| F-13 Any `Host` header | Only local names are accepted. Changes also need a matching `Origin` | Resolved for local use |
| F-14 Lost message | The text returns if the server did not accept it, and is never stored twice | Resolved |
| F-17 Hidden equal matches | They are named in the answer, and up to 20 more can be opened | Resolved |
| F-18 Paraphrase score depended on the test wording | The aliases are removed and new cases were measured first | Investigated. Matching by meaning is a deferred enhancement |
| F-19 Correct paraphrases withheld | Number words, "charges", "each month", "annually" and job titles are understood | Resolved for these forms |
| F-20 Copies look independent | Repeated addresses and nearly identical passages are marked as copies | Resolved for those. Rewritten copies are an accepted limitation |
| F-21 Old pages are not marked | Rows show the publication date apart from the retrieval date, or say that it is unknown | Resolved |
| F-22 Focus, skip link, headings | Not changed | Deferred to Phase 7 |

None of the open items blocks the live check or a local release. Public hosting is a separate decision: the app still has no accounts.

## What changed beyond the findings

- **Recent is not current.** "As of September 2026, Pro costs $15" is no longer today's price in December. A dated statement counts only during the period it names, plus one day. "Since 2023" and "effective 1 October" still count. Completed events, such as a founding date, always do. Undated text is accepted and marked: "The page does not say when this was true."
- **One-time prices** need explicit wording, such as "one-time" or "retails for". A price without a period is not assumed to be one.
- **Unknown region or conditions:** if only one side states them and the price differs, the result is "Not comparable" and not "Changed".
- **"$" in Canada, Australia or Singapore** is not read as US dollars.
- **Leadership:** two sources that name different people as CEO, CTO, CFO or COO are a conflict. Former, interim and joint roles are not. This checks fixed wording, not meaning.
- **Extra charges:** a setup or overage fee cannot support a claim about the plan's price.
- **Search credits:** a subject that the retrieved pages already name costs no second search.

## Problems that only the new checks found

- **Identifiers with underscores could not be recalled.** "Is what you told me about SQLITE_MAX_COLUMN still correct?" found nothing, although the chat existed. This is the exact question planned for the first live stage, so that stage would have used credits without making a comparison. Phase 6A missed it because its replay skipped retrieval. Corrected, with a test.
- **The first `Origin` check refused every message sent through the development page.** The Vite proxy rewrote `Host` but not `Origin`. The API test had passed. Chromium caught it.

## Retrieval measurements

18 paraphrases and 10 distractors were written and frozen before any change, in `eval/paraphrase/`. The same agent wrote the cases and the code, so this is not independent validation. The questions deliberately share few words with the earlier chats.

| Version | Development | Held out | All | False memories | Median time |
|---|---|---|---|---|---|
| Before: FTS5 with aliases | 2 / 9 | 1 / 9 | 3 / 18 | 0 / 10 | 2.4 ms |
| Before: without aliases and rewrite | 2 / 9 | 1 / 9 | 3 / 18 | 0 / 10 | 2.0 ms |
| After: no synonyms | 2 / 9 | 1 / 9 | 3 / 18 | 0 / 10 | 3.6 ms |
| **After: general synonyms (used)** | 7 / 9 | 1 / 9 | 8 / 18 | 0 / 10 | 3.7 ms |

Every conversation that was returned was correct.

- **The old aliases helped only the cases they were written for.** Removing them changed nothing here.
- **A synonym list does not generalise.** The gain is almost entirely in the development half, whose wording was visible while the list was written. The honest estimate for new wording is the held-out 1 of 9.
- **Embeddings are deferred, not rejected.** They could close this gap. They also need a second model, stored vectors and a threshold that keeps false memories at zero. A set built to share few words does not show how often real questions do.

The earlier frozen evaluation is unchanged: 10 of 12 paraphrases, 46 of 48 reconciled cases and no false memories. The audit's 10, 7 and 6 of 12 also stand as recorded.

## Security and operations

| Check | Result |
|---|---|
| Second server, same folder, different port | Stops with a message. The active answer is untouched |
| First server killed | The next one starts and closes the unfinished answer |
| Port already taken, or a damaged database | Startup fails and the folder is released |
| Requests for another host name, as in DNS rebinding | Refused, including reads |
| Changes from another website or another local port | Refused |
| Version 1 database with recent writes still in the WAL file | Copied with those writes, checked, then migrated |
| Copy restored to a new folder | Opens and migrates |
| Migration fails twice | Data unchanged, and both copies are kept |

These use real processes and real HTTP requests. Copies are not encrypted and are never deleted automatically. Any local program that sends no `Origin` can still use the API. Network folders were not tested.

## Live comparison runner

`scripts/live-comparison.ts` runs the three agreed stages. It has only been used with mocked transports.

| Guard | Behaviour |
|---|---|
| Authorization | A sentence that names the run and its limits, set by the owner |
| Reservation | One for all runs. It is tied to a clean commit and the exact plan |
| Limits | 3 Gemini requests and 3 credits per stage, 9 and 9 in total, 0 Groq |
| Accounting | Every request is written to disk before it is sent. Failures count |
| One use | A stage cannot run twice, even after a crash |
| Order | The run stops if a turn fails or the structured output cannot be read |

Each stage has its own database. The earlier answer is stored with its origin, and the captured one is checked against the committed `5a-01` record. Afterwards the runner opens the database again and checks that the comparison, sources and request records match what was sent. Prompts, validation and time limits are the app's own.

The commands are in the [Phase 6C method](PHASE-6C-EVALUATION-METHOD.md#commands), together with a method for the later comparison with a simpler agent.

## Evaluation results

| Evaluation | Kind | Result |
|---|---|---|
| Independent cases | Regression after corrections, no longer blind | 113 / 116. Before: 100 in the audit, 104 in 6A |
| Independent contract cases | Same | 98 / 98. Before: 95, 96 |
| Paraphrases | New, by the same author | 8 / 18, no false memories |
| Frozen memory evaluation | Regression | Matches the committed record |
| Comparison evaluation | Regression | 70 / 70 comparisons, 29 / 29 relationships, 28 / 28 values |
| Captured research and recheck | Replay of saved pages with scripted model output | Same results as in 6A |
| Migration probe | Regression | All data preserved, all failures refused |
| Live evaluation | | Not run |

The three remaining independent cases are A21 and A23, which need knowledge that no shared word gives, and C34, where the specification allows two readings. None is a contract case.

New results are in `reviews/phase-6b/` and `eval/results/phase-6b-*.json`. No earlier fixture, hash or result was changed.

## Local verification

`npm run ci` ran in full, in sequence, on Node 24 on Windows, and passed on the final source: 482 Vitest tests in 27 files and 14 Chromium scenarios with one worker. This includes the ownership, backup, request and mocked runner tests.

Two earlier full runs failed on one older test. It opened a second store while the first was still open, which is now refused on purpose. Only the test's setup was changed.

One Phase 6A test expectation also changed on purpose: "As of December 2026" replaces "As of 1 December 2026" in the list of current statements, because of the stricter date rule.

Hosted CI has not run on this commit, because nothing was pushed. Node 22 and Linux are therefore untested for these changes, including the folder lock.

## Remaining limitations

| Limitation | Class |
|---|---|
| Real model output for comparisons is unmeasured | Measured in Phase 6C |
| Questions that share few words with an earlier chat are often missed | Deferred enhancement |
| Claims, relationships and leadership are checked by wording and not by meaning | Accepted limitation |
| Rewritten articles count as separate sources, and agreement between sources is not proof | Accepted limitation |
| Hidden instructions in pages are caught only in recognised wording | Accepted limitation |
| An undated page can be out of date. It is marked but accepted | Accepted limitation |
| A price measured one day after its stated period is withheld, even if it still applies | Accepted limitation |
| No usable fallback model within the time limit | Accepted limitation |
| Keyboard and heading improvements | Deferred to Phase 7 |
