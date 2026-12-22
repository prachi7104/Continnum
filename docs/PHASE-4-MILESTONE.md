# Phase 4 milestone: Timeline Lab

Timeline Lab is a separate workspace with its own simulated clock. You can hold conversations, move time forward and check that Continuum recalls them on the right dates. It works without API keys. No live provider request was made in this phase.

## Baseline before this phase

- Local and remote `main` were both at `a5d9551`.
- [Hosted run 51105193249](https://github.com/prachi7104/Continnum/actions/runs/51105193249) got past `npm ci`, so the lockfile repair works on GitHub. On Node 22 all 81 unit and integration tests passed. One of the three browser tests then failed, and GitHub cancelled the Node 24 job.
- The cause was a race in the test. It checked the message list before the selected conversation had loaded. Delaying that request by 1.5 seconds reproduced the failure every time. Commit `b26e833` makes the test wait. The application was not changed.
- **Hosted CI has not yet passed.** It needs a push of `b26e833` and this phase.

## Demo walkthrough

This needs no keys.

1. Run `npm ci`, then `npm run dev`. Open <http://127.0.0.1:5173>.
2. Choose **Timeline Lab**, then **Load sample data**. Seven conversations marked "Sample" appear, dated 3 to 20 November 2026. The simulated date becomes Tuesday, 24 November 2026.
3. Ask `What did I ask last Tuesday?` The answer lists the two conversations from 17 November, each marked as authored sample data.
4. Open one of them. It is read-only.
5. Choose **New chat** and ask `Compare solar lamps for camping`. Without a key the app reports `NOT_CONFIGURED`, but it keeps your question.
6. Choose **Advance 1 week**. Ask `What did I ask on November 24?` Your own questions from step 3 and step 5 come back with their simulated date.
7. Choose **Reset Lab**, then **Confirm reset**. The Lab is empty. Switch to **Live** to see that nothing there changed.

To start from your own date, use **Start date** and **Start Lab** while the Lab is empty.

## What was built

| Requirement | Behaviour |
|---|---|
| Clock | Start on any date from 2000 to 2100 while the Lab is empty, at 09:00 local time. Advance by a day, a week or to a later date. Simulated time keeps running with the real clock. |
| Daylight saving | Steps are civil days and keep the local time, so a day can last 23 or 25 hours. |
| Forward only | The same day, an earlier date, or a time before the latest Lab message is rejected with `INVALID_LAB_DATE`. |
| Busy conflicts | A change during a Lab answer, or a Lab message during a change, returns `409 LAB_BUSY`. Live is unaffected. |
| Reset | Requires confirmation in the interface and `{"confirm": true}` in the API. Deletes only Lab rows and raises the epoch. |
| Stale completions | A turn that outlives a reset writes nothing. The server logs `stale_completion_discarded`. |
| Two times | Every Lab message shows its simulated time and its real recorded time. |
| Web evidence | Retrieval times always come from the real clock. In the Lab, the model is told that the conversation date is simulated and that web evidence is from the real date. |
| Sample data | Stored with origin `sample`, no turn, no model attempt and no evidence. Products and figures are fictional. Loads only into an empty Lab and never appears in Live recall. |

The database schema, research engine, resolver and retrieval ranking are unchanged.

### API

| Endpoint | Body |
|---|---|
| `GET /api/lab` | none |
| `POST /api/lab/start` | `{date, tz}` |
| `POST /api/lab/advance` | `{days, tz}` or `{toDate, tz}` |
| `POST /api/lab/sample` | `{tz}` |
| `POST /api/lab/reset` | `{confirm: true}` |

Each returns `{logicalNow, realNow, epoch, empty, sample}`. `TIMELINE_LAB=0` turns the feature off.

## Verification

| Check | Result |
|---|---|
| Full `npm run ci`, Windows, Node 24.11.0 | Pass |
| Unit and integration tests | 91 of 91, 10 of them new |
| Chromium tests | 6 of 6, 3 of them new |
| Temporal evaluation | 28 of 28, unchanged |
| Retrieval evaluation | 44 of 48 strict and 46 of 48 reconciled, unchanged |
| Clean copy, fresh `npm ci`, no `.env`, scripted mode off | Walkthrough steps 2, 3, 5 and 6 worked in Chromium. The page made no external request |
| Guards removed one at a time | 10 of 10 removals made a test fail |

The new tests cover clock steps, daylight saving in both directions, backward dates, isolation, reset, concurrent changes, stale completions, sample provenance, keyless recall and real evidence times.

Not covered:

- **Linux.** This phase was not run on Linux locally. The hosted run will be the first check.
- **Busy message in the browser.** That test uses a simulated `409`. The real conflict is tested through the API.
- **Stale completion.** The API refuses a reset during an answer, so the test resets the database directly to create the situation.

## Known limits

- An undated topic question returns the best matching conversation, not all of them. With the sample data, `What did I ask about Quillbase?` finds 17 November but not 10 November. This is Phase 3 ranking, now tracked in the [roadmap](PORTFOLIO-ROADMAP.md#tracked-limitations).
- Recalling a day that contains earlier recall answers quotes those answers inside the new one, and shows stray backslashes.
- The simulated date is at the top of the page and scrolls out of view in a long chat. Placement belongs to the later design work.
- The busy lock lives in one server process. Two servers sharing one database are not supported.

Phase 5 has not been started.
