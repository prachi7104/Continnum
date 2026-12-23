# Phase 6C evaluation method

This is a proposal. Nothing in it has been run, and it reserves no credits. Part 1 is ready to run once authorized. Part 2 needs its own budget decision.

## Part 1: comparison check

Three questions show whether the path works with real providers. They cannot give an accuracy rate.

**Limits:** at most 9 Gemini requests, 9 Tavily credits and 0 Groq requests in total. Each stage may use 3 and 3. Failed requests count. Each turn keeps the 30-second limit.

| Stage | Earlier side | What it tests |
|---|---|---|
| `sqlite` | The real answer, passage and retrieval time from run `5a-01` | A sourced fact that should be unchanged |
| `supabase` | Written for the check: a wrong price and a correct disk size, without sources | "Differs from earlier answer", without claiming a real change |
| `invented` | Written for the check: a price for a product that does not exist | Leaving a fact unconfirmed |

Each check ends as one of four results:

| Result | Meaning |
|---|---|
| pass | The agreed outcome |
| acceptable | An agreed alternative, such as two official pages that disagree |
| inconclusive | Safe, but it does not show what the stage was meant to show |
| fail | A wrong result, or the path did not work |

A stage takes its worst result. The agreed outcomes are in [the Phase 6A report](PHASE-6A-REMEDIATION.md#5-proposed-live-comparison-check). The code that applies them is `criteria` in `scripts/live-comparison.ts`.

### Commands

First open the official [Supabase pricing page](https://supabase.com/pricing) and the [SQLite limits page](https://www.sqlite.org/limits.html). If Supabase Pro no longer costs $25, add the new price to the end of the `prepare` command. If the disk size is no longer 8 GB, or the SQLite default is no longer 2000, stop: the expected outcomes no longer hold.

The working tree must be clean. This command is offline and reserves the allocation for the current commit:

```powershell
node --no-warnings --import tsx scripts/live-comparison.ts prepare 6c-01
```

This is the owner's authorization. It applies only to this run and this window:

```powershell
$env:CONTINUUM_LIVE_AUTHORIZATION = 'I authorize 6c-01: 9 Gemini, 9 Tavily, 0 Groq'
```

Each of these commands sends live requests. Read the result of one before starting the next:

```powershell
node --no-warnings --env-file=.env --import tsx scripts/live-comparison.ts sqlite 6c-01
```

```powershell
node --no-warnings --env-file=.env --import tsx scripts/live-comparison.ts supabase 6c-01
```

```powershell
node --no-warnings --env-file=.env --import tsx scripts/live-comparison.ts invented 6c-01
```

Results are saved in `tmp/live-comparison/6c-01/`. A stage never runs twice. The run stops by itself if a turn fails or the structured output cannot be read. Do not change code between stages: the runner refuses if the commit changes.

## Part 2: comparison with a simpler agent

**Question:** do Continuum's checks give more reliable answers than the same model with the same search results?

**Systems**

| System | Search | Memory | Checks |
|---|---|---|---|
| Continuum | Tavily | Stored answers and sources | All |
| Baseline | The same results | The same earlier answer as plain text | None |

Both use the same model, prompt date and time limit. The baseline reads the search results that Continuum saved, so it costs one Gemini request per question and no search credits. Differences then come from the checks and not from different search results.

**Questions:** about 24, written and frozen before any run, with expected values read from official pages on the same day.

| Group | Count |
|---|---|
| Unchanged facts | 6 |
| Changed facts, where a dated official source shows both values | 6 |
| Wrong earlier statements | 4 |
| Similar but not comparable, such as monthly and annual prices | 4 |
| No reliable answer | 4 |

Somebody other than the author of the code should write or check the questions. Without that, the result is a development measurement and not an independent one.

**Measures**, each reported as a count over its total:

- wrong claims presented as sourced: the main measure;
- correct verdicts;
- citations that contain the stated value;
- unnecessary refusals;
- false claims that something changed;
- time and requests per question.

Two people, or one person twice on different days, grade the answers without knowing which system wrote them. With 24 questions a small difference means little, so report every disagreement and do not report a percentage improvement.

**Estimated size:** Continuum needs about 2 Gemini requests and 1 to 3 credits per question, and the baseline needs 1 request. That is about 72 Gemini requests and up to 72 credits before retries. This is an estimate and not an allocation. Check it against the free limits and run it over several days if needed.

**Order:** finish part 1 first. If it fails, correct the problem before spending anything on part 2.
