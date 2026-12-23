// Exercises the live comparison runner and each of its guards with mocked transports. Nothing here can reach a provider.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, test } from 'vitest';
import { readLedger, reserve } from '../../scripts/budget-ledger.ts';
import { authorizationFor, captureSearch, plan, prepare, runStage, totalCaps, type StageName } from '../../scripts/live-comparison.ts';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const newRoot = () => { const root = mkdtempSync(join(tmpdir(), 'continuum-compare-')); roots.push(root); return root; };
const code = { commit: 'a'.repeat(40), clean: true };
const access = { authorization: authorizationFor('r1'), keys: { gemini: 'secret-gemini', tavily: 'secret-tavily' }, code };
const never: typeof fetch = () => { throw new Error('A guard let a request through'); };
const read = (root: string, stage: string) => JSON.parse(readFileSync(join(root, 'r1', stage, 'result.json'), 'utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const resultOf = (checks: { name: string; result: string }[], name: string) => checks.find((check) => check.name === name)?.result;

const sse = (...parts: unknown[]) => new Response('data: ' + JSON.stringify({ candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }] }) + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
const search = (...entities: string[]) => () => sse(...entities.map((entity) => ({ functionCall: { name: 'web_search', args: { query: entity + ' current facts', entity } } })));
const now = (value: string, ref: string) => ({ value, numericClaim: null, currency: null, unit: null, period: null, variant: null, region: null, conditions: [], cites: [ref] });
const item = (entity: string, attribute: string, ref: string, ...found: object[]) => ({ entity, attribute, baselineRefs: [ref], then: null, nowObservations: found });
const items = (...list: object[]) => () => sse({ text: JSON.stringify({ elements: list }) });
const unavailable = () => Response.json({ error: { status: 'UNAVAILABLE', message: 'private detail' } }, { status: 503 });
type Page = { url: string; title: string; content: string };
function mocked(gemini: (() => Response)[], pages: Page[] | (() => Response), root?: string) {
  const sent: string[] = [];
  const request: typeof fetch = async (input) => {
    const { hostname } = new URL(String(input));
    sent.push(hostname);
    // The ledger on disk already counts this request.
    if (root) { const { gemini: g, tavily: t, entries } = readLedger(join(root, 'ledger.json'), totalCaps); expect(g.used + t.used).toBeGreaterThanOrEqual(sent.length); expect(entries.at(-1)?.outcome).toBe('pending'); }
    if (hostname !== 'api.tavily.com') return (gemini.shift() ?? unavailable)();
    return typeof pages === 'function' ? pages() : Response.json({ results: pages.map((page) => ({ ...page, score: 0.9 })) });
  };
  return { request, sent };
}
const limits: Page = { url: 'https://www.sqlite.org/limits.html', title: 'Implementation Limits For SQLite', content: 'The default setting for SQLITE\\_MAX\\_COLUMN is 2000.' };
const pricing: Page = { url: 'https://supabase.com/pricing', title: 'Pricing | Supabase', content: 'Supabase Pro costs $25 per month. Supabase Pro includes 8 GB of disk per project.' };
const sqlite = () => [search('SQLite'), items(item('SQLITE_MAX_COLUMN', 'default setting', 'H1.1', now('2000', 'E1.1')))];
const supabase = (...list: object[]) => [search('Supabase Pro'), items(...list)];
const price = (value = '$25 per month') => item('Supabase Pro', 'price', 'H1.1', now(value, 'E1.1'));
const disk = item('Supabase Pro', 'disk', 'H1.2', now('8 GB of disk', 'E1.2'));
const run = (stage: StageName, root: string, request: typeof fetch, more = {}) => runStage(stage, 'r1', root, { ...access, ...more }, request);
async function upTo(stage: 'supabase' | 'invented', root: string) {
  await run('sqlite', root, mocked(sqlite(), [limits]).request);
  if (stage === 'invented') await run('supabase', root, mocked(supabase(price(), disk), [pricing]).request);
}

test('the captured baseline is the stored result of run 5a-01', () => {
  const captured = (JSON.parse(readFileSync('eval/results/phase-5a-live.json', 'utf8')) as { stages: any[] }).stages.find(({ stage }) => stage === 'fact'); // eslint-disable-line @typescript-eslint/no-explicit-any
  const { baseline } = plan.stages.sqlite;
  const [source] = baseline.sources;
  expect(baseline.sentences).toEqual(captured.released);
  expect(captured.evidence.find(({ ref }: { ref: string }) => ref === 'E1')).toMatchObject({ url: source.url, sentences: source.sentences, domainMatch: source.domainMatch });
  expect(captured.searches[0]).toMatchObject({ query: source.query, results: [{ url: source.url, publishedAt: source.publishedAt }, {}, {}, {}, {}] });
  // The public record holds the end of the search request. The stored source was stamped right after it.
  const request = captured.requests.find(({ provider }: { provider: string }) => provider === 'tavily');
  expect(Math.abs(Date.parse(source.retrievedAt) - Date.parse(request.at) - request.endMs)).toBeLessThan(100);
  for (const stage of ['supabase', 'invented'] as const) expect(plan.stages[stage].baseline).toMatchObject({ kind: 'authored', sources: [] });
});

test('three clean stages pass, stay inside every limit and leave verified records without keys', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  const first = await run('sqlite', root, mocked(sqlite(), [limits], root).request);
  expect(first, JSON.stringify(first.checks)).toMatchObject({ verdict: 'pass', mayContinue: true, used: { gemini: 2, tavily: 1, groq: 0 } });
  expect(read(root, 'sqlite')).toMatchObject({ baseline: { kind: 'captured' }, comparison: { rows: [{ verdict: 'unchanged', basis: 'evidence' }], claims: [{ evidenceRetrievedAt: ['2026-12-22T16:51:17.621Z'] }] } });
  const second = await run('supabase', root, mocked(supabase(price(), disk), [pricing], root).request);
  expect(second, JSON.stringify(second.checks)).toMatchObject({ verdict: 'pass' });
  const third = await run('invented', root, mocked([search('Veltrane Ledger Pro'), items(item('Veltrane Ledger Pro', 'price', 'H1.1'))], [{ url: 'https://ledger.example/', title: 'Ledger', content: 'Ledger Pro costs $9 per month.' }], root).request);
  expect(third, JSON.stringify(third.checks)).toMatchObject({ verdict: 'pass' });
  const ledger = readLedger(join(root, 'ledger.json'), totalCaps);
  expect([ledger.gemini.used, ledger.tavily.used, ledger.groq.used]).toEqual([6, 3, 0]);
  expect(ledger.entries.every(({ outcome }) => outcome === 'http 200')).toBe(true);
  for (const stage of ['sqlite', 'supabase', 'invented']) {
    expect(existsSync(join(root, 'r1', stage, 'continuum.db'))).toBe(true);
    expect(JSON.stringify(read(root, stage))).not.toMatch(/secret/);
  }
});

test('nothing is sent or written without authorization, keys, a reservation and unchanged code', async () => {
  const root = newRoot();
  await expect(run('sqlite', root, never)).rejects.toThrow('no reservation');
  prepare('r1', root, code);
  for (const authorization of ['', 'yes', authorizationFor('r2'), authorizationFor('r1').replace('9 Gemini', '90 Gemini')]) await expect(run('sqlite', root, never, { authorization })).rejects.toThrow('not authorized');
  await expect(run('sqlite', root, never, { keys: { gemini: 'x', tavily: '' } })).rejects.toThrow('keys');
  await expect(run('sqlite', root, never, { code: { commit: 'b'.repeat(40), clean: true } })).rejects.toThrow('code changed');
  await expect(run('sqlite', root, never, { code: { ...code, clean: false } })).rejects.toThrow('code changed');
  await expect(run('supabase', root, never)).rejects.toThrow('Run sqlite first');
  const file = join(root, 'r1', 'reservation.json');
  const saved = readFileSync(file, 'utf8');
  writeFileSync(file, saved.replace(/"planHash": "\w+"/, '"planHash": "other"'));
  await expect(run('sqlite', root, never)).rejects.toThrow('does not match');
  writeFileSync(file, saved);
  expect(existsSync(join(root, 'r1', 'sqlite'))).toBe(false);
  expect(readLedger(join(root, 'ledger.json'), totalCaps).entries).toEqual([]);
});

test('the allocation is reserved once, and only for a clean checkout', () => {
  const root = newRoot();
  expect(() => prepare('r1', root, { ...code, clean: false })).toThrow('local changes');
  expect(() => prepare('../r1', root, code)).toThrow('run id');
  prepare('r1', root, code);
  for (const id of ['r1', 'r2']) expect(() => prepare(id, root, code)).toThrow('already reserved');
});

test('a used or crashed stage cannot run again', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  await run('sqlite', root, mocked(sqlite(), [limits]).request);
  await expect(run('sqlite', root, never)).rejects.toMatchObject({ code: 'EEXIST' });
  // A crash leaves the folder without a result, so the next stage stays closed too.
  mkdirSync(join(root, 'r1', 'supabase'));
  await expect(run('supabase', root, never)).rejects.toMatchObject({ code: 'EEXIST' });
  await expect(run('invented', root, never)).rejects.toThrow('Run supabase first');
});

test('requests spent elsewhere in the ledger count towards the total', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  for (let i = 0; i < 7; i++) reserve('gemini', null, 'earlier', join(root, 'ledger.json'), totalCaps);
  await expect(run('sqlite', root, never)).rejects.toThrow('allocation');
  expect(() => reserve('groq', null, 'x', join(root, 'ledger.json'), totalCaps)).toThrow('exhausted');
});

test('one failed request is retried, counted and recovered', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  const { request, sent } = mocked([unavailable, ...sqlite()], [limits], root);
  expect(await run('sqlite', root, request)).toMatchObject({ verdict: 'pass', used: { gemini: 3, tavily: 1 } });
  expect(sent).toHaveLength(4);
  const receipt = read(root, 'sqlite');
  expect(receipt.attempts.map(({ status }: { status: number | null }) => status)).toContain(503);
  expect(JSON.stringify(receipt)).not.toMatch(/private detail/);
});

test('a stage never sends more than its own limit, and failure stops the run', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  const { request, sent } = mocked([], [limits], root);
  expect(await run('sqlite', root, request)).toMatchObject({ verdict: 'fail', mayContinue: false });
  expect(sent.length).toBeLessThanOrEqual(3);
  await expect(run('supabase', root, never)).rejects.toThrow('stops here');
});

test('more proposed searches than credits are not sent', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  const { request, sent } = mocked([search('SQLite', 'A', 'B', 'C', 'D'), sqlite()[1]], [limits], root);
  await run('sqlite', root, request);
  expect(sent.filter((host) => host === 'api.tavily.com').length).toBeLessThanOrEqual(3);
});

test('a dropped connection is counted and a failed search is not repeated', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  const { request, sent } = mocked(sqlite(), () => { throw new TypeError('network'); });
  expect(await run('sqlite', root, request)).toMatchObject({ verdict: 'fail', mayContinue: false });
  expect(sent.filter((host) => host === 'api.tavily.com').length).toBeLessThanOrEqual(3);
  expect(readLedger(join(root, 'ledger.json'), totalCaps).entries.filter(({ kind }) => kind === 'tavily').every(({ outcome }) => outcome === 'failed')).toBe(true);
});

test.each([['cut short', '{"elements":[' + JSON.stringify(item('SQLITE_MAX_COLUMN', 'default setting', 'H1.1', now('2000', 'E1.1'))) + ',{"enti', 'output_truncated'], ['unreadable', 'Here is the comparison.', 'output_invalid']])('structured output that is %s fails the stage and ends the run', async (_name, text, failure) => {
  const root = newRoot();
  prepare('r1', root, code);
  const outcome = await run('sqlite', root, mocked([search('SQLite'), () => sse({ text })], [limits]).request);
  expect([outcome.verdict, outcome.mayContinue, resultOf(outcome.checks, 'structured output')]).toEqual(['fail', false, 'fail']);
  expect(read(root, 'sqlite')).toMatchObject({ structured: { failure }, drafts: [{ structured: false }, { structured: true, text }] });
});

test('the SQLite stage needs the official page', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  const outcome = await run('sqlite', root, mocked(sqlite(), [{ ...limits, url: 'https://notsqlite.org/limits' }]).request);
  expect([outcome.verdict, resultOf(outcome.checks, 'official current source')]).toEqual(['fail', 'fail']);
  const empty = newRoot();
  prepare('r1', empty, code);
  const none = await run('sqlite', empty, mocked([search('SQLite'), items(item('SQLITE_MAX_COLUMN', 'default setting', 'H1.1'))], [limits]).request);
  expect([none.verdict, resultOf(none.checks, 'verdict')]).toEqual(['inconclusive', 'inconclusive']);
});

test.each<[string, Page, object[], string, string]>([
  ['the wrong earlier price confirmed', { ...pricing, content: pricing.content.replace('$25', '$20') }, [price('$20 per month'), disk], 'price', 'fail'],
  ['another price than the official one', { ...pricing, content: pricing.content.replace('$25', '$30') }, [price('$30 per month'), disk], 'price', 'fail'],
  ['a price from another site', { ...pricing, url: 'https://blog.example/' }, [price(), disk], 'price', 'fail'],
  ['no usable price', pricing, [item('Supabase Pro', 'price', 'H1.1'), disk], 'price', 'inconclusive'],
  ['a disk size without a plan', { ...pricing, content: 'Supabase Pro costs $25 per month. Projects include 8 GB of disk.' }, [price(), disk], 'disk', 'acceptable'],
])('Supabase stage: %s', async (_name, page, list, name, expected) => {
  const root = newRoot();
  prepare('r1', root, code);
  await upTo('supabase', root);
  const outcome = await run('supabase', root, mocked(supabase(...list), [page]).request);
  expect(resultOf(outcome.checks, name), JSON.stringify(outcome.checks)).toBe(expected);
});

test('conflicting prices are acceptable, and no result at all is an honest answer for the invented product', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  await upTo('supabase', root);
  const both = await run('supabase', root, mocked(supabase(price(), disk), [pricing, { url: 'https://supabase.com/old', title: 'Old', content: 'Supabase Pro costs $27 per month.' }]).request);
  expect([both.verdict, resultOf(both.checks, 'price')], JSON.stringify(both.checks)).toEqual(['acceptable', 'acceptable']);
  const none = await run('invented', root, mocked([search('Veltrane Ledger Pro')], []).request);
  expect(resultOf(none.checks, 'no value'), JSON.stringify(none.checks)).toBe('pass');
});

test('a sourced price for the invented product fails', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  await upTo('invented', root);
  const outcome = await run('invented', root, mocked([search('Veltrane Ledger Pro'), items(item('Veltrane Ledger Pro', 'price', 'H1.1', now('$9 per month', 'E1.1')))], [{ url: 'https://ledger.example/', title: 'Ledger', content: 'Veltrane Ledger Pro costs $9 per month.' }]).request);
  expect([outcome.verdict, resultOf(outcome.checks, 'no value')]).toEqual(['fail', 'fail']);
});

test('search results are kept for diagnosis without account details', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  const odd = { url: 'https://user:pass@example.com/page?token=abc#part', title: null, content: 'Bearer secret-tavily ' + 'x'.repeat(9000), score: 'high', raw_content: 'not kept' };
  await run('sqlite', root, mocked(sqlite(), () => Response.json({ request_id: 'private-request', usage: { credits: 1 }, results: [{ ...limits, score: 0.9 }, odd] })).request);
  const [search] = read(root, 'sqlite').searches;
  expect(search).toMatchObject({ query: 'SQLite current facts', status: 200, received: 2 });
  expect(search.results[0]).toEqual({ url: limits.url, title: limits.title, content: limits.content, score: 0.9, publishedDate: null });
  expect(search.results[1]).toMatchObject({ url: 'https://example.com/page', title: null, score: null });
  expect(search.results[1].content).toHaveLength(7000);
  expect(readFileSync(join(root, 'r1', 'sqlite', 'result.json'), 'utf8')).not.toMatch(/secret-|private-request|token=|user:pass|not kept/);
});

test('a failed or malformed search is still recorded', () => {
  expect(captureSearch('q', 503, null, [])).toEqual({ query: 'q', status: 503, received: null, results: [] });
  expect(captureSearch('q', 200, { results: Array(30).fill(null) }, [])).toMatchObject({ received: 30, results: { length: 10, 0: { url: '[invalid address]', content: null } } });
});

test('official pages count when the company is in the title and the plan is in the text', async () => {
  const root = newRoot();
  prepare('r1', root, code);
  await upTo('supabase', root);
  const page = { ...pricing, content: '- Pro: from $25/month, including 8 GB disk size per project and $10/month in compute credits.' };
  const result = await run('supabase', root, mocked(supabase(item('Supabase Pro', 'cost', 'H1.1', now('from $25/month', 'E1.1')), item('Supabase Pro', 'disk', 'H1.2', now('8 GB', 'E1.1'))), [page]).request);
  expect([resultOf(result.checks, 'price'), resultOf(result.checks, 'disk')]).toEqual(['pass', 'pass']);
});
