// Runs the recorded model output and retained passages of live run 6c-01 through the current code. It sends nothing and is not a live result.
// Usage (from the repository root): node --no-warnings --import tsx reviews/phase-6c/replay-recorded.mjs <new-output.json>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { criteria, plan as livePlan } from '../../scripts/live-comparison.ts';
import { buildComparison, planRecheck } from '../../server/src/engine/reverify.ts';
import { recheckIntent } from '../../server/src/memory/recheck.ts';
import { observe } from '../../server/src/validate/observe.ts';
import { verdictLabel } from '../../shared/comparison.ts';

globalThis.fetch = () => { throw new Error('The replay must not use the network.'); };
const [out] = process.argv.slice(2);
if (!out || existsSync(out)) throw new Error('Give a new output path.');
const live = JSON.parse(readFileSync('eval/results/phase-6c-live.json', 'utf8'));
const stages = live.stages.map((recorded) => {
  const { question, baseline } = livePlan.stages[recorded.stage];
  const evidence = recorded.retainedEvidence;
  const realNow = evidence[0].retrievedAt;
  // The model called the earlier answer H1, so the replay gives it that id.
  const answer = { messageId: '1', conversationId: 'c', workspace: 'live', title: baseline.question, question: baseline.question, status: 'complete', origin: 'real', logicalAt: baseline.at, recordedAt: baseline.at,
    content: baseline.sentences.map(({ text, refs }) => text + (refs.length ? ' [' + refs.join(', ') + ']' : '')).join('\n\n'), evidence: baseline.sources.map((source) => ({ ...source, origin: 'real' })) };
  const items = JSON.parse(recorded.modelOutput.text).elements.map((item) => ({ ...item, modelVerdict: null }));
  const view = buildComparison(planRecheck([answer], question, recheckIntent(question)), { items, evidence, realNow });
  const proposals = items.flatMap((item) => item.nowObservations.map((side) => {
    const [ref, row] = side.cites[0].split('.');
    const source = evidence.find((one) => one.ref === ref);
    const result = observe(side, { ref: side.cites[0], text: source.sentences[row - 1], title: source.title, entity: source.entity, retrievedAt: source.retrievedAt, publishedAt: source.publishedAt }, { entity: item.entity, attribute: item.attribute, others: [], asOf: source.retrievedAt });
    const before = recorded.proposals.find((one) => one.cite === side.cites[0] && one.attribute === item.attribute);
    return { attribute: item.attribute, cite: side.cites[0], url: source.url, live: before.result, now: 'rejected' in result ? result.rejected : 'accepted' };
  }));
  return { stage: recorded.stage, liveVerdict: recorded.runnerVerdict, checksOnReplay: criteria[recorded.stage]({ view, sources: evidence, text: view.rows.map(({ statement }) => statement).join(' '), expectedPrice: 25 }), headline: view.headline, coverage: view.coverage, proposals,
    rows: view.rows.map((row) => ({ entity: row.entity, attribute: row.attribute, label: verdictLabel(row), verdict: row.verdict, basis: row.basis, intervalMinutes: row.intervalMinutes, reasons: row.reasons, statement: row.statement,
      now: row.now.map(({ value, refs }) => ({ value: value.raw, refs, sites: [...new Set(refs.map((ref) => evidence.find((one) => one.ref === ref.split('.')[0]).domain))] })) })) };
});
writeFileSync(out, JSON.stringify({ note: 'Offline replay of recorded live data through corrected code. The recorded live verdicts stand. No provider was called.', liveCommit: live.commit, stages }, null, 1) + '\n');
for (const stage of stages) console.log(stage.stage, '| live:', stage.liveVerdict, '|', JSON.stringify(stage.checksOnReplay.map(({ name, result, detail }) => name + ' ' + result + ' ' + detail)), '\n', JSON.stringify(stage.rows, null, 1), '\n', stage.proposals.map((p) => [p.attribute, p.cite, p.live, '->', p.now].join(' ')).join('\n '));
