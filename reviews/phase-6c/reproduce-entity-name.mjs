// Reproduces, offline, why live run 6c-01 rejected the official Supabase pages. It changes nothing and sends nothing.
// Usage (from the repository root): node --no-warnings --import tsx reviews/phase-6c/reproduce-entity-name.mjs
import { readFileSync } from 'node:fs';
import { compareClaims } from '../../server/src/validate/compare.ts';

const { retainedEvidence: evidence, modelOutput } = JSON.parse(readFileSync('eval/results/phase-6c-live.json', 'utf8')).stages.find(({ stage }) => stage === 'supabase');
const recorded = JSON.parse(modelOutput.text).elements;
const at = '2026-12-22T09:00:00.000Z';
const answer = { messageId: 'a', conversationId: 'c', workspace: 'live', question: 'What does Supabase Pro cost and how much disk does it include?', content: 'Supabase Pro costs $20 per month.\n\nSupabase Pro includes 8 GB of disk.', status: 'complete', origin: 'real', logicalAt: at, recordedAt: at, evidence: [] };
function price(entity, sources, elements) {
  const items = elements.map((item, index) => ({ ...item, entity, baselineRefs: ['Ha.' + (index + 1)], modelVerdict: null }));
  const [row] = compareClaims({ answers: [answer], items, evidence: sources, realNow: evidence[0].retrievedAt }).rows;
  return row.verdict + ' | ' + (row.now.map(({ value, refs }) => value.raw + ' from ' + refs.join(', ')).join('; ') || 'no value');
}
const staleSource = evidence.map((source) => source.ref === 'E4' ? { ...source, sentences: source.sentences.map((text) => text.replace('$25', '$20')) } : source);
const staleOutput = recorded.map((item) => ({ ...item, nowObservations: item.nowObservations.map((side) => side.cites[0] === 'E4.2' && item.attribute === 'cost' ? { ...side, value: 'from $20 a month', numericClaim: 20 } : side) }));
const cases = [
  ['Recorded live data', evidence, recorded],
  ['Synthetic: without the third-party page', evidence.filter(({ ref }) => ref !== 'E4'), recorded],
  ['Synthetic: the third-party page still says $20', staleSource, staleOutput],
];
for (const [name, sources, elements] of cases) {
  console.log(name);
  // The model used the first name. The second shows what the same pages support when only the company is named.
  for (const entity of ['Supabase Pro', 'Supabase']) console.log('  ' + entity.padEnd(13) + price(entity, sources, elements));
}
