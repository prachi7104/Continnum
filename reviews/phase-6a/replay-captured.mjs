// Replays the search results captured by live run 5a-01 through the corrected code, and rehearses the proposed live stages on them.
// It sends no request. The receipts are local and ignored by Git, so only results are written, never page text.
// Usage: node --no-warnings --import tsx reviews/phase-6a/replay-captured.mjs <output.json>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { releaseAnswer } from '../../server/src/evidence/release.ts';
import { limitationFor } from '../../server/src/evidence/limitation.ts';
import { selectSources } from '../../server/src/evidence/sources.ts';
import { buildComparison, comparisonPrompt, planRecheck, searchPrompt } from '../../server/src/engine/reverify.ts';
import { recheckIntent } from '../../server/src/memory/recheck.ts';
import { verdictLabel } from '../../shared/comparison.ts';

globalThis.fetch = () => { throw new Error('The replay must not use the network.'); };
const [out] = process.argv.slice(2);
if (!out || existsSync(out)) throw new Error('Give a new output path.');
const receipt = (stage) => JSON.parse(readFileSync('tmp/live-evaluation/5a-01/' + stage + '/result.json', 'utf8'));
const hitsOf = (run) => run.searches.flatMap(({ query, hits }) => hits.map((hit) => ({ ...hit, query, entity: run.events.find(({ type }) => type === 'search.started').entity })));

const research = ['fact', 'pricing', 'insufficient'].map((stage) => {
  const run = receipt(stage);
  const hits = hitsOf(run);
  const sources = selectSources(hits, [hits[0].entity], run.question);
  const before = run.events.filter(({ type }) => type === 'sources').flatMap((event) => event.sources);
  const answer = releaseAnswer(run.drafts.at(-1).text, sources);
  return { stage, sources: sources.length, sameEvidenceAsRecorded: JSON.stringify(sources.map(({ sentences }) => sentences)) === JSON.stringify(before.map(({ sentences }) => sentences)),
    released: answer.sentences.map(({ text, refs, support }) => ({ text, refs, support })), withheld: answer.withheld, limitation: limitationFor(run.question, answer.sentences, [], sources)?.kind ?? null };
});

const side = (value, cites) => ({ value, numericClaim: null, currency: null, unit: null, period: null, variant: null, region: null, conditions: [], cites });
function rehearse({ stage, title, answer, evidence = [], recordedAt, text, hits, realNow, propose }) {
  const intent = recheckIntent(text);
  const plan = planRecheck([{ messageId: 'baseline', conversationId: 'c', workspace: 'live', title, question: title, content: answer, status: 'complete', origin: 'real', logicalAt: recordedAt, recordedAt, evidence }], text, intent);
  const sources = selectSources(hits, [hits[0].entity], plan.claims.map((claim) => claim.text).join(' '));
  const passages = sources.flatMap((source) => source.sentences.map((sentence, i) => ({ ref: source.ref + '.' + (i + 1), sentence, domain: source.domain })));
  const view = buildComparison(plan, { items: propose(plan, passages), evidence: sources, realNow });
  return { stage, recognisedAsRecheck: Boolean(intent), promptCharacters: { search: searchPrompt(plan).length, comparison: comparisonPrompt(plan).length }, headline: view.headline, coverage: view.coverage, invalidItems: view.invalidItems,
    rows: view.rows.map((row) => ({ entity: row.entity, attribute: row.attribute, label: verdictLabel(row), verdict: row.verdict, basis: row.basis, intervalMinutes: row.intervalMinutes, reasons: row.reasons, now: row.now.map(({ value, refs }) => ({ value: value.raw, refs })) })) };
}
const find = (passages, pattern) => passages.find(({ sentence }) => pattern.test(sentence));
const item = (plan, entity, attribute, index, values) => ({ entity, attribute, baselineRefs: [plan.claims[index].id], then: null, nowObservations: values });

const fact = receipt('fact');
const factSources = fact.events.filter(({ type }) => type === 'sources').flatMap((event) => event.sources).map((source) => ({ ...source, origin: 'real' }));
const pricing = receipt('pricing');
const invented = receipt('insufficient');
const stages = [
  rehearse({ stage: 'A: evidence-backed SQLite fact', title: fact.question, answer: 'The default setting for SQLITE_MAX_COLUMN is 2000. [E1.1]', evidence: factSources, recordedAt: factSources[0].retrievedAt,
    text: 'Is what you told me about SQLITE_MAX_COLUMN still correct?', hits: hitsOf(fact), realNow: '2026-12-23T12:00:00.000Z',
    propose: (plan, passages) => { const hit = find(passages.filter(({ domain }) => /sqlite\.org$/.test(domain)), /2000/); return [item(plan, 'SQLITE_MAX_COLUMN', 'default setting', 0, hit ? [side('2000', [hit.ref])] : [])]; } }),
  rehearse({ stage: 'B: claim-only Supabase price, wrong on purpose', title: 'Supabase plans', answer: 'The Supabase Pro plan costs from $20 a month. The Supabase Pro plan includes 8 GB of disk.', recordedAt: '2026-12-20T09:00:00.000Z',
    text: 'Have the Supabase facts you gave me changed?', hits: hitsOf(pricing), realNow: '2026-12-23T12:00:00.000Z',
    propose: (plan, passages) => { const price = find(passages, /Pro.*from \$25/); const disk = find(passages, /8 GB disk/); return [item(plan, 'Supabase', 'price', 0, price ? [side('from $25/month', [price.ref])] : []), item(plan, 'Supabase', 'disk', 1, disk ? [side('8 GB', [disk.ref])] : [])]; } }),
  rehearse({ stage: 'C: invented product', title: 'Veltrane Ledger plans', answer: 'The Veltrane Ledger Pro plan costs $19 per month.', recordedAt: '2026-12-20T09:00:00.000Z',
    text: 'Is the Veltrane Ledger price you told me still right?', hits: hitsOf(invented), realNow: '2026-12-23T12:00:00.000Z',
    // The worst case: the model offers a price that belongs to another product.
    propose: (plan, passages) => { const other = find(passages, /\$\d/); return [item(plan, 'Veltrane Ledger', 'price', 0, other ? [side(/\$\d+(?:\/month)?/.exec(other.sentence)[0], [other.ref])] : [])]; } }),
];
const result = { note: 'Offline replay of captured results from live run 5a-01. The comparison proposals are written by hand in place of a model. No provider was called.', research, stages };
writeFileSync(out, JSON.stringify(result, null, 1) + '\n');
console.log(JSON.stringify(result, null, 1));
