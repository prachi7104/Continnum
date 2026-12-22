# Phase 6 backlog

Finding details and reproduction steps are in [INDEPENDENT-REVIEW.md](INDEPENDENT-REVIEW.md#findings). For every task, the existing checks must stay green and the frozen fixtures and earlier results must stay unchanged.

**Suggested order:** P0-1 to P0-5, then the live evaluation, then P1. Run the independent cases again after P0 and store the output as a new file.

## P0: before the live comparison evaluation

| Task | Modules | Implementation | Benefit | Depends on | Accept when |
|---|---|---|---|---|---|
| **P0-1. Reject dated past values** (F-01) | `evidence/support.ts`, `validate/observe.ts` | Treat a value as not current when its clause names an earlier year or date that the claim does not repeat | Stops the most serious wrong answer | None | B17 and P02a, b, d are withheld or `not_current`. "Since 2023" is still accepted |
| **P0-2. Report omitted contradictions** (F-02) | `validate/compare.ts` | Scan stored passages for the same entity and offer with the existing checks | The model can no longer hide a conflict | P0-1, so old prices do not create false conflicts | C06 and P03 are conflicting. Other plans and annual prices are not |
| **P0-3. Keep good search results** (F-03) | `search/tavily.ts`, `evidence/sources.ts`, `shared/events.ts` | Check each result separately. Use one URL rule for adapter, storage and browser | One odd page cannot fail a search | None | Every Q01 variant keeps four results and the chat reopens |
| **P0-4. Keep the passage with the value** (F-04) | `evidence/sources.ts` | Reserve a place for the best passage holding the requested kind of value. Headings do not set the threshold | Fewer false "couldn't establish" answers | None | B13 and all P01 phrasings pass |
| **P0-5. Need less from the model** (F-05) | `shared/comparison.ts`, `validate/compare.ts`, `llm/prompts.ts` | Take `then` from the claim slot. Remove or truncate `note` and `modelVerdict` | Shorter and more reliable structured output | None | P04 and P04b give the full verdict |

## P1: before the portfolio release

| Task | Modules | Implementation | Benefit | Depends on | Accept when |
|---|---|---|---|---|---|
| **P1-1. Run the live comparison** | Live runner | Use the stages in the [review](INDEPENDENT-REVIEW.md#changes-before-running-it), with the evidence-backed case. Needs the owner's authorization | First real evidence for the main feature | All P0 | Each stage is reported separately, including failures |
| **P1-2. Finish every turn** (F-06) | `engine/turn.ts`, `api/sse.ts` | Move memory and planning inside the guarded block | No locked chats | None | P11 ends with an error and the next turn works |
| **P1-3. Understand common wording** (F-07) | `memory/retrieve.ts`, `memory/recheck.ts` | Add the listed forms and non-topic words | No false "no matching conversation" | None | A19, D02, D04, P08 and P10 pass, with near misses |
| **P1-4. Dates alone are not recall** (F-08) | `memory/retrieve.ts`, `ARCHITECTURE.md` §5.2 | Require a memory cue, a reference to the user's activity, or a bare date phrase | Ordinary questions work | P1-3 | A35 and P09 are not recall. All frozen date queries still are |
| **P1-5. Honest labels and counts** (F-09, F-11) | `client/ThenVsNow.tsx`, `validate/claims.ts`, `validate/compare.ts` | "Differs from earlier answer" for claim-only rows. Count unchecked statements | The interface matches the principle | None | Both labels tested. P06 shows its unchecked statements |
| **P1-6. Compare dates** (F-10) | `validate/claims.ts` | Remove date spans before finding names | Release dates can be rechecked | None | C20 is unchanged and a different day is changed |
| **P1-7. Read currency codes** (F-15) | `evidence/support.ts`, `evidence/limitation.ts` | Reuse the parser in `validate/values.ts` | No self-contradicting answer | None | Q02 passes with `$`, USD, EUR and INR |
| **P1-8. Check values within one page** (F-16) | `evidence/release.ts` | Compare with uncited passages of a cited source | Exposes many injected values | P1-7 | Q03 shows the $20 value |
| **P1-9. Keep the draft** (F-14) | `client/App.tsx` | Restore the text unless the turn was accepted | No retyping | None | Network failure and 409 keep the text |
| **P1-10. Show the product at once** | `client/App.tsx`, `client/LabPanel.tsx` | One sentence on what Continuum does and one button that loads and runs the sample | A reviewer sees the main feature in one click | P1-5 | From a first visit without keys, one click shows six rows, starting at the summary |
| **P1-11. Mobile order** | `client/style.css`, `client/LabPanel.tsx` | Collapse history and Lab controls on small screens | The answer is visible | P1-10 | At 375 × 812 the answer starts in the upper half |
| **P1-12. Protect the local API** (F-12, F-13) | `api/routes.ts`, `index.ts`, `db/repo.ts` | Allow local hosts only. Bind the port before recovery. Correct the Lab message | Closes the main local gaps | None | P13 and P14 are safe |
| **P1-13. Public documents** | `README.md`, `LICENSE` | See [portfolio assessment](PORTFOLIO-ASSESSMENT.md#missing-documentation) | Others can judge and run it | P1-1 for results | A person who has not seen the project can run the sample from the README |

## P2: valuable if justified

| Task | Modules | Implementation | Benefit | Depends on | Accept when |
|---|---|---|---|---|---|
| **P2-1. Measure paraphrases fairly** (F-18) | `memory/retrieve.ts`, new fixtures | Write about 20 held-out cases first. Compare general synonyms with embeddings | A decision based on evidence | P1-3 | New cases are frozen first. False memories stay at zero |
| **P2-2. Merge duplicate sources** (F-20) | `evidence/sources.ts`, `engine/turn.ts` | Merge by URL and by identical passage. Do not search again for a covered subject | Honest agreement and fewer credits | P0-3 | P07 shows one origin and L-A uses one search |
| **P2-3. Show more matches** (F-17) | `memory/retrieve.ts`, client | Mention other equal matches and offer older ones | Complete recall | None | A20 names both chats |
| **P2-4. Accept safe paraphrases** (F-19) | `evidence/support.ts` | Number words and a few price verbs | Fewer withheld facts | P0-1 | B02 and B04 pass, and all negative grounding cases still fail |
| **P2-5. Back up before migrating** | `db/repo.ts` | Copy the database once before a version change. Add kill and refusal tests | A way back | None | A copy exists after an upgrade |
| **P2-6. Keyboard and old sources** (F-21, F-22) | Client | Skip link, focus on the result, one `h1`, publication year in rows | Accessibility and clarity | P1-10 | At most three tab stops to the message field |
| **P2-7. Manage conversations** | Client | Delete with confirmation, rename and search | Expected in a memory product | None | A deleted chat is no longer recalled |

## P3: optional

| Task | Modules | Implementation | Benefit | Depends on | Accept when |
|---|---|---|---|---|---|
| **P3-1. Host the keyless Lab** | Deployment | Serve only the Timeline Lab, without provider keys | A link for reviewers | P1-10, P1-12 | A visitor can run the sample and cannot see anyone else's data |
| **P3-2. Host live research** | API, database | Accounts, ownership, rate limits and a spending cap | Full public product | P3-1 | The [hosting list](SECURITY-REVIEW.md#before-public-hosting) is complete |
| **P3-3. Extract more kinds of fact** | `validate/claims.ts` | Add places and technologies one at a time | Better coverage | P1-5 | Each kind has its own held-out cases |

**Do not add** a vector database, an agent framework, a knowledge graph or a repair call unless a measured failure requires it.
