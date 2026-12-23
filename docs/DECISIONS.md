# Phase 0 and 1 decisions

- Use the owner-specified `E:\projects\Continuum` workspace and record the existing GitHub repository as `origin`. Those two instructions supersede the corresponding v1.1 defaults. Git work is local.
- Phase 1 accepts the complete schema and keeps Lab HTTP controls, research and retrieval for their scheduled phases.
- Reviewed the [AI SDK streamText contract](https://ai-sdk.dev/docs/reference/ai-sdk-core/stream-text), [structured output](https://ai-sdk.dev/docs/reference/ai-sdk-core/output), [test doubles](https://ai-sdk.dev/docs/ai-sdk-core/testing), [Google adapter](https://ai-sdk.dev/providers/ai-sdk-providers/google) and [Tavily REST search](https://docs.tavily.com/documentation/api-reference/endpoint/search).
- Tavily documents `chunks_per_source` for basic, fast and advanced search. Keep the approved basic request. The response can supply a null publication date.
- The sandbox denied writing `.git/index.lock`, so the fixture freeze exists on disk with no commit hash. Resolver and retrieval work must wait for that commit.
- Cached Hono 4.13.17 and the Hono Node server 2.1.6 were used for offline behavior checks. The package manifest keeps the approved 4.13.19 and 2.1.9 pins. The cached checks do not qualify the exact dependency set.
- Fallback stops as soon as a provider emits answer text. A later provider error preserves the partial answer and ends the turn with a typed error.
- Recovery on 18 November 2026 reproduced the Git index write denial. There is still no fixture commit SHA. The entries below are SHA-256 hashes of the existing working-tree bytes, taken before any temporal resolver or retrieval implementation. When native staging succeeds, add the actual freeze commit SHA and hash the committed blobs, which may use normalized line endings.

| Frozen file | Working-tree SHA-256 |
|---|---|
| `eval/fixtures/corpus.json` | `db326784f59cbbff7393742edb4f088da9ca03c32e5e0cb61a90a45cfdebf816` |
| `eval/fixtures/live-scenarios.json` | `7cc2238051eef0da1a6b9c1ef33c8666d2281c982549044cfad464dfafff718e` |
| `eval/fixtures/resolver-cases.json` | `7dfaad0186822b01f26119fb0f1c9ed358be5e40f9c36722cc85c2ec9893e6145a6` |
| `eval/fixtures/retrieval-queries.json` | `877564c8e73dad86ac7276ea776b859fe43e1b12be4f85f590d3f38b70dad720` |
| `scripts/check-corpus.ts` | `32b11e40c4f3ecea40ba7e99d1c3764631100844ffb9748a7e6fd3c374fc5bf8` |

### Incremental commits

Keep the fixture freeze as the first commit. Commit the locked offline baseline, provider qualification evidence, and live integration with its verification at separate checkpoints. Native PowerShell is available for Git writes. A GitHub push publishes all commits since the previous push.

### Committed fixture freeze

Local commit: `00a4d3d32d7b5e674e046a382a146ba7ab7cb23f`

| File | Committed blob SHA-256 |
|---|---|
| `eval/fixtures/corpus.json` | `db326784f59cbbff7393742edb4f088da9ca03c32e5e0cb61a90a45cfdebf816` |
| `eval/fixtures/live-scenarios.json` | `7cc2238051eef0da1a6b9c1ef33c8666d2281c982549044cfad464dfafff718e` |
| `eval/fixtures/resolver-cases.json` | `7dfaadc032b01f26119fb0f1c9ed358be5e40f9c36722cc85c2ec9893e6145a6` |
| `eval/fixtures/retrieval-queries.json` | `877564c8e73dad86ac7276ea776b859fe43e1b12be4f85f590d3f38b70dad720` |
| `scripts/check-corpus.ts` | `32b11e40c4f3ecea40ba7e99d1c3764631100844ffb9748a7e6fd3c374fc5bf8` |

## Phase 4 decisions

- Lab requests carry the browser time zone, because "one day later" and "9 am" depend on it. ARCHITECTURE §10.3 listed only the date or the number of days.
- Reset requires `{"confirm": true}`, so a stray request cannot delete Lab history.
- Loading the sample also sets the simulated clock, to 24 November 2026 at 09:00 local time. Without that, "last Tuesday" would depend on when the visitor opens the app.
- Sample conversations are read-only. Continuing one would mix real turns into authored history. This adds the error code `SAMPLE_READ_ONLY`. `LAB_NOT_EMPTY` and `INVALID_LAB_DATE` are also new.
- Sample answers have no evidence rows. Inventing sources or retrieval dates would break the rule that evidence times are always real.
- The server refuses any Lab change during a Lab answer, so the epoch guard is a second line of defence, not the normal path.

## Phase 5C decisions

### Approved amendment: commercial offers

The owner approved this rule on 2026-12-22. It amends ARCHITECTURE §8.3, whose frozen text is unchanged.

Annual billing commitments, introductory prices, promotional offers, legacy plans, education discounts and nonprofit offers are not equivalent to an ordinary monthly subscription. Such a pair is `incomparable` unless both sides state the same terms. The frozen text listed "billed annually" as a condition that would not block a verdict, which would have reported $25 per month against $20 per month billed annually as a price change.

The Phase 5B evaluation already used this rule, so no earlier result changes.

### Reverification

- Rechecks use their own retrieval function. Ordinary `retrieve()` and its frozen evaluation are unchanged.
- The comparison is sent as one `comparison` event, not as the `comparison.item` events planned in ARCHITECTURE §10.5. It is stored in the same transaction as the end of the turn.
- The final request omits tools and asks for structured items. Flash Lite was qualified for omitted tools and for structured output separately, never together with tool history.
- A failed recheck stores every earlier fact as `unverified` with the reason. A cancelled one stores no comparison.
- Answers made by recall or comparison are never baselines, because they repeat earlier facts and do not observe new ones.
- Sample baselines are compared only with authored observations in `fixtures/lab-comparison.json`. These have `S` references and no URL or retrieval time. Real and sample answers are never mixed.
- Schema version 2 adds `comparisons.details_json`. `schema.sql` stays at version 1, so new and existing databases follow the same upgrade path.

## Phase 6A

- Whether a value is current is decided from its wording and the time its page was fetched, in `server/src/evidence/applicability.ts`. The research gate and the comparison share that rule.
- After a current value is validated, code reads the other retrieved passages for the same fact. The model's citations no longer limit which disagreements are reported.
- The model returns the subject, attribute, references and current values. The earlier value comes from code. `then` and `modelVerdict` are still accepted, and `note` is ignored. This replaces the model output frozen in ARCHITECTURE §8.1.
- An earlier value that the model states differently from the stored answer still leaves the row unverified.
- "Changed" is shown only when both sides have stored sources. The stored verdict values are the same as before.
- `shared/url.ts` is the only rule for web addresses. It refuses private and single-label hosts. Old stored addresses that fail it are shown without a link.
- Earlier statements without a recognised value are listed as not checked. They are not rows, because no result for them would be possible.
- Post-correction results are stored in `reviews/phase-6a/`. The audit directory is never changed.

## Phase 6B

- A date alone no longer searches memory. The question has to refer to an earlier conversation, or be only a date.
- The aliases written for the frozen cases are gone. A short list of everyday synonyms replaces them. With a synonym, three quarters of the words have to match. Embeddings are deferred, because the measurements do not justify a second model yet.
- A dated statement is current only during the period it names, plus one day for time zones. This replaces the Phase 6A rule, which accepted anything from the same year or the last six months. "Last updated" dates describe the page, so they keep the old rule.
- A different price is not called a change when only one side states its region or conditions.
- A page that repeats another one keeps its reference and is marked. Observations are never merged because their pages look alike.
- One process owns a data folder. It holds an exclusive SQLite lock on `continuum.lock`, which the operating system releases when the process ends. No process IDs or timestamps are used, so there is nothing stale to clean up.
- An older database is copied and checked before a migration. Copies are never overwritten or deleted automatically.
- The API answers only to local host names. Changes need an `Origin` that equals `Host`, so the Vite proxy passes `Host` on unchanged. Tools that send no `Origin` still work.
- After an unclear failure, a message is sent again with the same turn ID. The server then stores it once.
