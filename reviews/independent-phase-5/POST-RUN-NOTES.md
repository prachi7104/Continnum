# Notes added after the first run

These notes qualify the results. They do not change a frozen case, an expected result, a hash or `FIRST-RUN-RESULTS.json`.

## Corrected expectations

None. No expected result was changed after the run.

## B12 is insufficiently exercised

- **Recorded first-run result:** pass. It is preserved.
- **Intended test:** the answer gives the Pro price for the Starter plan, so the table column check should withhold it.
- **What happened:** the table row was dropped before validation (F-04, the same cause as B13). The citation "$30 per month" did not resolve, so the sentence was withheld for that reason. The column check was never reached.
- **How to read it:** B12 is not evidence that wrong columns are detected. Without it, 94 of the other 97 contract cases passed. This is a derived figure. The recorded first-run score stays 95 of 98.
- **Follow-up:** repeat the case after F-04 is fixed, and confirm that the citation resolves before judging the result.

## Paraphrase score: 7 of 12 and 6 of 12

Both numbers are correct. They come from two steps of the same probe, recorded in [alias-ablation.results.json](probes/alias-ablation.results.json). An earlier progress report quoted the first step and the final review quoted the second.

| Version tested | Found | Newly missed |
|---|---:|---|
| As shipped | 10 of 12 | P05 and P07 were already missed |
| Without the five word aliases | 7 of 12 | P01, P04, P09 |
| Also without the "rent price" rewrite | 6 of 12 | P15 |

The aliases are `llm`, `bandwidth`, `costs`, `charges` and `flat` (`server/src/memory/retrieve.ts:75-78`). The rewrite is a separate rule (`retrieve.ts:38`). False memories stayed at zero in all three versions.

The test used a temporary copy. Production code was not changed.

## Order of events

The fixture hashes and freeze time were recorded on the local computer before the run. They were not committed to Git or timestamped by anyone else first. The cases, hashes and results enter Git in the same commit, so **Git history cannot prove that the cases came before the run or before the code was read**. The commit only fixes their content from that point on.
