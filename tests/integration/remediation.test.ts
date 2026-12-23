// A failure before the first model or search request must still end the turn and free its conversation.
import { afterEach, expect, test, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../server/src/api/routes.ts';
import { LogicalClock, monotonic, wallClock } from '../../server/src/clock.ts';
import { DiagnosticDatabase, Repo } from '../../server/src/db/repo.ts';
import { fakeSearch } from '../../server/src/search/fake.ts';
import type { ModelProvider } from '../../server/src/llm/provider.ts';
import { detailSchema, eventSchema } from '../../shared/events.ts';

const open: (() => void)[] = [];
afterEach(() => { vi.restoreAllMocks(); while (open.length) open.pop()!(); });
function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'continuum-remediation-'));
  const repo = new Repo(dir, false, wallClock);
  open.push(() => { repo.close(); rmSync(dir, { recursive: true, force: true }); });
  let requests = 0;
  const model: ModelProvider = { name: 'scripted', models: ['lite'], async *generate() { requests++; yield 'Hello.'; } };
  const app = createApp({ model, search: fakeSearch(wallClock), repo, wall: wallClock, logical: new LogicalClock(repo, wallClock), monotonic, deadlineMs: 5000, fakeMode: false, hasGeminiKey: true, hasTavilyKey: true, labEnabled: true });
  const at = '2026-12-01T09:00:00.000Z';
  const old = repo.admit({ conversationId: repo.create('live', at), clientTurnId: 'seed', text: 'Compare Kestrelo plans', tz: 'UTC', route: 'research', logicalNow: new Date(at), realNow: at });
  if (old.kind !== 'admitted') throw Error(old.kind);
  repo.appendSentence(old.turn, 'Kestrelo Pro costs $20 per month [E1.1].', []);
  repo.saveEvidence(old.turn, [{ ref: 'E1', url: 'https://kestrelo.example/', title: 'Kestrelo', domain: 'kestrelo.example', domainMatch: 'none', entity: 'Kestrelo', query: 'q', sentences: ['Kestrelo Pro costs $20 per month.'], retrievedAt: at, publishedAt: null }], 'scripted');
  repo.finish(old.turn, 'COMPLETED', 'complete', { generations: 1, attempts: 1, modelUsed: 'lite', route: 'research', tFirstProgressMs: 0, tFirstAnswerTextMs: 1, tTotalMs: 2 });
  const sql = <T>(run: (db: DiagnosticDatabase) => T) => { const db = new DiagnosticDatabase(join(dir, 'continuum.db')); try { return run(db); } finally { db.close(); } };
  const id = repo.create('live', wallClock.nowIso());
  const post = (text: string, key: string) => app.request('/api/conversations/' + id + '/turns', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, tz: 'UTC', clientTurnId: key }) });
  const ask = async (text: string, key: string) => {
    const response = await post(text, key);
    expect(response.status).toBe(200);
    return (await response.text()).split(/\r?\n/).filter((line) => line.startsWith('data: ')).map((line) => eventSchema.parse(JSON.parse(line.slice(6))));
  };
  return { repo, sql, id, old: old.turn, post, ask, requests: () => requests, detail: async (target = id) => detailSchema.parse(await (await app.request('/api/conversations/' + target)).json()) };
}

const recheck = 'Has the Kestrelo price changed since our earlier comparison?';
test.each([
  ['memory retrieval', (db: ReturnType<typeof fixture>) => { vi.spyOn(db.repo, 'memory').mockImplementationOnce(() => { throw Error('damaged index'); }); }],
  ['loading the earlier answer', (db: ReturnType<typeof fixture>) => { vi.spyOn(db.repo, 'historicalAnswers').mockImplementationOnce(() => { throw Error('damaged row'); }); }],
  ['planning, because a stored row is damaged', (db: ReturnType<typeof fixture>) => { db.sql((sql) => sql.prepare('UPDATE evidence SET sentences_json=? WHERE message_id=?').run('{"not":"a list"}', db.old.assistantMessageId)); }],
])('a failure in %s ends the turn with an error and frees the conversation', async (_stage, damage) => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const db = fixture();
  damage(db);
  const events = await db.ask(recheck, 'first');
  expect([events[0].type, events.at(-1)]).toMatchObject(['turn.started', { type: 'turn.error', code: 'INTERNAL' }]);
  expect(events.filter(({ type }) => type === 'turn.error' || type === 'turn.completed')).toHaveLength(1);
  expect(db.requests()).toBe(0);
  expect(db.sql((sql) => sql.prepare("SELECT count(*) AS n FROM turns WHERE status='active'").get())).toMatchObject({ n: 0 });
  // The failed turn keeps its identity, so a repeated request is recognised instead of run again.
  expect((await db.post(recheck, 'first')).status).toBe(409);
  expect((await db.ask('hi, how are you?', 'second')).at(-1)!.type).toBe('turn.completed');
  expect((await db.detail()).messages.map(({ status }) => status)).toEqual(['complete', 'error', 'complete', 'complete']);
});

test('a source list or comparison that cannot be stored does not keep the turn open', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const db = fixture();
  vi.spyOn(db.repo, 'saveEvidence').mockImplementation(() => { throw Error('disk'); });
  const events = await db.ask(recheck, 'first');
  expect(events.filter(({ type }) => type === 'turn.error' || type === 'turn.completed')).toHaveLength(1);
  expect(db.repo.activeTurn(db.id)).toBeUndefined();
});

test('an address stored by an older version that cannot be linked no longer stops the conversation from opening', async () => {
  const db = fixture();
  db.sql((sql) => sql.prepare('UPDATE evidence SET url=?').run('http://10.0.0.8/page'));
  const { messages } = await db.detail(db.old.conversationId);
  expect(messages.at(-1)!.evidence).toMatchObject([{ url: '', title: 'Kestrelo' }]);
});
