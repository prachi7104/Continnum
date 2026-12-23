// Runs historical question → research → comparison through real HTTP, SSE and SQLite with scripted providers.
import { afterEach, expect, test } from 'vitest';
import { serve } from '@hono/node-server';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../../server/src/api/routes.ts';
import { LogicalClock, monotonic, wallClock } from '../../server/src/clock.ts';
import { DiagnosticDatabase, Repo } from '../../server/src/db/repo.ts';
import { ModelFailure, type ModelProvider, type ResearchRequest, type ToolCall } from '../../server/src/llm/provider.ts';
import { SearchFailure, type SearchProvider } from '../../server/src/search/provider.ts';
import { labDemoQuestion, type ComparisonView } from '../../shared/comparison.ts';
import { detailSchema, eventSchema, type TurnEvent } from '../../shared/events.ts';

type Now = [value: string, ref: string];
const side = (value: string, cites: string[]) => ({ value, numericClaim: null, currency: null, unit: null, period: null, variant: null, region: null, conditions: [], cites });
const item = (entity: string, attribute: string, ref: string, then: string | null, now: Now[], modelVerdict = 'unchanged') =>
  ({ entity, attribute, baselineRefs: [ref], then: then === null ? null : side(then, [ref]), nowObservations: now.map(([value, cite]) => side(value, [cite])), modelVerdict, note: '' });
const calls = (...entities: string[]): ToolCall[] => entities.map((entity, index) => ({ id: 'c' + index, entity, query: entity + ' price' }));
const toolStep = (list: ToolCall[]) => ({ calls: list, messages: [{ role: 'assistant' as const, content: list.map(({ id, entity, query }) => ({ type: 'tool-call' as const, toolName: 'web_search', toolCallId: id, input: { query, entity } })) }] });

type Script = { entities?: string[]; output?: string | unknown[]; onFinal?: (signal: AbortSignal) => Promise<void>; requests?: ResearchRequest[]; answer?: string };
const scripted = ({ entities = ['Hostly'], output = [], onFinal, requests, answer = 'No answer.' }: Script): ModelProvider => ({
  name: 'scripted', models: ['lite'], acceptsOmittedTools: () => true, async *generate() { yield 'Plain chat.'; },
  async *research(input, signal) {
    requests?.push(input);
    if (input.output) {
      yield { activity: true };
      await onFinal?.(signal);
      yield typeof output === 'string' ? output : JSON.stringify({ elements: output });
    } else if (input.mode === 'required') { yield toolStep(calls(...entities)); return; }
    else yield answer;
    yield { calls: [], messages: [] };
  },
});
const pages = (content: Record<string, string | string[]>): SearchProvider & { queries: string[] } => {
  const queries: string[] = [];
  return { name: 'scripted', queries, async search(query) {
    queries.push(query);
    const name = Object.keys(content).find((key) => query.includes(key));
    return [name ? content[name] : []].flat().map((text, index) => ({ url: `https://${name!.toLowerCase()}${index || ''}.example/`, title: name + ' page ' + (index + 1), content: text,
      score: 1 - index / 10, publishedAt: null, retrievedAt: wallClock.nowIso() }));
  } };
};

const open: (() => void)[] = [];
afterEach(() => { while (open.length) open.pop()!(); });
function fixture(model: ModelProvider | null, search: SearchProvider | null, deadlineMs = 30_000) {
  const dir = mkdtempSync(join(tmpdir(), 'continuum-reverify-'));
  // The temporary store has origin 'real', because fake answers can never be a baseline.
  let repo = new Repo(dir, false, wallClock);
  const make = () => createApp({ model, search, repo, wall: wallClock, logical: new LogicalClock(repo, wallClock), monotonic, deadlineMs, fakeMode: false,
    hasGeminiKey: Boolean(model), hasTavilyKey: Boolean(search), labEnabled: true });
  let app = make();
  open.push(() => { repo.close(); rmSync(dir, { recursive: true, force: true }); });
  const sql = <T>(run: (db: DiagnosticDatabase) => T) => { const db = new DiagnosticDatabase(join(dir, 'continuum.db')); try { return run(db); } finally { db.close(); } };
  let key = 0;
  const post = (id: string, text: string, selection?: unknown, signal?: AbortSignal) => app.request('/api/conversations/' + id + '/turns', { method: 'POST', signal,
    headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, selection, tz: 'UTC', clientTurnId: 'k' + ++key }) });
  const detail = async (id: string) => detailSchema.parse(await (await app.request('/api/conversations/' + id)).json());
  return { dir, sql, post, detail, get app() { return app; },
    // A failed reopen leaves the old store closed.
    reopen() { try { repo.close(); } catch { /* Already closed. */ } repo = new Repo(dir, false, wallClock); app = make(); },
    chat: (workspace: 'live' | 'lab' = 'live') => repo.create(workspace, wallClock.nowIso()),
    /** Stores a finished earlier answer, optionally with the source it cited. */
    seed(question: string, answer: string, { source, at = '2026-12-01T09:00:00.000Z', status = 'complete' }: { source?: string; at?: string; status?: string } = {}) {
      const id = repo.create('live', at);
      const admitted = repo.admit({ conversationId: id, clientTurnId: 'seed', text: question, tz: 'UTC', route: 'research', logicalNow: new Date(at), realNow: at });
      if (admitted.kind !== 'admitted') throw Error(admitted.kind);
      repo.appendSentence(admitted.turn, answer, []);
      if (source) repo.saveEvidence(admitted.turn, [{ ref: 'E1', url: 'https://hostly.example/old', title: 'Hostly pricing', domain: 'hostly.example', domainMatch: 'none', entity: 'Hostly', query: 'q',
        sentences: [source], retrievedAt: at, publishedAt: null }], 'scripted');
      repo.finish(admitted.turn, status === 'complete' ? 'COMPLETED' : 'CANCELLED', status, { generations: 2, attempts: 2, modelUsed: 'lite', route: 'research', tFirstProgressMs: 0, tFirstAnswerTextMs: 1, tTotalMs: 2 });
      return id;
    },
    async ask(text: string, id = repo.create('live', wallClock.nowIso()), selection?: unknown) {
      const events = await read(await post(id, text, selection));
      return { id, events, view: events.flatMap((event) => event.type === 'comparison' ? [event.comparison] : [])[0], end: events.at(-1)! };
    } };
}
async function read(response: Response): Promise<TurnEvent[]> {
  expect(response.status).toBe(200);
  return (await response.text()).split(/\r?\n/).filter((line) => line.startsWith('data: ')).map((line) => eventSchema.parse(JSON.parse(line.slice(6))));
}
const verdicts = (view: ComparisonView | undefined) => view?.rows.map((row) => row.entity + ' ' + row.verdict);
const text = (events: TurnEvent[]) => events.flatMap((event) => event.type === 'answer.direct' || event.type === 'answer.sentence' ? [event.text] : []).join('\n');
const terminals = (events: TurnEvent[]) => events.filter(({ type }) => ['turn.completed', 'turn.error', 'clarify'].includes(type));
const hostly = 'Hostly Pro costs $20 per month [E1.1].';

test('an earlier answer is researched again, compared, stored and rebuilt after a restart without another request', async () => {
  const requests: ResearchRequest[] = [];
  const search = pages({ Hostly: 'Hostly Pro costs $24 per month.' });
  const db = fixture(scripted({ requests, output: [item('Hostly', 'price', 'H1.1', '$20', [['$24', 'E1.1']])] }), search);
  const old = db.seed('Compare Hostly plans', hostly, { source: 'Hostly Pro costs $20 per month.' });
  const server = serve({ fetch: db.app.fetch, hostname: '127.0.0.1', port: 0 });
  try {
    await once(server, 'listening');
    const id = db.chat();
    const address = server.address() as { port: number };
    const events = await read(await fetch(`http://127.0.0.1:${address.port}/api/conversations/${id}/turns`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Has anything changed since our earlier comparison?', tz: 'UTC', clientTurnId: 'http' }) }));
    expect(events[0]).toMatchObject({ type: 'turn.started', route: 'reverify' });
    expect(events.map(({ type }) => type)).toEqual(['turn.started', 'memory', 'search.started', 'search.finished', 'sources', 'answer.direct', 'comparison', 'turn.completed']);
    const view = events.flatMap((event) => event.type === 'comparison' ? [event.comparison] : [])[0];
    expect(view.rows[0]).toMatchObject({ entity: 'Hostly', verdict: 'changed', basis: 'evidence', modelVerdict: 'unchanged' });
    expect(view.verdictDisagreements).toBe(1);
    // Real retrieval times give the interval.
    expect(view.rows[0].intervalMinutes).toBeGreaterThan(24 * 60);
    expect(view.rows[0].now[0].retrievedAt).not.toBeNull();
    expect(view.baselines).toMatchObject([{ conversationId: old, title: 'Compare Hostly plans', logicalAt: '2026-12-01T09:00:00.000Z', sources: [{ ref: 'E1', domain: 'hostly.example' }] }]);
    expect(view.claims).toMatchObject([{ standing: 'comparable_observation', text: 'Hostly Pro costs $20 per month.' }]);
    // The final request has no tools, keeps the native tool history and uses short IDs.
    expect(requests.map(({ mode, output }) => [mode, output])).toEqual([['required', undefined], ['omitted', 'comparison']]);
    expect(requests[1].messages.map(({ role }) => role)).toEqual(['user', 'assistant', 'tool']);
    expect(requests[1].system).toContain('H1.1 Hostly Pro costs $20 per month.');
    db.reopen();
    const saved = (await db.detail(id)).messages.at(-1)!;
    expect(saved.comparison).toEqual(view);
    expect(saved).toMatchObject({ status: 'complete', stats: { route: 'reverify', generations: 2, searches: 1 } });
    expect([requests.length, search.queries.length]).toEqual([2, 1]);
    expect(db.sql((sql) => sql.prepare('SELECT ref FROM citations ORDER BY ref').all().map(({ ref }) => String(ref)))).toEqual(expect.arrayContaining(['E1.1', view.rows[0].claimId]));
  } finally { server.close(); }
});

test('a baseline without a stored source is claim-only and never proves a real change', async () => {
  const db = fixture(scripted({ output: [item('Hostly', 'price', 'H1.1', '$20', [['$24', 'E1.1']], 'changed')] }), pages({ Hostly: 'Hostly Pro costs $24 per month.' }));
  db.seed('Compare Hostly plans', 'Hostly Pro costs $20 per month.');
  const { view } = await db.ask('Has the Hostly price changed?');
  expect(view!.rows[0]).toMatchObject({ verdict: 'changed', basis: 'claim_only', intervalMinutes: null });
  expect(view!.rows[0].statement).toContain('may have been wrong');
});

test('an ambiguous earlier conversation asks first, then compares the chosen one', async () => {
  const requests: ResearchRequest[] = [];
  const db = fixture(scripted({ requests, output: [item('Hostly', 'price', 'H1.1', '$20', [['$20', 'E1.1']])] }), pages({ Hostly: 'Hostly Pro costs $20 per month.', Zedbox: 'Zedbox costs $5 per month.' }));
  db.seed('Compare Hostly plans', hostly);
  db.seed('Compare Zedbox plans', 'Zedbox costs $5 per month.', { at: '2026-12-01T10:00:00.000Z' });
  const first = await db.ask('Is the recommendation you gave me still valid?');
  expect(first.end).toMatchObject({ type: 'clarify', options: [{ label: 'Compare Zedbox plans' }, { label: 'Compare Hostly plans' }] });
  expect(requests).toHaveLength(0);
  const clarify = first.end as Extract<TurnEvent, { type: 'clarify' }>;
  const second = await db.ask('ignored', first.id, { clarificationId: clarify.clarificationId, optionIndex: 1 });
  expect(verdicts(second.view)).toEqual(['Hostly unchanged']);
  expect(text(second.events)).toContain('I did not judge the recommendation again');
});

test('missing history is stated, and a clear subject is still researched without a comparison', async () => {
  const db = fixture(scripted({ answer: 'Hostly Pro costs $24 per month [E1.1].' }), pages({ Hostly: 'Hostly Pro costs $24 per month.' }));
  const clear = await db.ask('Is the Hostly price you told me still right?');
  expect(clear.view).toBeUndefined();
  expect(text(clear.events)).toMatch(/couldn't find a matching past conversation[\s\S]*nothing earlier to compare[\s\S]*Hostly Pro costs \$24/);
  expect(clear.end).toMatchObject({ type: 'turn.completed', stats: { route: 'research' } });
  const empty = fixture(scripted({}), pages({}));
  const vague = await empty.ask('Have the prices changed?');
  expect(vague.events.some(({ type }) => type === 'search.started')).toBe(false);
  expect(text(vague.events)).toContain('Name the product or topic');
});

test('an ordinary memory question stays offline', async () => {
  const requests: ResearchRequest[] = [];
  const search = pages({ Hostly: 'x' });
  const db = fixture(scripted({ requests }), search);
  db.seed('Compare Hostly plans', hostly);
  for (const question of ['What did you tell me about Hostly?', 'What did I ask on 1 December?']) expect(text((await db.ask(question)).events)).toContain('Hostly Pro costs');
  expect([requests.length, search.queries.length]).toEqual([0, 0]);
});

test('several subjects: annual terms, missing qualifiers, disagreement and omitted facts all stay visible', async () => {
  const answer = 'Hostly costs $20 per month. Zedbox costs $10 per month. Mistly costs $8 per month. Norvik costs $30 per month. Quorra costs $7 per month.';
  const search = pages({ Hostly: 'Hostly costs $16 per month when billed annually.', Zedbox: 'Zedbox costs $9.', Mistly: ['Mistly costs $8 per month.', 'Mistly costs $11 per month.'], Norvik: 'Norvik costs $30 per month.', Quorra: 'Quorra is a hosting company.' });
  const db = fixture(scripted({ entities: ['Hostly', 'Zedbox', 'Mistly', 'Norvik', 'Quorra'], output: [
    item('Hostly', 'price', 'H1.1', '$20', [['$16', 'E1.1']], 'changed'), item('Zedbox', 'price', 'H1.2', '$10', [['$9', 'E2.1']], 'changed'),
    item('Mistly', 'price', 'H1.3', '$8', [['$8', 'E3.1'], ['$11', 'E6.1']]), item('Quorra', 'price', 'H1.5', '$7', [['$7', 'E5.1']])] }), search);
  db.seed('Compare hosting prices', answer);
  const { view } = await db.ask('Has anything changed since our earlier comparison?');
  expect(verdicts(view)?.sort()).toEqual(['Hostly incomparable', 'Mistly conflicting', 'Norvik unverified', 'Quorra unverified', 'Zedbox incomparable']);
  const reasons = Object.fromEntries(view!.rows.map((row) => [row.entity, row.reasons]));
  expect(reasons.Hostly).toContain('qualifier_unknown:offer');
  expect(reasons.Zedbox).toContain('qualifier_unknown:period');
  expect(reasons.Norvik).toContain('not_returned_by_model');
  expect(reasons.Quorra).toContain('value_not_in_source');
  expect(view!.coverage).toMatchObject({ requested: 5, conflicting: 1, missing: 1, unsupported: 1 });
});

test('a reversed relationship is not accepted as current evidence', async () => {
  const db = fixture(scripted({ entities: ['Acme'], output: [item('Acme', 'acquisition', 'H1.1', 'acquired Beta in 2025', [['acquired Beta in 2025', 'E1.1']])] }), pages({ Acme: 'Beta acquired Acme in 2025.' }));
  db.seed('Who bought Beta?', 'Acme acquired Beta in 2025.');
  const { view } = await db.ask('Is what you told me about Beta still correct?');
  expect(view!.rows.map(({ verdict }) => verdict)).toEqual(['unverified']);
});

test.each([
  ['prose', 'Everything looks the same to me.', 'output_invalid'],
  ['items that break the contract', [{ entity: 'Hostly', verdict: 'unchanged' }], 'output_invalid'],
])('%s instead of items gives an unverified result with the collected sources', async (_name, output, failure) => {
  const db = fixture(scripted({ output }), pages({ Hostly: 'Hostly Pro costs $24 per month.' }));
  db.seed('Compare Hostly plans', hostly);
  const { id, view, events, end } = await db.ask('Has the Hostly price changed?');
  expect(view).toMatchObject({ failure, rows: [{ verdict: 'unverified' }] });
  expect(events.some(({ type }) => type === 'sources')).toBe(true);
  expect(end.type).toBe('turn.completed');
  expect((await db.detail(id)).messages.at(-1)!.evidence).toHaveLength(1);
});

test('output that is cut short keeps whole items and marks the rest', async () => {
  const whole = JSON.stringify(item('Hostly', 'price', 'H1.1', '$20', [['$20', 'E1.1']]));
  const db = fixture(scripted({ entities: ['Hostly', 'Zedbox'], output: '{"elements":[' + whole + ',{"entity":"Zedbox","attri' }), pages({ Hostly: 'Hostly costs $20 per month.', Zedbox: 'Zedbox costs $5 per month.' }));
  db.seed('Compare Hostly and Zedbox', 'Hostly costs $20 per month. Zedbox costs $5 per month.');
  const { view } = await db.ask('Has anything changed since our earlier comparison?');
  expect(view!.failure).toBe('output_truncated');
  expect(verdicts(view)).toEqual(['Hostly unchanged', 'Zedbox unverified']);
});

test('provider failures keep every earlier fact visible as unconfirmed', async () => {
  const failing = (kind: 'gen1' | 'final'): ModelProvider => { const base = scripted({}); return { ...base, async *research(input, signal) {
    if (kind === 'gen1' || input.output) throw new ModelFailure('http', 429);
    yield* base.research!(input, signal);
  } }; };
  const good = pages({ Hostly: 'Hostly Pro costs $24 per month.' });
  const broken: SearchProvider = { name: 'scripted', async search() { throw new SearchFailure(432); } };
  for (const [model, search, code, failure, evidence] of [
    [failing('gen1'), good, 'PROVIDER_UNAVAILABLE', 'model_unavailable', 0], [failing('final'), good, 'PROVIDER_UNAVAILABLE', 'model_unavailable', 1],
    [scripted({}), broken, 'SEARCH_UNAVAILABLE', 'search_failed', 0], [scripted({}), null, 'SEARCH_UNAVAILABLE', 'search_failed', 0],
    [null, null, 'CONFIG_ERROR', 'not_configured', 0]] as const) {
    const db = fixture(model, search);
    db.seed('Compare Hostly plans', hostly);
    const { id, view, events, end } = await db.ask('Has the Hostly price changed?');
    if (model) expect(end).toMatchObject({ type: 'turn.error', code });
    else expect(end).toMatchObject({ type: 'turn.error' });
    expect(view).toMatchObject({ failure, rows: [{ entity: 'Hostly', verdict: 'unverified', reasons: [failure] }] });
    expect(terminals(events)).toHaveLength(1);
    const saved = (await db.detail(id)).messages.at(-1)!;
    expect(saved).toMatchObject({ status: 'error', comparison: { failure } });
    expect(saved.evidence).toHaveLength(evidence);
  }
});

test.each(['search', 'synthesis'])('stopping during %s stores no comparison and frees the conversation', async (stage) => {
  let reached!: () => void;
  const waiting = new Promise<void>((resolve) => { reached = resolve; });
  const hang = async (signal: AbortSignal) => { reached(); await wait(20_000, undefined, { signal }); };
  const base = pages({ Hostly: 'Hostly Pro costs $24 per month.' });
  let stopped = false;
  const search: SearchProvider = { name: 'scripted', async search(query, signal) { if (stage === 'search' && !stopped) await hang(signal); return base.search(query, signal); } };
  const db = fixture(scripted({ onFinal: async (signal) => { if (stage === 'synthesis' && !stopped) await hang(signal); }, output: [item('Hostly', 'price', 'H1.1', '$20', [['$24', 'E1.1']])] }), search);
  db.seed('Compare Hostly plans', hostly);
  const id = db.chat();
  const server = serve({ fetch: db.app.fetch, hostname: '127.0.0.1', port: 0 });
  try {
    await once(server, 'listening');
    const abort = new AbortController();
    const response = await fetch(`http://127.0.0.1:${(server.address() as { port: number }).port}/api/conversations/${id}/turns`, { method: 'POST', signal: abort.signal, headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Has the Hostly price changed?', tz: 'UTC', clientTurnId: 'stop' }) });
    const body = response.text().catch(() => '');
    await waiting;
    abort.abort();
    await body;
    let saved = (await db.detail(id)).messages.at(-1)!;
    for (let i = 0; i < 100 && saved.status === 'streaming'; i++) { await wait(20); saved = (await db.detail(id)).messages.at(-1)!; }
    expect(saved).toMatchObject({ status: 'cancelled', terminalCode: 'CANCELLED' });
    expect(saved.comparison).toBeUndefined();
    stopped = true;
    // The stopped turn is not a baseline, and the original answer still is.
    expect(verdicts((await db.ask('Has the Hostly price changed?', id)).view)).toEqual(['Hostly changed']);
  } finally { server.close(); }
});

test('a failed final request moves to another model that accepts the same shape', async () => {
  const base = scripted({ output: [item('Hostly', 'price', 'H1.1', '$20', [['$24', 'E1.1']])] });
  const tried: string[] = [];
  const db = fixture({ ...base, models: ['lite', 'second'], async *research(input, signal) {
    if (input.output) { tried.push(input.model); if (input.model === 'lite') throw new ModelFailure('http', 429); }
    yield* base.research!(input, signal);
  } }, pages({ Hostly: 'Hostly Pro costs $24 per month.' }));
  db.seed('Compare Hostly plans', hostly);
  expect(verdicts((await db.ask('Has the Hostly price changed?')).view)).toEqual(['Hostly changed']);
  expect(tried).toEqual(['lite', 'second']);
});

test('subjects that the model does not search are added by code', async () => {
  const search = pages({ Hostly: 'Hostly costs $20 per month.', Zedbox: 'Zedbox costs $5 per month.' });
  const db = fixture(scripted({ entities: ['Hostly'], output: [] }), search);
  db.seed('Compare Hostly and Zedbox', 'Hostly costs $20 per month. Zedbox costs $5 per month.');
  const { view } = await db.ask('Has anything changed since our earlier comparison?');
  expect(search.queries).toEqual(['Hostly price', 'Current Zedbox price']);
  expect(view!.coverage).toMatchObject({ requested: 2, missing: 2 });
});

test('a follow-up question gives the model the stored rows', async () => {
  let seen: unknown[] = [];
  const base = scripted({ output: [item('Hostly', 'price', 'H1.1', '$20', [['$24', 'E1.1']])] });
  const db = fixture({ ...base, async *generate(input) { seen = input.messages; yield 'You are welcome.'; } }, pages({ Hostly: 'Hostly Pro costs $24 per month.' }));
  db.seed('Compare Hostly plans', hostly);
  const { id } = await db.ask('Has the Hostly price changed?');
  await db.ask('Thanks', id);
  expect(JSON.stringify(seen)).toContain('the current sources I read say Pro $24 per month');
});

test('the time limit gives a partial turn with unconfirmed facts', async () => {
  const db = fixture(scripted({ onFinal: (signal) => wait(20_000, undefined, { signal }) }), pages({ Hostly: 'Hostly Pro costs $24 per month.' }), 600);
  db.seed('Compare Hostly plans', hostly);
  const { view, end, id } = await db.ask('Has the Hostly price changed?');
  expect(end).toMatchObject({ type: 'turn.error', code: 'DEADLINE' });
  expect(view).toMatchObject({ failure: 'time_limit', rows: [{ verdict: 'unverified' }] });
  expect((await db.detail(id)).messages.at(-1)).toMatchObject({ status: 'partial', comparison: { failure: 'time_limit' } });
});

test('a comparison is never used as a new baseline, and repeating it returns to the original answer', async () => {
  const db = fixture(scripted({ output: [item('Hostly', 'price', 'H1.1', '$20', [['$24', 'E1.1']])] }), pages({ Hostly: 'Hostly Pro costs $24 per month.' }));
  const old = db.seed('Compare Hostly plans', hostly);
  await db.ask('What did you tell me about Hostly?');
  const first = await db.ask('Has the Hostly price changed?');
  const again = await db.ask('Recheck that again: have the prices changed?', first.id);
  expect(again.view!.baselines.map(({ conversationId }) => conversationId)).toEqual([old]);
  expect(again.view!.rows[0].then!.value.raw).toBe('$20');
});

test('a cancelled answer is not a baseline', async () => {
  const db = fixture(null, null);
  db.seed('Compare Hostly plans', 'Hostly Pro costs $20 per', { status: 'cancelled' });
  const { view, events } = await db.ask('Has the Hostly price changed?');
  expect(view).toBeUndefined();
  expect(text(events)).toContain('no checkable completed answer');
});

test('the keyless sample shows all six verdicts, labels both sides as authored and makes no search', async () => {
  const requests: ResearchRequest[] = [];
  const search = pages({ Nimbora: 'Nimbora Pro costs $99 per month.' });
  for (const db of [fixture(null, null), fixture(scripted({ requests }), search)]) {
    await db.app.request('/api/lab/sample', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tz: 'UTC' }) });
    const { id, view, events, end } = await db.ask(labDemoQuestion, db.chat('lab'));
    expect(end.type).toBe('turn.completed');
    expect(events.some(({ type }) => type.startsWith('search') || type === 'sources')).toBe(false);
    expect(verdicts(view)).toEqual(['Nimbora changed', 'Nimbora unchanged', 'Fernhost incomparable', 'Skylark conflicting', 'Dunegrid unverified', 'Palewind new']);
    expect(view).toMatchObject({ source: 'sample', failure: null });
    expect(view!.headline).toContain('includes sample data');
    expect(view!.rows.flatMap(({ now }) => now).every(({ provenance, retrievedAt }) => provenance === 'sample' && retrievedAt === null)).toBe(true);
    // Simulated dates never become an interval or a change date.
    expect(view!.rows.every(({ intervalMinutes, changeDate }) => intervalMinutes === null && changeDate === null)).toBe(true);
    expect((await db.detail(id)).messages.at(-1)!.comparison).toEqual(view);
    expect(db.sql((sql) => sql.prepare('SELECT count(*) AS n FROM evidence').get()!.n)).toBe(0);
  }
  expect([requests.length, search.queries.length]).toEqual([0, 0]);
});

test('sample questions pick the right day, and rows without authored data say so', async () => {
  const db = fixture(null, null);
  await db.app.request('/api/lab/sample', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tz: 'UTC' }) });
  const since = await db.ask('Has anything changed since 3 November?', db.chat('lab'));
  expect(since.view!.baselines.map(({ title }) => title)).toEqual(['Team chat tools: Larkline vs Pebblechat']);
  const tuesday = await db.ask('Is the recommendation you gave me last Tuesday still valid?', db.chat('lab'));
  expect(tuesday.end).toMatchObject({ type: 'clarify', options: [{ label: 'Quillbase backup schedule' }, { label: 'Invoicing apps: Billfern vs Inkledger' }] });
  const invoice = await db.ask('Is the Billfern invoicing advice still valid?', db.chat('lab'));
  expect(invoice.view!.rows.find(({ entity }) => entity === 'Billfern')!.reasons).toContain('sample_not_searched');
  expect(text((await db.ask('Is the Zedbox price you told me still right?')).events)).toContain('Live research is not configured');
});

test('Live never finds Lab history, and Lab uses real retrieval times on a simulated date', async () => {
  const db = fixture(scripted({ output: [item('Hostly', 'price', 'H1.1', '$20', [['$24', 'E1.1']])], answer: 'Hostly Pro costs $20 per month [E1.1].' }), pages({ Hostly: ['Hostly Pro costs $20 per month.'] }));
  const lab = (action: string, body: object) => db.app.request('/api/lab/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tz: 'UTC', ...body }) });
  await db.ask('What is the current Hostly price?', db.chat('lab'));
  await lab('advance', { days: 365 });
  const { view } = await db.ask('Has the Hostly price changed?', db.chat('lab'));
  expect(view!.baselines).toHaveLength(1);
  expect(Date.parse(view!.rows[0].now[0]?.retrievedAt ?? wallClock.nowIso())).toBeLessThanOrEqual(Date.now());
  expect(view!.rows[0].changeDate).toBeNull();
  expect((await db.ask('Is the Hostly price you told me still right?')).view).toBeUndefined();
});

test('an existing version 1 database is upgraded and keeps its conversations', async () => {
  const db = fixture(null, null);
  const id = db.seed('Compare Hostly plans', hostly);
  db.sql((sql) => sql.exec('ALTER TABLE comparisons DROP COLUMN details_json; UPDATE schema_version SET version=1'));
  db.reopen();
  expect(db.sql((sql) => sql.prepare('SELECT version FROM schema_version').get()!.version)).toBe(2);
  expect((await db.detail(id)).messages).toHaveLength(2);
  db.sql((sql) => sql.exec('UPDATE schema_version SET version=99'));
  expect(() => db.reopen()).toThrow('Unsupported database schema version');
  // Readable again, so the shared cleanup can close it.
  db.sql((sql) => sql.exec('UPDATE schema_version SET version=2'));
  db.reopen();
});
