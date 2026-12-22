// Covers provider recovery within one turn. Every provider here is scripted.
import { expect, test } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../../server/src/api/routes.ts';
import { LogicalClock, monotonic, wallClock } from '../../server/src/clock.ts';
import { DiagnosticDatabase, Repo } from '../../server/src/db/repo.ts';
import { geminiModel } from '../../server/src/llm/gemini.ts';
import { firstByteMs, roundReserveMs, TurnBudget } from '../../server/src/engine/budget.ts';
import { ModelFailure, type ModelProvider } from '../../server/src/llm/provider.ts';
import { eventSchema } from '../../shared/events.ts';

type Reply = 'timeout' | 'ok' | number;
// Replies are consumed per physical attempt. Search is requested until a tool result is present.
async function research(models: string[], replies: Reply[], { deadlineMs = 20_000, retryDelayMs = 1, abortAfterMs = 0, fastest = {} as Record<string, number> } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'continuum-recovery-'));
  const repo = new Repo(dir, true, wallClock);
  const queue = [...replies];
  const model: ModelProvider = {
    name: 'fake', models, acceptsOmittedTools: () => true, fastestFirstOutputMs: (name) => fastest[name],
    async *generate() { await Promise.resolve(); yield 'unused'; },
    async *research(input, signal) {
      const reply = queue.shift() ?? 'ok';
      if (reply === 'timeout') await wait(10_000, undefined, { signal });
      if (typeof reply === 'number') throw new ModelFailure('http', reply);
      if (input.messages.some(({ role }) => role === 'tool')) {
        yield 'Acme costs $12 per month [E1.1].';
        yield { calls: [], messages: [] };
        return;
      }
      const call = { id: 'search', query: 'Acme price', entity: 'Acme' };
      yield { calls: [call], messages: [{ role: 'assistant', content: [{ type: 'tool-call', toolName: 'web_search',
        toolCallId: call.id, input: { query: call.query, entity: call.entity } }] }] };
    },
  };
  const app = createApp({ repo, model, wall: wallClock, logical: new LogicalClock(repo, wallClock), monotonic, deadlineMs,
    firstByteTimeoutMs: 40, retryDelayMs, fakeMode: true, hasGeminiKey: false, hasTavilyKey: true, labEnabled: false,
    search: { name: 'fake', async search() {
      return [{ url: 'https://acme.com/', title: 'Acme', content: 'Acme costs $12 per month.', score: 1, publishedAt: null, retrievedAt: wallClock.nowIso() }];
    } } });
  const id = repo.create('live', wallClock.nowIso());
  const stop = new AbortController();
  try {
    if (abortAfterMs) setTimeout(() => stop.abort(), abortAfterMs);
    const response = await app.request('/api/conversations/' + id + '/turns', { method: 'POST', signal: stop.signal,
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'What is the current Acme price?', tz: 'UTC', clientTurnId: 'a' }) });
    const body = await response.text().catch(() => '');
    for (let i = 0; i < 100 && repo.activeTurn(id); i++) await wait(10);
    const events = body.split('\n').filter((line) => line.startsWith('data: ')).map((line) => eventSchema.parse(JSON.parse(line.slice(6))));
    const db = new DiagnosticDatabase(join(dir, 'continuum-fake.db'), { readOnly: true });
    try {
      const attempts = db.prepare("SELECT model, outcome, http_status AS status FROM attempts WHERE kind='generation' ORDER BY rowid").all()
        .map(({ model, outcome, status }) => [model, status ?? outcome].join(' '));
      return { last: events.at(-1), attempts, terminal: repo.detail(id)?.messages.at(-1)?.terminalCode };
    } finally { db.close(); }
  } finally { repo.close(); rmSync(dir, { recursive: true, force: true }); }
}

test('a 503 is retried once on the same model, then hands over to the next model', async () => {
  const once = await research(['lite', 'flash'], [503]);
  expect(once.attempts).toEqual(['lite 503', 'lite ok', 'lite ok']);
  expect(once.last).toMatchObject({ type: 'turn.completed', stats: { attempts: 3, generations: 2 } });
  const twice = await research(['lite', 'flash'], [503, 503]);
  expect(twice.attempts).toEqual(['lite 503', 'lite 503', 'flash ok', 'flash ok']);
  expect(twice.last?.type).toBe('turn.completed');
});

test('a single configured model still gets its one retry, and no more', async () => {
  expect((await research(['lite'], [503])).last?.type).toBe('turn.completed');
  const failed = await research(['lite'], [503, 503]);
  expect(failed.attempts).toEqual(['lite 503', 'lite 503']);
  expect(failed.last).toMatchObject({ type: 'turn.error', code: 'PROVIDER_UNAVAILABLE' });
});

test('quota and missing-model responses move on without repeating the same request', async () => {
  for (const status of [429, 404]) {
    expect((await research(['lite', 'flash'], [status])).attempts).toEqual(['lite ' + status, 'flash ok', 'flash ok']);
    expect((await research(['lite'], [status])).attempts).toEqual(['lite ' + status]);
  }
});

test('a model that timed out is not tried first again later in the same turn', async () => {
  const result = await research(['lite', 'flash'], ['timeout']);
  expect(result.attempts).toEqual(['lite first_byte', 'flash ok', 'flash ok']);
  expect(result.last).toMatchObject({ type: 'turn.completed', stats: { attempts: 3 } });
});

test('retries share the two extra physical attempts with fallback', async () => {
  const result = await research(['lite', 'flash', 'third'], [503, 503, 503]);
  expect(result.attempts).toEqual(['lite 503', 'lite 503', 'flash 503']);
  expect(result.last?.type).toBe('turn.error');
});

test('no retry starts when its delay would leave too little of the deadline', async () => {
  expect((await research(['lite'], [503], { deadlineMs: 6_500, retryDelayMs: 1_000 })).attempts).toEqual(['lite 503']);
});

test('cancelling during the retry delay ends the turn without another request', async () => {
  const result = await research(['lite'], [503], { retryDelayMs: 5_000, abortAfterMs: 150 });
  expect(result.attempts).toEqual(['lite 503']);
  expect(result.terminal).toBe('CANCELLED');
});

test('the first-byte limit covers measured latency and still leaves room to recover', () => {
  // Completed Flash Lite requests recorded in November 2026, in milliseconds.
  const measured = [1365, 7207, 7593, 1041, 6074, 5115, 6035, 11071];
  expect(Math.max(...measured)).toBeLessThan(firstByteMs);
  const clock = { now: 0, ms() { return this.now; } };
  const budget = new TurnBudget(clock, 30_000);
  clock.now = firstByteMs;
  expect(budget.canFallback()).toBe(true);
});

test('a second search round needs time for a request, a search and the answer', () => {
  const clock = { now: 0, ms() { return this.now; } };
  expect(new TurnBudget(clock, 5_000).isFinal()).toBe(false);
  const budget = new TurnBudget(clock, 30_000);
  budget.generations = 2;
  budget.rounds = 1;
  clock.now = 30_000 - roundReserveMs - 1;
  expect(budget.isFinal()).toBe(false);
  clock.now++;
  expect(budget.isFinal()).toBe(true);
});

test('a fallback that cannot answer inside the first-output limit is skipped, not waited for', async () => {
  const fastest = { slow: 60 };
  const timedOut = await research(['lite', 'slow'], ['timeout'], { fastest });
  expect(timedOut.attempts).toEqual(['lite first_byte']);
  expect(timedOut.last).toMatchObject({ type: 'turn.error', code: 'PROVIDER_UNAVAILABLE' });
  expect((await research(['lite', 'slow', 'third'], [429], { fastest })).attempts).toEqual(['lite 429', 'third ok', 'third ok']);
  // The same model keeps its one server-error retry.
  expect((await research(['lite', 'slow'], [503], { fastest })).attempts).toEqual(['lite 503', 'lite ok', 'lite ok']);
});

test('a slow model still runs when the owner configures it first', async () => {
  const result = await research(['slow', 'lite'], [], { fastest: { slow: 60 } });
  expect(result.attempts).toEqual(['slow ok', 'slow ok']);
});

test('recorded latency rules out Gemini 3.6 Flash as a fallback and keeps Flash Lite', () => {
  const model = geminiModel('key', ['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
  expect(model.fastestFirstOutputMs?.('gemini-3.6-flash')).toBeGreaterThan(firstByteMs);
  expect(model.fastestFirstOutputMs?.('gemini-3.5-flash-lite')).toBeLessThan(firstByteMs);
});
