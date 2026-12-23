# Live usage

| Stage | Gemini attempts | Tavily credits | Groq attempts |
|---|---:|---:|---:|
| Phase 0 | 20 / 24 | 2 / 5 | 0 / 0 |
| Phase 1 verification | 2 / 10 | 0 / 0 | 0 / 0 |
| Phase 2 development | 0 | 0 | 0 |
| Phase 2 one-shot live smoke | 2 / 2 | 1 / 1 | 0 / 0 |
| Phase 2 separately authorized retest | 1 / 2 | 0 / 1 | 0 / 0 |
| Phase 3 offline | 0 | 0 | 0 |
| Phase 2 post-reset managed run | 1 / 2 | 0 / 1 | 0 / 0 |
| Phase 2 post-reset native run | 1 / 2 | 0 / 1 | 0 / 0 |
| Phase 2 extended-deadline diagnostic | 2 / 2 | 1 / 1 | 0 / 0 |
| Phase 2 refined-evidence standard run | 1 / 2 | 0 / 1 | 0 / 0 |
| Phase 2 alternate-model diagnostic | 1 / 2 | 0 / 1 | 0 / 0 |
| Phase 2 run 08 | 2 / 2 | 1 / 1 | 0 / 0 |
| Phase 5A offline | 0 | 0 | 0 |
| Phase 5A live evaluation, run 5a-01 | 8 / 11 | 3 / 6 | 0 / 0 |
| Phase 6A and 6B offline | 0 | 0 | 0 |
| Phase 6C live comparison, run 6c-01 | 7 / 9 | 3 / 9 | 0 / 0 |
| **Cumulative** | **48** | **11** | **0** |

Phase 0 used the qualification ledger. Phase 1 counts come from persisted attempt rows in the isolated live browser verification database.

The original Phase 2 allocation is exhausted. The Flash Lite turn used one search round, with zero retries and zero fallback attempts. All three HTTP requests returned 200. The application completed the turn with an evidence limitation and the smoke failed its sourced-answer checks. The original ignored receipts remain in `tmp/phase2-live-smoke/`. The investigation used offline mocks.

The retest ended at the Gemini first-byte deadline before search dispatch. Its separate, immutable run evidence is at `tmp/phase2-live-smoke-02/`. All allocations are closed, including unused capacity. Phase 3 used offline deterministic providers.

The post-reset managed run ended at the Gemini first-byte deadline. Its separate receipt is at `tmp/phase2-live-smoke-03/`. The local transport journal recorded one dispatch, without an HTTP response or provider-side billing confirmation. Tavily was not called.

The post-reset native run also ended at the Gemini first-byte deadline. Its separate receipt is at `tmp/phase2-live-smoke-04/`. The journal recorded one dispatch with no HTTP response or provider-side billing confirmation. Tavily was not called. Cumulative Gemini counts include local dispatches.

The extended-deadline diagnostic reached both providers and completed the application turn. The evidence gate withheld the draft and no citation was persisted. The separate receipt is at `tmp/phase2-live-smoke-05/`.

The standard Flash Lite run and the extended-deadline Gemini 3.6 Flash run each received HTTP 503 before search. Their receipts are in `tmp/phase2-live-smoke-06/` and `tmp/phase2-live-smoke-07/`. Both one-shot runs are closed. The follow-up engineering and verification used zero live provider calls.

Run 08 used the full two Gemini requests and one Tavily Basic credit. All three requests returned HTTP 200. The application withheld the latest-release claim because its cited passage was a file listing. The allocation is closed and the receipt remains in `tmp/phase2-live-smoke-08/`.

The Phase 5A evaluation ran its four stages once each with no retry or fallback. All 11 requests returned HTTP 200. Results are in `eval/results/phase-5a-live.json` and the receipts are in `tmp/live-evaluation/5a-01/`. The allocation is closed, including the unused 3 Gemini requests and 3 Tavily credits.

The Phase 6C comparison check ran its three stages once each. One Gemini request returned HTTP 503 and was retried. It counts towards the total. Results are in `eval/results/phase-6c-live.json` and the receipts are in `tmp/live-comparison/6c-01/`. The allocation is closed, including the unused 2 Gemini requests and 6 Tavily credits.
