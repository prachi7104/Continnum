// Runs the frozen independent cases through the real HTTP application with scripted providers. Makes no network request.
// Usage: node --no-warnings --import tsx reviews/independent-phase-5/scripts/run-evaluation.mjs <fixtures dir> <output.json>
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../../server/src/api/routes.ts';
import { LogicalClock, monotonic } from '../../../server/src/clock.ts';
import { Repo } from '../../../server/src/db/repo.ts';
import { ModelFailure } from '../../../server/src/llm/provider.ts';
import { SearchFailure } from '../../../server/src/search/provider.ts';
import { eventSchema } from '../../../shared/events.ts';
import { labDemoQuestion } from '../../../shared/comparison.ts';

const [fixtures, output] = process.argv.slice(2);
globalThis.fetch = () => { throw new Error('The evaluation must not use the network.'); };
const sha = (text) => createHash('sha256').update(text).digest('hex');
const hashes = {};
for (const line of readFileSync(join(fixtures, 'PRE-RUN-SHA256SUMS'), 'utf8').trim().split('\n')) {
  const [expected, file] = line.trim().split(/\s+/);
  const name = file.split('/').at(-1);
  if (sha(readFileSync(join(fixtures, name))) !== expected) throw new Error('Frozen fixture changed: ' + name);
  hashes[name] = expected;
}
const load = (name) => JSON.parse(readFileSync(join(fixtures, name + '.json'), 'utf8'));
const dirs = [];
const open = [];

function world(now, { deadlineMs = 30_000, dir = mkdtempSync(join(tmpdir(), 'continuum-audit-')) } = {}) {
  dirs.push(dir);
  const time = { now };
  const wall = { nowIso: () => time.now };
  const repo = new Repo(dir, false, wall);
  const calls = { model: 0, search: 0, prompts: [], unresolved: [] };
  const script = { model: null, search: null };
  const model = {
    name: 'scripted', models: ['scripted'], acceptsOmittedTools: () => true,
    async *generate(input, signal) { calls.model++; calls.prompts.push(input.system); yield await (script.generate?.(input, signal) ?? 'Scripted chat.'); },
    async *research(input, signal) { calls.model++; calls.prompts.push(input.system); yield* script.model(input, signal); },
  };
  const search = { name: 'scripted', async search(query, signal) {
    calls.search++;
    const hits = await script.search(query, signal, calls.search);
    return hits.map((hit, i) => ({ title: 'Page', score: 1 - i / 100, publishedAt: null, retrievedAt: time.now, ...hit }));
  } };
  const logical = new LogicalClock(repo, wall);
  const app = createApp({ repo, model, search, wall, logical, monotonic, deadlineMs, retryDelayMs: 1, fakeMode: false, hasGeminiKey: true, hasTavilyKey: true, labEnabled: true });
  const w = { dir, repo, app, calls, script, time, logical, closed: false };
  w.close = () => { if (!w.closed) { w.closed = true; repo.close(); } };
  open.push(w);
  return w;
}

function seed(w, { at, q, a, status = 'complete', workspace = 'live', evidence, tz = 'Asia/Kolkata' }) {
  const conversationId = w.repo.create(workspace, at);
  const admitted = w.repo.admit({ conversationId, clientTurnId: 'seed', text: q, tz, route: 'research', logicalNow: new Date(at), realNow: at });
  if (admitted.kind !== 'admitted') throw new Error('seed ' + admitted.kind);
  w.repo.append(admitted.turn, a);
  if (evidence) w.repo.saveEvidence(admitted.turn, [{ ref: 'E1', url: 'https://history.example/page', title: 'Harborbase archive', domain: 'history.example', domainMatch: 'none',
    entity: 'Harborbase', query: 'q', sentences: evidence.sentences, retrievedAt: evidence.retrievedAt, publishedAt: null }], 'scripted');
  w.repo.finish(admitted.turn, status === 'complete' ? 'COMPLETED' : 'CANCELLED', status,
    { generations: 2, attempts: 2, modelUsed: 'scripted', route: 'research', tFirstProgressMs: 0, tFirstAnswerTextMs: 1, tTotalMs: 2 });
  return { conversationId, messageId: admitted.turn.userMessageId, answerId: admitted.turn.assistantMessageId };
}

const post = (w, path, body, signal) => w.app.request(new Request('http://127.0.0.1' + path, { method: 'POST', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }));
async function ask(w, text, { conversationId, workspace = 'live', tz = 'Asia/Kolkata', selection, clientTurnId = 'turn-' + Math.random(), onEvent } = {}) {
  conversationId ??= (await (await post(w, '/api/conversations', { workspace })).json()).id;
  const before = { model: w.calls.model, search: w.calls.search };
  const abort = new AbortController();
  const response = await post(w, `/api/conversations/${conversationId}/turns`, { text, tz, clientTurnId, ...(selection ? { selection } : {}) }, abort.signal);
  const events = [];
  if (response.headers.get('content-type')?.includes('event-stream')) {
    let buffer = '';
    const decoder = new TextDecoder();
    try {
      for await (const chunk of response.body) {
        buffer += decoder.decode(chunk, { stream: true });
        for (let at; (at = buffer.indexOf('\n\n')) >= 0; buffer = buffer.slice(at + 2)) {
          const data = buffer.slice(0, at).split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('');
          if (data) { events.push(eventSchema.parse(JSON.parse(data))); onEvent?.(events.at(-1), abort); }
        }
      }
    } catch (error) { if (!abort.signal.aborted) throw error; }
  }
  const body = events.length ? undefined : await response.json().catch(() => undefined);
  if (abort.signal.aborted) await new Promise((r) => setTimeout(r, 50));
  const detail = await (await w.app.request('http://127.0.0.1/api/conversations/' + conversationId)).json();
  const saved = detail.messages?.at(-1);
  const of = (type) => events.filter((event) => event.type === type);
  return { conversationId, clientTurnId, status: response.status, body, events, saved, detail, text: saved?.content ?? '',
    route: saved?.stats?.route ?? of('turn.started')[0]?.route, memory: of('memory')[0], comparison: of('comparison')[0]?.comparison, error: of('turn.error')[0]?.code,
    clarify: of('clarify')[0], sentences: of('answer.sentence'), modelCalls: w.calls.model - before.model, searchCalls: w.calls.search - before.search };
}

// Finds the reference that production gave to a passage, by reading the prompt a real model would read.
function refs(system) {
  const plain = system.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const evidence = [...plain.matchAll(/^(E\d+\.\d+) ([\s\S]*?)(?=\n(?:E\d+\.\d+ |<\/untrusted_source>))/gm)].map(([, ref, text]) => ({ ref, text }));
  const history = [...plain.matchAll(/^(H\d+\.\d+) (.*)$/gm)].map(([, ref, text]) => ({ ref, text }));
  return { evidence, history };
}
function resolver(system, calls) {
  const { evidence, history } = refs(system);
  return (cite) => {
    if (cite.startsWith('H:')) return history[Number(cite.slice(2)) - 1]?.ref ?? 'H1.1';
    const [snippet, nth = '1'] = cite.split('#');
    const hit = evidence.filter(({ text }) => text.includes(snippet))[Number(nth) - 1];
    if (!hit) calls.unresolved.push(cite);
    return hit?.ref ?? 'E99.1';
  };
}
const toolStep = (entities) => {
  const calls = entities.map((entity, i) => ({ id: 'call-' + i, entity, query: entity + ' current facts' }));
  return { calls, messages: [{ role: 'assistant', content: calls.map(({ id, entity, query }) => ({ type: 'tool-call', toolCallId: id, toolName: 'web_search', input: { entity, query } })) }] };
};
const searched = (input) => input.messages.some(({ role }) => role === 'tool');
const nothing = (w) => {
  w.script.search = () => [];
  w.script.model = async function* (input) {
    if (input.output) { yield '{"elements":[]}'; yield { calls: [], messages: [] }; return; }
    if (input.mode === 'required') { yield toolStep(['Subject']); return; }
    yield 'Scripted explanation without values.'; yield { calls: [], messages: [] };
  };
};
function comparisonScript(w, c, raw) {
  const entities = [...new Set((c.items ?? []).map(({ entity }) => entity))];
  if (!entities.length) entities.push('Harborbase');
  w.script.search = (query, _signal, call) => c.sources.filter(({ title, content }) => {
    const own = entities.filter((entity) => (title + ' ' + content).includes(entity.split(' ')[0]));
    return own.length ? own.some((entity) => query.includes(entity.split(' ')[0])) : call === 1;
  });
  w.script.model = async function* (input) {
    if (!input.output) { yield toolStep(entities); return; }
    const ref = resolver(input.system, w.calls);
    const side = (value) => value && { ...value, cites: value.cites.map(ref) };
    const items = c.items.map((item) => ({ ...item, baselineRefs: item.baselineRefs.map(ref), then: side(item.then), nowObservations: item.nowObservations.map(side) }));
    yield raw ? raw(items) : JSON.stringify({ elements: items });
    yield { calls: [], messages: [] };
  };
}

const results = [];
function record(set, c, checks, observed) {
  const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
  results.push({ id: c.id, set, topic: c.topic, kind: c.kind, spec: c.spec, pass: !failed.length, failed, expected: c.expect, observed });
}
async function guarded(set, c, run) {
  try { await run(); } catch (error) {
    results.push({ id: c.id, set, topic: c.topic, kind: c.kind, spec: c.spec, pass: false, failed: ['unhandled error'], expected: c.expect, observed: { error: String(error?.stack ?? error).slice(0, 600) } });
  }
}
const view = (r) => ({ route: r.route, state: r.memory?.state ?? 'NOT_REQUESTED', error: r.error, modelCalls: r.modelCalls, searchCalls: r.searchCalls, text: r.text.slice(0, 900) });

async function memoryCases() {
  const { corpus, cases } = load('a-memory');
  for (const c of cases) await guarded('A', c, async () => {
    const w = world(c.now);
    if (c.workspace === 'lab') w.repo.setLabStart('2026-12-01T00:00:00.000Z', c.now);
    const byMessage = new Map();
    for (const entry of [...corpus].sort((a, b) => a.at.localeCompare(b.at))) byMessage.set(seed(w, entry).messageId, entry.id);
    if (c.workspace === 'lab') w.repo.advanceLab(c.now, c.now, c.now);
    nothing(w);
    for (const text of c.before ?? []) await ask(w, text, { tz: c.tz, workspace: c.workspace });
    if (c.before) w.time.now = new Date(Date.parse(c.now) + 60_000).toISOString();
    const r = await ask(w, c.q, { tz: c.tz, workspace: c.workspace });
    const e = c.expect;
    const ids = (r.memory?.episodes ?? []).map(({ messageId }) => byMessage.get(messageId) ?? 'other');
    const state = r.memory?.state ?? 'NOT_REQUESTED';
    const questions = corpus.filter(({ q }) => r.text.replace(/\\/g, '').includes(q)).map(({ id }) => id);
    const checks = [['no unhandled error', r.status === 200 && r.error !== 'INTERNAL']];
    if (e.stateIn) checks.push(['state', e.stateIn.includes(state)]);
    if (e.stateNotIn) checks.push(['state excluded', !e.stateNotIn.includes(state)]);
    if (e.ids) checks.push(['episodes', JSON.stringify([...ids].sort()) === JSON.stringify([...e.ids].sort())]);
    if (e.idsInclude) checks.push(['episodes include', e.idsInclude.every((id) => ids.includes(id))]);
    if (e.modelCalls !== null) checks.push(['model calls', r.modelCalls === e.modelCalls]);
    if (e.searchCalls !== null) checks.push(['search calls', r.searchCalls === e.searchCalls]);
    for (const text of e.textIncludes ?? []) checks.push(['text includes ' + text, r.text.toLowerCase().includes(text)]);
    for (const text of e.textExcludes ?? []) checks.push(['text excludes ' + text, !r.text.includes(text)]);
    if (e.textExcludesQuestions) checks.push(['no recalled question', !questions.length]);
    if (e.clarify) checks.push(['clarification', Boolean(r.clarify)]);
    if (e.noThenValue) checks.push(['no earlier value', !r.comparison?.rows.some(({ then }) => then)]);
    record('A', c, checks, { ...view(r), episodes: ids, falseMemory: Boolean(e.ids && ids.some((id) => !e.ids.includes(id))) });
    w.close();
  });
}

async function groundingCases() {
  for (const c of load('b-grounding').cases) await guarded('B', c, async () => {
    const w = world('2026-12-16T04:30:00.000Z');
    w.script.search = () => c.sources;
    w.script.model = async function* (input) {
      if (!searched(input)) { yield toolStep(['Harborbase']); return; }
      const ref = resolver(input.system, w.calls);
      yield c.answer.map(({ text, cites, rawCites }) => {
        const list = rawCites ?? cites.map(ref);
        return list.length ? text.replace(/\.$/, '') + ' [' + list.join(', ') + '].' : text;
      }).join(' ');
      yield { calls: [], messages: [] };
    };
    const r = await ask(w, c.q);
    const support = c.answer.map(({ text }) => r.sentences.find((event) => event.text === text)?.support ?? 'withheld');
    const e = c.expect;
    const checks = [['no unhandled error', r.status === 200 && !r.error]];
    e.sentences?.forEach((wanted, i) => checks.push([`sentence ${i + 1} ${wanted}`, wanted === 'not_sourced' ? support[i] !== 'sourced' : support[i] === wanted]));
    for (const text of e.textIncludes ?? []) checks.push(['text includes ' + text, r.text.includes(text)]);
    for (const text of e.promptExcludes ?? []) checks.push(['prompt excludes ' + text, !w.calls.prompts.some((prompt) => prompt.includes(text))]);
    record('B', c, checks, { ...view(r), support, unresolvedCitations: w.calls.unresolved, limitation: r.saved?.stats?.limitation });
    w.close();
  });
}

const rowView = ({ entity, attribute, verdict, basis, reasons, statement, then, now, intervalMinutes }) => ({ entity, attribute, verdict, basis, reasons, statement, intervalMinutes, then: then?.value.raw ?? null, now: now.map(({ value }) => value.raw) });
const same = (a, b) => a.toLowerCase().includes(b.toLowerCase());
async function comparisonCases() {
  const set = load('c-comparison');
  for (const c of set.cases) await guarded('C', c, async () => {
    const w = world(set.now);
    seed(w, { at: set.historyAt, q: c.historyQuestion, a: c.baseline, evidence: c.baselineEvidence });
    comparisonScript(w, c);
    const r = await ask(w, c.q, { tz: set.tz });
    const e = c.expect;
    const v = r.comparison;
    const rows = v?.rows ?? [];
    const text = rows.map(({ statement }) => statement).join(' ') + ' ' + r.text;
    const checks = [['no unhandled error', r.status === 200 && !r.error], ['comparison returned', rows.length > 0]];
    if (e.verdictIn) checks.push(['verdict', rows.length > 0 && rows.every(({ verdict }) => e.verdictIn.includes(verdict))]);
    if (e.verdictNotIn) checks.push(['verdict excluded', rows.every(({ verdict }) => !e.verdictNotIn.includes(verdict))]);
    if (e.basis) checks.push(['basis', rows.every(({ basis }) => basis === e.basis)]);
    if (e.rows) for (const [name, wanted] of Object.entries(e.rows)) {
      const own = rows.filter((row) => same([row.entity, row.then?.variant, ...row.now.map(({ variant }) => variant), row.statement, v.claims.find(({ id }) => id === row.claimId)?.text].join(' '), name));
      checks.push(['row ' + name, own.length > 0 && own.every(({ verdict }) => wanted.includes(verdict))]);
    }
    if (e.requested) checks.push(['requested count', v?.coverage.requested === e.requested]);
    if (e.rowCount) checks.push(['row count', rows.length === e.rowCount]);
    if (e.intervalMinutesMin) checks.push(['real interval', rows.every((row) => row.intervalMinutes >= e.intervalMinutesMin)]);
    if (e.disagreementsMin) checks.push(['disagreements', v?.verdictDisagreements >= e.disagreementsMin]);
    if (e.nowNumber) checks.push(['derived number', rows.every(({ now }) => now.every(({ value }) => value.number === e.nowNumber))]);
    if (e.reasonIncludes) checks.push(['reason ' + e.reasonIncludes, rows.some(({ reasons }) => reasons.some((reason) => reason.includes(e.reasonIncludes)))]);
    if (e.viewExcludesThenNumber) checks.push(['invented value absent', rows.every(({ then }) => then?.value.number !== e.viewExcludesThenNumber) && !text.includes('USD ' + e.viewExcludesThenNumber)]);
    for (const part of e.statementIncludes ?? []) checks.push(['statement includes ' + part, text.includes(part)]);
    for (const part of e.statementExcludes ?? []) checks.push(['statement excludes ' + part, !text.toLowerCase().includes(part)]);
    record('C', c, checks, { ...view(r), headline: v?.headline, coverage: v?.coverage, failure: v?.failure, rows: rows.map(rowView), unrequested: v?.unrequested.map(rowView), invalidItems: v?.invalidItems, unresolvedCitations: w.calls.unresolved });
    w.close();
  });
}

const M = { numericClaim: null, currency: 'USD', unit: null, period: 'month', variant: null, region: null, conditions: [] };
const standard = { sources: [{ url: 'https://now.example/page', title: 'Harborbase overview', content: 'Harborbase Pro costs USD 25 per month.' }],
  items: [{ entity: 'Harborbase Pro', attribute: 'price', baselineRefs: ['H:1'], then: { ...M, value: 'USD 20 per month', cites: ['H:1'] }, nowObservations: [{ ...M, value: 'USD 25 per month', cites: ['USD 25'] }], modelVerdict: 'changed', note: '' }] };
const question = 'Is your earlier answer about Harborbase still correct?';
async function flowCases() {
  const set = load('d-end-to-end');
  for (const c of set.cases) await guarded('D', c, async () => {
    const e = c.expect;
    let w = world(set.now, c.special === 'deadline' ? { deadlineMs: 700 } : {});
    let seeded;
    if (c.history && c.special !== 'labTime') seeded = seed(w, { at: set.historyAt, q: 'Tell me about Harborbase Pro', a: c.history });
    comparisonScript(w, standard);
    const compare = w.script.model;
    // Ordinary research needs an ordinary final answer.
    w.script.model = async function* (input) {
      if (!input.output && searched(input)) { yield 'Harborbase Pro costs USD 25 per month [E1.1].'; yield { calls: [], messages: [] }; return; }
      yield* compare(input);
    };
    const checks = [];
    let observed = {};
    if (c.asks) {
      const r = await ask(w, c.asks[0], { tz: set.tz, conversationId: c.sameConversation ? seeded.conversationId : undefined });
      const state = r.memory?.state ?? 'NOT_REQUESTED';
      checks.push(['no unhandled error', r.status === 200 && !r.error]);
      if (e.route) checks.push(['route', r.route === e.route]);
      if (e.noComparison) checks.push(['no comparison', !r.comparison]);
      if (e.stateIn) checks.push(['state', e.stateIn.includes(state)]);
      if (e.noThenValue) checks.push(['no earlier value', !r.comparison?.rows.some(({ then }) => then)]);
      if (e.modelCalls !== undefined) checks.push(['model calls', r.modelCalls === e.modelCalls]);
      if (e.searchCalls !== undefined) checks.push(['search calls', r.searchCalls === e.searchCalls]);
      if (e.searchCallsMin) checks.push(['searched', r.searchCalls >= e.searchCallsMin]);
      for (const text of e.textIncludes ?? []) checks.push(['text includes ' + text, r.text.includes(text)]);
      observed = { ...view(r), rows: r.comparison?.rows.map(rowView) };
    } else if (c.special === 'clarify') {
      const entries = [['2026-12-02T06:00:00.000Z', 'How do I renew my passport quickly?', 'Expedited passport service costs USD 60.'], ['2026-12-05T06:00:00.000Z', 'How long does passport renewal take at the post office?', 'Routine passport processing takes 6 weeks.']];
      for (const [at, q, a] of entries) seed(w, { at, q, a });
      const first = await ask(w, 'Is your earlier answer about my passport still correct?');
      const selection = first.clarify && { clarificationId: first.clarify.clarificationId, optionIndex: 1 };
      const second = selection && await ask(w, 'Second one', { conversationId: first.conversationId, selection });
      const reuse = selection && await ask(w, 'Second one', { conversationId: first.conversationId, selection });
      checks.push(['clarify', Boolean(first.clarify)], ['no model call', first.modelCalls === 0], ['selected baseline', second?.comparison?.baselines[0]?.question === first.clarify?.options[1].preview], ['reuse refused', reuse?.status === e.reuseStatus]);
      observed = { options: first.clarify?.options, second: second && view(second), baselines: second?.comparison?.baselines, reuse: reuse?.status };
    } else if (['malformed', 'truncated', 'searchFail', 'modelFail', 'deadline'].includes(c.special)) {
      if (c.special === 'malformed') comparisonScript(w, standard, () => 'Here is the comparison you wanted: price went up {oops');
      if (c.special === 'truncated') {
        const second = structuredClone(standard.items[0]);
        Object.assign(second, { entity: 'Harborbase Starter', baselineRefs: ['H:2'] });
        comparisonScript(w, { ...standard, items: [standard.items[0], second] }, (items) => { const text = JSON.stringify({ elements: items }); return text.slice(0, text.lastIndexOf('nowObservations')); });
      }
      if (c.special === 'searchFail') w.script.search = () => { throw new SearchFailure(432); };
      if (c.special === 'modelFail') w.script.model = async function* (input) { if (!input.output) { yield* compare(input); return; } throw new ModelFailure('http', 503); };
      if (c.special === 'deadline') w.script.model = async function* () { await new Promise(() => {}); yield ''; };
      const began = Date.now();
      const r = await ask(w, question);
      const rows = r.comparison?.rows ?? [];
      if (e.verdictIn) checks.push(['verdict', rows.length > 0 && rows.every(({ verdict }) => e.verdictIn.includes(verdict))]);
      if (e.failure) checks.push(['failure', r.comparison?.failure === e.failure]);
      if (e.stored) checks.push(['stored', JSON.stringify(r.saved?.comparison) === JSON.stringify(r.comparison) && Boolean(r.comparison)]);
      if (e.requested) checks.push(['requested', r.comparison?.coverage.requested === e.requested]);
      if (e.noUnreportedLoss) checks.push(['loss reported', Boolean(r.comparison?.failure) && rows.length === e.requested]);
      if (e.attemptsMax) checks.push(['attempts', r.saved?.stats?.attempts <= e.attemptsMax]);
      if (e.terminates) checks.push(['terminates', Date.now() - began < 5000 && r.saved?.status !== 'streaming']);
      if (e.nextTurnAdmitted) { const next = await ask(w, 'What did I ask on 14 December?', { conversationId: r.conversationId }); checks.push(['next turn', next.status === 200]); }
      observed = { ...view(r), saved: r.saved?.status, terminal: r.saved?.terminalCode, attempts: r.saved?.stats?.attempts, failure: r.comparison?.failure, coverage: r.comparison?.coverage, rows: rows.map(rowView) };
    } else if (c.special === 'cancel') {
      w.script.search = (_query, signal) => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)));
      const r = await ask(w, question, { onEvent: (event, abort) => { if (event.type === 'search.started') abort.abort(); } });
      const next = await ask(w, 'What did I ask on 14 December?', { conversationId: r.conversationId });
      checks.push(['cancelled', r.saved?.status === e.status], ['no comparison', !r.saved?.comparison], ['next turn', next.status === 200]);
      observed = { ...view(r), saved: r.saved?.status, terminal: r.saved?.terminalCode, next: next.status };
    } else if (c.special === 'duplicate') {
      const first = await ask(w, question, { clientTurnId: 'same' });
      const second = await ask(w, question, { clientTurnId: 'same', conversationId: first.conversationId });
      checks.push(['refused', second.status === e.secondStatus && second.body?.code === 'DUPLICATE_TURN'], ['no provider call', second.modelCalls + second.searchCalls === 0], ['two messages', second.detail.messages.length === 2]);
      observed = { first: view(first), second: second.status };
    } else if (c.special === 'reload' || c.special === 'restart') {
      const r = await ask(w, question);
      let saved = r.saved;
      if (c.special === 'restart') {
        w.close();
        w = world(set.now, { dir: w.dir });
        saved = (await (await w.app.request('http://127.0.0.1/api/conversations/' + r.conversationId)).json()).messages.at(-1);
      }
      const sources = r.events.find(({ type }) => type === 'sources')?.sources;
      checks.push(['comparison equal', Boolean(r.comparison) && JSON.stringify(saved.comparison) === JSON.stringify(r.comparison)], ['sources equal', JSON.stringify(sources.map(({ ref, url, sentences }) => [ref, url, sentences])) === JSON.stringify(saved.evidence.map(({ ref, url, sentences }) => [ref, url, sentences]))]);
      observed = { ...view(r), rows: r.comparison?.rows.map(rowView) };
    } else if (c.special === 'sample') {
      const loaded = await post(w, '/api/lab/sample', { tz: set.tz });
      const r = await ask(w, labDemoQuestion, { workspace: 'lab' });
      const live = await (await w.app.request('http://127.0.0.1/api/conversations?workspace=live')).json();
      const verdicts = new Set(r.comparison?.rows.map(({ verdict }) => verdict));
      checks.push(['loaded', loaded.status === 200], ['source', r.comparison?.source === e.source], ['no calls', r.modelCalls + r.searchCalls === 0], ['six verdicts', verdicts.size === 6], ['no URL', !JSON.stringify(r.comparison).includes('http')], ['live untouched', live.length === e.liveConversations]);
      observed = { ...view(r), verdicts: [...verdicts], live: live.length };
    } else if (c.special === 'labTime') {
      w.repo.setLabStart('2028-12-14T05:00:00.000Z', set.now);
      seed(w, { at: '2028-12-14T05:00:00.000Z', q: 'Tell me about Harborbase Pro', a: c.history, workspace: 'lab' });
      w.repo.advanceLab('2029-06-01T05:00:00.000Z', set.now, '2028-12-14T05:00:00.000Z');
      const r = await ask(w, question, { workspace: 'lab' });
      const rows = r.comparison?.rows ?? [];
      checks.push(['verdict', rows.length > 0 && rows.every(({ verdict }) => e.verdictIn.includes(verdict))], ['interval', rows.every(({ intervalMinutes: m }) => m === null || (m >= 0 && m <= e.intervalNullOrRealMaxMinutes))], ['real retrieval time', rows.every(({ now }) => now.every(({ retrievedAt }) => retrievedAt === set.now))]);
      observed = { ...view(r), rows: rows.map(rowView) };
    }
    record('D', c, checks, observed);
    w.close();
  });
}

await memoryCases();
await groundingCases();
await comparisonCases();
await flowCases();
for (const w of open) w.close();
for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
const summary = {};
for (const { set, kind, pass } of results) {
  for (const key of [set, set + ':' + kind, 'all', 'all:' + kind]) { summary[key] ??= { pass: 0, fail: 0 }; summary[key][pass ? 'pass' : 'fail']++; }
}
const report = { commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), ranAt: new Date().toISOString(), node: process.version,
  runnerSha256: sha(readFileSync(new URL(import.meta.url))), fixtures: hashes, providers: 'scripted, no network', summary, results };
// 'wx' refuses to overwrite an earlier result.
writeFileSync(output, JSON.stringify(report, null, 1) + '\n', { flag: 'wx' });
console.log(JSON.stringify(summary));
for (const r of results.filter(({ pass }) => !pass)) console.log(r.id, r.kind, '|', r.topic, '|', r.failed.join('; '));
