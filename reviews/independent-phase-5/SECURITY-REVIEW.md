# Security and data integrity review

Finding numbers refer to [INDEPENDENT-REVIEW.md](INDEPENDENT-REVIEW.md#findings).

## Summary

No critical or remotely exploitable defect was found in the normal local setup. The server listens on 127.0.0.1, keys stay on the server, SQL is parameterised and the version 2 migration is safe. The main local gap is that the API accepts any `Host` header (F-13). The main integrity gaps are a conversation that can lock until restart (F-06) and a second process that ends the first one's answer (F-12).

Hosting this publicly would need work that the local product does not: see [Before public hosting](#before-public-hosting).

## Threat model

| Actor | Can control | Wants |
|---|---|---|
| Author of a web page | Search result text, title, URL and date | A false value shown as sourced, or instructions obeyed |
| Website open in the user's browser | Requests to localhost, DNS for its own name | To read or change saved conversations |
| Local mistake | Two server processes, a killed process, an older build | No intent; risks lost or damaged history |
| Anonymous visitor, if hosted | Every API input | Free model usage, other people's data |

## What was checked

| Area | Result | Evidence |
|---|---|---|
| Instructions inside search results | Held as data. Delimiters are escaped and page text cannot call tools | B21 |
| **False values inside search results** | **Released as sourced when a page states them** | B20, P15, Q03 · F-16 |
| Instructions in stored history | Historical text is passed as delimited data. Earlier released answers also return as normal assistant messages within the same chat, which is a residual risk | Code reading |
| Citation spoofing | Blocked. Unknown references do not resolve | B19 |
| URLs and Markdown | Only http and https URLs without credentials are kept. Raw HTML and images are disabled | `evidence/sources.ts:10-17` |
| SQL and full-text search | Parameterised. Search terms are quoted | Code reading |
| Workspace isolation | Enforced in queries and by a composite foreign key | Set A, `check-sqlite` |
| Sample and fake data | Labelled. A real database with fake rows refuses to open | Migration probe |
| Provider keys | Not in responses, events or the attempts table. The health endpoint reports only a status | `UI-AUDIT-RESULTS.json` |
| Diagnostic records | The attempts table stores outcomes and timings, not prompts or keys | Code reading |
| Request bounds | Generations, searches, credits and time are capped per turn. There is no limit across turns | `engine/budget.ts` |
| Idempotency and concurrency | A repeated turn ID and a second concurrent turn are handled as specified | Set D |
| Lab changes during an answer | Rejected or discarded through the epoch check | Browser suite |
| **Host and origin** | **A foreign `Host` and `Origin` can read and write** | P14 · F-13 |
| Cross-site simple POST | Rejected with 400, because JSON is required. No CORS header is sent | P14 |
| Terminal states | Written in one transaction with the comparison | `db/repo.ts:266-284` |
| **Failure before the turn starts** | **Not terminal until restart** | P11 · F-06 |
| **Startup recovery** | Works after a crash. **Also ends a live turn in another process** | P13 · F-12 |

## The version 2 migration

**It preserves version 1 data, and every failure tested left the data unchanged.** Results are in [migration.results.json](probes/migration.results.json).

Version 1 databases were built from the shipped `schema.sql` and filled with conversations, messages, evidence and citations.

| Scenario | Outcome | Data |
|---|---|---|
| Normal upgrade | Opens as version 2 | All nine tables identical by hash. Search, foreign keys and integrity check are fine |
| Opened again | No further change | Conversations open in the browser contract |
| Answer in progress during the upgrade | Marked interrupted | Kept |
| New column already present | Refuses to start | Unchanged |
| `comparisons` table missing | Refuses to start | Unchanged |
| Fake rows found after the change | Refuses to start | Rolled back, unchanged |
| Newer version, or no version row | Refuses to start | Unchanged |
| **Process killed after the change, before commit** | Still version 1. The next start upgrades it | Unchanged |

The change and the version number are written in one `BEGIN IMMEDIATE` transaction, which is why these cases are safe.

Remaining points:

- **There is no backup.** An older build refuses a version 2 database, so going back is not possible. A copy made before the first upgrade would solve this (P2).
- **Two starts at once** were not tested. The write lock should make the second wait.
- **Existing tests cover success only** (`tests/integration/reverify.test.ts:371`). Add the kill and refusal cases.
- A comparison row without version 2 details opens as a normal conversation without the comparison panel, and logs `unreadable_comparison`.

## Before public hosting

These are not defects in the local product.

1. Accounts, and an owner on every row and query. Today "workspace" separates Live from Lab, not people.
2. Rate limits and a daily spending cap per visitor and in total.
3. HTTPS, a fixed list of allowed hosts and an origin check on writes.
4. A retention rule and a delete control in the interface. The API can delete a conversation, but the interface cannot.
5. A decision on what visitors get. **A public Timeline Lab without keys avoids most of this list** and is the recommended first deployment.
