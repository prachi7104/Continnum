// Drives Timeline Lab through the HTTP API with a controlled wall clock and no live providers.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, vi } from 'vitest';
import { createApp } from '../../server/src/api/routes.ts';
import { LogicalClock, monotonic, zonedInstant } from '../../server/src/clock.ts';
import { DiagnosticDatabase, Repo } from '../../server/src/db/repo.ts';
import { readLabSample, type LabSample } from '../../server/src/lab/sample.ts';
import type { ModelProvider } from '../../server/src/llm/provider.ts';
import { fakeModel } from '../../server/src/llm/fake.ts';
import { fakeSearch } from '../../server/src/search/fake.ts';
import { detailSchema, eventSchema, labSchema } from '../../shared/events.ts';

const realStart = '2026-12-22T10:00:00.000Z';
const kolkata = 'Asia/Kolkata';
const newYork = 'America/New_York';

type Setup = { model?: ModelProvider | null; fakeMode?: boolean; labEnabled?: boolean; loadSample?: () => Promise<LabSample> };
function fixture({ model = null, fakeMode = false, labEnabled = true, loadSample }: Setup = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'continuum-lab-'));
  const clock = { real: realStart };
  const wall = { nowIso: () => clock.real };
  const repo = new Repo(dir, fakeMode, wall);
  const app = createApp({ repo, model, wall, logical: new LogicalClock(repo, wall), monotonic, deadlineMs: 10_000,
    search: fakeMode ? fakeSearch(wall) : null, fakeMode, labEnabled, hasGeminiKey: false, hasTavilyKey: false, loadSample });
  const db = new DiagnosticDatabase(join(dir, fakeMode ? 'continuum-fake.db' : 'continuum.db'));
  let count = 0;
  const post = (path: string, body: unknown) => app.request(path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const lab = (action: string, body: object = {}, tz = kolkata) => post('/api/lab/' + action, { tz, ...body });
  const reset = () => post('/api/lab/reset', { confirm: true });
  const state = async (response: Response | Promise<Response> = app.request('/api/lab')) => {
    const value = await response;
    expect(value.status).toBe(200);
    return labSchema.parse(await value.json());
  };
  const create = async (workspace: string) => (await (await post('/api/conversations', { workspace })).json() as { id: string }).id;
  const submit = (id: string, text: string, tz = kolkata) =>
    post('/api/conversations/' + id + '/turns', { text, tz, clientTurnId: 'turn' + count++ });
  const ask = async (workspace: string, text: string, tz = kolkata) => {
    const id = await create(workspace);
    return { id, frames: await events(await submit(id, text, tz)) };
  };
  const detail = async (id: string) => detailSchema.parse(await (await app.request('/api/conversations/' + id)).json());
  const rows = (table: string, where = '1=1') => Number(db.prepare('SELECT count(*) AS n FROM ' + table + ' WHERE ' + where).get()?.n);
  return { app, repo, db, clock, post, lab, reset, state, create, submit, ask, detail, rows,
    close: () => { db.close(); repo.close(); rmSync(dir, { recursive: true, force: true }); } };
}

async function events(response: Response) {
  expect(response.status).toBe(200);
  return (await response.text()).split(/\r?\n/).filter((line) => line.startsWith('data: '))
    .map((line) => eventSchema.parse(JSON.parse(line.slice(6))));
}
async function refused(response: Response | Promise<Response>, status: number, code: string) {
  const value = await response;
  expect([value.status, (await value.json() as { code: string }).code]).toEqual([status, code]);
}
function held() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => { release = resolve; });
  return { wait, release };
}

test('start, day, week and date steps move only logical time, which keeps running with the real clock', async () => {
  const f = fixture();
  try {
    expect(await f.state()).toMatchObject({ logicalNow: realStart, realNow: realStart, epoch: 0, empty: true, sample: false });
    expect((await f.state(f.lab('start', { date: '2026-11-03' }))).logicalNow).toBe('2026-11-03T03:30:00.000Z');
    f.clock.real = '2026-12-22T10:30:00.000Z';
    expect(await f.state()).toMatchObject({ logicalNow: '2026-11-03T04:00:00.000Z', realNow: f.clock.real });
    const { id } = await f.ask('lab', 'Plan the garden');
    const [question] = (await f.detail(id)).messages;
    expect(question).toMatchObject({ logicalAt: '2026-11-03T04:00:00.000Z', recordedAt: '2026-12-22T10:30:00.000Z' });
    expect((await f.state(f.lab('advance', { days: 1 }))).logicalNow).toBe('2026-11-04T04:00:00.000Z');
    expect((await f.state(f.lab('advance', { days: 7 }))).logicalNow).toBe('2026-11-11T04:00:00.000Z');
    expect((await f.state(f.lab('advance', { toDate: '2027-02-01' }))).logicalNow).toBe('2027-02-01T04:00:00.000Z');
    expect((await f.detail(id)).messages[0].logicalAt).toBe('2026-11-03T04:00:00.000Z');
    const live = await f.ask('live', 'Live question');
    expect((await f.detail(live.id)).messages[0]).toMatchObject({ logicalAt: f.clock.real, recordedAt: f.clock.real });
  } finally { f.close(); }
});

test('civil-day steps keep the local time across daylight saving in both directions', async () => {
  expect(zonedInstant('2026-03-08', '02:30:00', newYork).toISOString()).toBe('2026-03-08T07:30:00.000Z');
  expect(zonedInstant('2026-11-01', '01:30:00', newYork).toISOString()).toBe('2026-11-01T05:30:00.000Z');
  expect(zonedInstant('2026-11-03', '09:00:00', 'Pacific/Kiritimati').toISOString()).toBe('2026-11-02T19:00:00.000Z');
  expect(zonedInstant('2026-11-03', '09:00:00', 'Pacific/Pago_Pago').toISOString()).toBe('2026-11-03T20:00:00.000Z');
  const f = fixture();
  try {
    expect((await f.state(f.lab('start', { date: '2026-03-07' }, newYork))).logicalNow).toBe('2026-03-07T14:00:00.000Z');
    await f.ask('lab', 'Late winter garden question', newYork);
    expect((await f.state(f.lab('advance', { days: 1 }, newYork))).logicalNow).toBe('2026-03-08T13:00:00.000Z');
    const { frames } = await f.ask('lab', 'What did I ask yesterday?', newYork);
    expect(frames[1]).toMatchObject({ state: 'FOUND_NO_BASELINE', episodes: [{ preview: 'Late winter garden question' }],
      intervals: [{ startUtc: '2026-03-07T05:00:00.000Z', endUtc: '2026-03-08T05:00:00.000Z' }] });
    expect((await f.state(f.lab('advance', { toDate: '2026-10-31' }, newYork))).logicalNow).toBe('2026-10-31T13:00:00.000Z');
    expect((await f.state(f.lab('advance', { days: 1 }, newYork))).logicalNow).toBe('2026-11-01T14:00:00.000Z');
  } finally { f.close(); }
});

test('backward, same-day, malformed and out-of-order changes are rejected without moving the clock', async () => {
  const f = fixture();
  try {
    await f.lab('start', { date: '2026-11-10' });
    await refused(f.lab('advance', { toDate: '2026-11-09' }), 422, 'INVALID_LAB_DATE');
    await refused(f.lab('advance', { toDate: '2026-11-10' }), 422, 'INVALID_LAB_DATE');
    await refused(f.lab('advance', { toDate: '2101-01-01' }), 422, 'INVALID_LAB_DATE');
    await refused(f.lab('start', { date: '1999-12-31' }), 422, 'INVALID_LAB_DATE');
    for (const body of [{ days: -1 }, { days: 0 }, { days: 1.5 }, { toDate: '2026-02-30' }, {}, { days: 1, toDate: '2026-12-01' }]) {
      await refused(f.lab('advance', body), 422, 'INVALID_REQUEST');
    }
    await refused(f.lab('advance', { days: 1 }, 'Mars/Base'), 422, 'INVALID_TZ');
    await refused(f.post('/api/lab/reset', {}), 422, 'INVALID_REQUEST');
    await f.ask('lab', 'First question');
    await refused(f.lab('start', { date: '2026-11-20' }), 409, 'LAB_NOT_EMPTY');
    await refused(f.lab('sample'), 409, 'LAB_NOT_EMPTY');
    expect(await f.state()).toMatchObject({ logicalNow: '2026-11-10T03:30:00.000Z', epoch: 0, sample: false });
    // A real clock set backwards must not let the Lab step before its latest message.
    f.clock.real = '2026-12-01T10:00:00.000Z';
    await refused(f.lab('advance', { days: 1 }), 422, 'INVALID_LAB_DATE');
  } finally { f.close(); }
  const off = fixture({ labEnabled: false });
  try {
    await refused(off.app.request('/api/lab'), 404, 'NOT_FOUND');
    await refused(off.post('/api/conversations', { workspace: 'lab' }), 404, 'NOT_FOUND');
  } finally { off.close(); }
});

test('workspaces do not see each other, and reset removes every Lab row and nothing Live', async () => {
  const f = fixture();
  try {
    const live = await f.ask('live', 'Compare violet lamps');
    const before = await f.detail(live.id);
    await f.lab('sample');
    await f.ask('lab', 'Compare copper kettles');
    expect((await f.ask('live', 'What did I ask about copper kettles?')).frames[1]).toMatchObject({ state: 'NO_CONFIDENT_MATCH', episodes: [] });
    expect((await f.ask('lab', 'What did I ask about violet lamps?')).frames[1]).toMatchObject({ state: 'NO_CONFIDENT_MATCH', episodes: [] });
    const liveRows = f.rows('messages', "workspace='live'");
    expect(await f.state(f.reset())).toMatchObject({ logicalNow: realStart, epoch: 1, empty: true, sample: false });
    expect(await f.detail(live.id)).toEqual(before);
    expect(f.rows('messages', "workspace='live'")).toBe(liveRows);
    for (const table of ['conversations', 'turns', 'messages']) expect(f.rows(table, "workspace='lab'"), table).toBe(0);
    expect(f.rows('attempts', 'turn_id NOT IN (SELECT id FROM turns)')).toBe(0);
    expect(f.db.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
    f.db.exec("INSERT INTO messages_fts(messages_fts, rank) VALUES('integrity-check', 1)");
    expect(f.rows('messages_fts', "messages_fts MATCH 'kettles'")).toBe(1); // only the Live question that named them
    expect((await f.state(f.lab('start', { date: '2020-01-01' }))).logicalNow).toBe('2020-01-01T03:30:00.000Z');
  } finally { f.close(); }
});

test('Lab changes and Lab turns exclude each other while Live keeps working', async () => {
  const answer = held();
  const loading = held();
  const model: ModelProvider = { name: 'fake', models: ['scripted'], async *generate() { yield 'Started. '; await answer.wait; yield 'Done.'; } };
  const f = fixture({ model, loadSample: async () => { await loading.wait; return readLabSample(); } });
  try {
    const id = await f.create('lab');
    const running = await f.submit(id, 'hello');
    expect(running.status).toBe(200);
    for (const change of [f.lab('start', { date: '2026-11-03' }), f.lab('advance', { days: 1 }), f.lab('sample'), f.reset()]) {
      await refused(change, 409, 'LAB_BUSY');
    }
    answer.release();
    expect((await events(running)).at(-1)?.type).toBe('turn.completed');
    await f.reset();

    const lab = await f.create('lab');
    const sample = f.lab('sample');
    await vi.waitFor(async () => refused(f.lab('advance', { days: 1 }), 409, 'LAB_BUSY'));
    await refused(f.reset(), 409, 'LAB_BUSY');
    await refused(f.submit(lab, 'Hello'), 409, 'LAB_BUSY');
    await refused(f.post('/api/conversations', { workspace: 'lab' }), 409, 'LAB_BUSY');
    await refused(f.app.request('/api/conversations/' + lab, { method: 'DELETE' }), 409, 'LAB_BUSY');
    expect((await f.ask('live', 'hello')).frames.at(-1)?.type).toBe('turn.completed');
    loading.release();
    expect(await f.state(sample)).toMatchObject({ sample: true, empty: false, epoch: 1 });
    const steps = await Promise.all([f.lab('advance', { days: 1 }), f.lab('advance', { days: 1 })]);
    const moved = steps.filter(({ status }) => status === 200).length;
    expect((await f.state()).logicalNow).toBe(zonedInstant('2026-11-' + (24 + moved), '09:00:00', kolkata).toISOString());
  } finally { f.close(); }
});

test('a completion that outlives a reset is discarded and leaves no rows', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const answer = held();
  const model: ModelProvider = { name: 'fake', models: ['scripted'], async *generate() { yield 'Early text. '; await answer.wait; yield 'Late text.'; } };
  const f = fixture({ model });
  try {
    const id = await f.create('lab');
    const response = await f.submit(id, 'hello');
    await vi.waitFor(() => expect(f.rows('messages', "content LIKE 'Early text%'")).toBe(1));
    // The API refuses this reset. Calling the store directly reproduces another process resetting the shared database.
    f.repo.resetLab(realStart);
    const fresh = f.repo.create('lab', realStart);
    answer.release();
    expect((await events(response)).at(-1)).toMatchObject({ type: 'turn.error', code: 'CANCELLED', partialSaved: false });
    expect(warn).toHaveBeenCalledWith('stale_completion_discarded', expect.any(String));
    for (const table of ['turns', 'messages', 'attempts', 'citations', 'evidence']) expect(f.rows(table), table).toBe(0);
    expect(f.repo.list('lab')).toMatchObject([{ id: fresh }]);
  } finally { warn.mockRestore(); f.close(); }
});

test('an epoch change alone blocks finalisation of a turn admitted earlier', () => {
  const f = fixture();
  try {
    const id = f.repo.create('lab', realStart);
    const admitted = f.repo.admit({ conversationId: id, clientTurnId: 'x', text: 'Example', tz: 'UTC', route: 'undecided',
      logicalNow: new Date(realStart), realNow: realStart });
    if (admitted.kind !== 'admitted') throw Error('Not admitted');
    expect(f.repo.isCurrent(admitted.turn)).toBe(true);
    f.db.exec('UPDATE lab_state SET epoch=epoch+1');
    expect(f.repo.isCurrent(admitted.turn)).toBe(false);
    expect(f.repo.finish(admitted.turn, 'COMPLETED', 'complete', {})).toBe(false);
    expect(f.rows('messages', "status='streaming'")).toBe(1);
  } finally { f.close(); }
});

test('sample history is labelled, honest about its origin, read-only and removable', async () => {
  const sample = await readLabSample();
  expect(sample.episodes.length).toBeGreaterThanOrEqual(6);
  expect(new Set(sample.episodes.map(({ date }) => date)).size).toBeGreaterThanOrEqual(6);
  const f = fixture();
  try {
    expect(await f.state(f.lab('sample'))).toMatchObject({ sample: true, empty: false, logicalNow: '2026-11-24T03:30:00.000Z' });
    expect(f.rows('conversations', "origin='sample' AND workspace='lab'")).toBe(sample.episodes.length);
    expect(f.rows('messages', "origin<>'sample' OR workspace<>'lab'")).toBe(0);
    expect(f.rows('messages', "recorded_at<>'" + realStart + "'")).toBe(0);
    for (const table of ['turns', 'attempts', 'evidence', 'citations']) expect(f.rows(table), table).toBe(0);
    const id = (await (await f.app.request('/api/conversations?workspace=lab')).json() as { id: string }[])[0].id;
    await refused(f.submit(id, 'Continue this'), 409, 'SAMPLE_READ_ONLY');
    await refused(f.lab('sample'), 409, 'LAB_NOT_EMPTY');
    expect(await (await f.app.request('/api/conversations')).json()).toEqual([]);
    expect((await f.ask('live', 'What did I ask about Quillbase?')).frames[1]).toMatchObject({ episodes: [] });
    await f.reset();
    expect(f.rows('messages', "origin='sample'") + f.rows('conversations', "origin='sample'")).toBe(0);
  } finally { f.close(); }
  const broken = fixture({ loadSample: async () => ({ ...sample, episodes: [...sample.episodes, { ...sample.episodes[0], date: 'broken' }] }) });
  try {
    await refused(broken.lab('sample'), 500, 'INTERNAL');
    expect(broken.rows('conversations')).toBe(0);
    // The failed load released the Lab, so the next change is accepted.
    expect(await broken.state(broken.lab('advance', { days: 1 }))).toMatchObject({ sample: false, empty: true });
  } finally { broken.close(); }
});

test('a keyless Lab recalls earlier weekdays with zero provider attempts and correct dates', async () => {
  const f = fixture();
  try {
    await f.lab('sample');
    const { id, frames } = await f.ask('lab', 'What did I ask last Tuesday?');
    expect(frames.map(({ type }) => type)).toEqual(['turn.started', 'memory', 'answer.direct', 'turn.completed']);
    expect(frames[0]).toMatchObject({ workspace: 'lab', logicalNow: '2026-11-24T03:30:00.000Z', realNow: realStart });
    expect(frames[1]).toMatchObject({ state: 'FOUND_WITH_BASELINE', episodes: [
      { title: 'Quillbase backup schedule', origin: 'sample', logicalAt: '2026-11-17T10:15:00.000Z' },
      { title: 'Invoicing apps: Billfern vs Inkledger', origin: 'sample', logicalAt: '2026-11-17T05:30:00.000Z' },
    ] });
    expect(frames[3]).toMatchObject({ stats: { generations: 0, attempts: 0 } });
    const answer = (await f.detail(id)).messages.at(-1)!;
    expect(answer.content).toContain('Nov 17, 2026, 11:00');
    expect(answer.content).toContain('Sample answer (authored demonstration data)');
    expect(answer.content).not.toContain('Earlier answer');
    expect(answer.origin).toBe('real');
    await f.lab('advance', { days: 7 });
    expect((await f.ask('lab', 'What did I ask last Tuesday?')).frames[1]).toMatchObject({
      episodes: [{ preview: 'What did I ask last Tuesday?', logicalAt: '2026-11-24T03:30:00.000Z' }] });
    expect((await f.ask('lab', 'What did I ask on November 3?')).frames[1]).toMatchObject({
      episodes: [{ title: 'Team chat tools: Larkline vs Pebblechat' }] });
  } finally { f.close(); }
});

test('research inside the Lab stores real retrieval times and tells the model that the date is simulated', async () => {
  const systems: string[] = [];
  const model: ModelProvider = { ...fakeModel, async *research(input, signal) { systems.push(input.system); yield* fakeModel.research!(input, signal); } };
  const f = fixture({ model, fakeMode: true });
  try {
    await f.lab('start', { date: '2026-11-03' });
    const { id } = await f.ask('lab', 'What is the latest Continuum news?');
    const answer = (await f.detail(id)).messages.at(-1)!;
    expect(answer.logicalAt).toBe('2026-11-03T03:30:00.000Z');
    expect(answer.recordedAt).toBe(realStart);
    expect(answer.evidence).toMatchObject([{ retrievedAt: realStart, publishedAt: null }]);
    expect(systems[0]).toContain('3 November 2026');
    expect(systems[0]).toContain('This date is simulated. Web evidence is fetched live on 2026-12-22');
    systems.length = 0;
    await f.ask('live', 'What is the latest Continuum news?');
    expect(systems[0]).not.toContain('simulated');
  } finally { f.close(); }
});
