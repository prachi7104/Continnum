# Phase 6C: citation correction

This fixes the defect found by [live run 6c-01](PHASE-6C-LIVE-RESULTS.md#defect-official-pages-rejected-when-they-split-the-product-name): official pages were rejected when the product is in the title and the plan is in the text.

**Outcome:** the defect is fixed offline. The recorded Supabase output now gives the intended comparison and cites supabase.com. This is a replay, not a new live pass. The recorded live result is still a fail.

## Root cause

`observe()` looked for the whole name, such as "Supabase Pro", in one place. Official pages say "Pricing & Fees | Supabase" in the title and "Pro $25/month" in the text, so they were refused. The search for contradictions uses the same check, so it missed those pages too.

| | What happened |
|---|---|
| **Observed live** | Three official pages were cited and refused, for both price and disk. Only a third-party page was shown. Its price was correct |
| **Synthetic** | With the third-party page changed to $20, the old code reported $20 as matching and did not mention the official $25 |

## Correction

The rules are in `server/src/validate/plans.ts` and name no real product. A value counts for "Acme Pro" when all of these hold:

1. **Product:** the title or the passage names Acme itself. "Acme Studio", "Acme 3", "Bolt for Acme" and comparison pages do not count. If the title is only a web address, the site name must be the product.
2. **Plan:** the passage gives the value to Pro. A neighbouring plan, "Pro Max", "Pro+" and "everything in Pro, plus…" do not count. An unclear layout is refused.
3. **No other owner:** no other product is named before the value or as its seller.
4. **Existing checks:** attribute, billing, region, dates, denial and embedded instructions are checked as before.

An official domain is never enough on its own.

| Where | Change |
|---|---|
| Current observations, stored earlier sources and uncited passages | All use the new rule, through `observe()` |
| Contradictions | "From $25" now contradicts an exact $20. Before, the word "from" hid the disagreement when the page was not cited |
| Ordinary research | A price must belong to the plan in the sentence. Before, "Team costs $25" could support "Acme Pro costs $25" if the title named both plans |
| Fees | Add-on fees and "$10 a month in compute credits" are not plan prices |
| Kept passages | A list entry such as "8 GB of storage" below the heading "Pro" is stored as "Pro: 8 GB of storage". Which passages are kept did not change on the captured pages |

## Regression results

`tests/unit/plans.test.ts` has 66 tests with fictional products. The first 64 were also run against the old code: **20 failed there, and all pass now**. The other 44 guard behaviour that was already right.

- **Accepted, 12 layouts:** title and passage, price lists, adjacent plans, two-word plans, uncommon plan names, capitals and possessives, among others.
- **Refused, 33 cases:** competitors, comparison pages, longer product or plan names, neighbouring cards, missing or unclear plans, wrong storage type, credits, add-ons, overage, old and future prices, denial, reversed relationships and instructions.
- **Comparisons:** a disagreeing page, exact or "from", is reported even if it was not cited. So is a contradiction inside one page. Another plan, yearly billing, another region, an old price, an add-on or a competitor is not called a contradiction.

The same agent wrote these cases and the fix, so they are not independent validation.

| Evaluation | Phase 6B | Now |
|---|---|---|
| Independent cases (regression) | 113 / 116 | 113 / 116, same three missed |
| Independent contract cases | 98 / 98 | 98 / 98 |
| Follow-up probes | | Same answers |
| Phase 5A captured replay | | Identical |
| New paraphrase cases | 8 / 18 | 8 / 18, no false memories |

## Replay of the recorded live run

The recorded model output and kept passages went through the current code. Nothing was sent.

| Stage | Live result | Replay with the same checks |
|---|---|---|
| SQLite | Pass | Same result |
| Supabase | **Fail** | Price: $25, "Differs from earlier answer". Disk: 8 GB, "Matches earlier answer". Both cite supabase.com, and every stage check passes |
| Invented product | Pass | Same result |

Four of the six refused official citations are now accepted. The other two stay refused correctly, because their passages name no plan: "That includes … 8 GB of disk" and "8 GB disk size per project". With the synthetic $20 page, the result is now "sources conflict", with both prices and their references.

The replay cannot show how Gemini words its answer next time, or which pages a new search returns.

## Search capture for later runs

The live runner now saves what the search returned: query, status, and for up to 10 results the address, title, text, score and date. Text stops at 7,000 characters, which is all the app reads. Keys, headers, account fields and address parameters are left out.

The raw results of run `6c-01` were never saved and cannot be reconstructed. Its receipts are unchanged.

## Remaining limitations

- Names are matched by wording. An uncommon plan name works only if a text calls it a plan, tier or edition.
- The plan must be in the same passage. "It includes 8 GB" after a sentence about Pro is refused.
- A title that uses an unexpected word after the product name can be refused. This loses a source but does not accept a wrong one.
- A page that names another product only in a different passage is not recognised as covering two products.
- Research still withholds a price when two plan cards run together on one line. Comparisons can read them.
- A source can name the right plan and still be wrong or out of date. Disagreement is shown, not settled.

## Verification

- **Full `npm run ci`:** passed in one sequential run on Node 24.11 (Windows): 551 of 551 Vitest tests and 14 of 14 Chromium scenarios with one worker.
- **Provider requests:** 0 Gemini, 0 Tavily, 0 Groq. The `6c-01` allocation stays closed.
- **Evidence:** the frozen fixtures, first-run results and earlier evaluations are unchanged. New results are in `reviews/phase-6c/`. They record commit `fc1e5d9` because they ran just before this correction was committed.
- **Git:** this is a separate commit on top of the live evidence commit `fc1e5d9`. Neither is pushed, so hosted CI has not run on them.

`reproduce-entity-name.mjs` runs the current code, so it now shows the corrected results. To see the defect, run it at `fc1e5d9`.
