// Checks what the user is told when research cannot answer, and that each cause stays distinct.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { createApp } from '../../server/src/api/routes.ts';
import { LogicalClock, monotonic, wallClock } from '../../server/src/clock.ts';
import { Repo } from '../../server/src/db/repo.ts';
import { ModelFailure, type ModelProvider } from '../../server/src/llm/provider.ts';
import { SearchFailure } from '../../server/src/search/provider.ts';
import { eventSchema, statsSchema } from '../../shared/events.ts';

type Page = { url: string; title: string; content: string };
const other: Page = { url: 'https://ledger.example/', title: 'Ledger pricing', content: 'Ledger Pro costs $9 per month.' };
const price = 'What is the current monthly price of the Veltrane Pro plan?';
const refusal = 'The evidence does not contain information about the monthly price of the Veltrane Pro plan.';

async function ask(question: string, pages: Page[] | 'error', draft: string | 'provider_error', entities = ['Veltrane']) {
  const dir = mkdtempSync(join(tmpdir(), 'continuum-abstain-'));
  const repo = new Repo(dir, true, wallClock);
  const calls = entities.map((entity) => ({ id: entity, query: entity + ' price', entity }));
  const model: ModelProvider = { name: 'fake', models: ['lite'], async *generate() { yield 'unused'; },
    async *research(input) {
      if (!input.messages.some(({ role }) => role === 'tool')) {
        yield { calls, messages: [{ role: 'assistant', content: calls.map(({ id, query, entity }) =>
          ({ type: 'tool-call' as const, toolCallId: id, toolName: 'web_search', input: { query, entity } })) }] };
        return;
      }
      if (draft === 'provider_error') throw new ModelFailure('http', 400);
      yield draft;
      yield { calls: [], messages: [] };
    } };
  const app = createApp({ repo, model, wall: wallClock, logical: new LogicalClock(repo, wallClock), monotonic, deadlineMs: 20_000,
    fakeMode: true, hasGeminiKey: false, hasTavilyKey: true, labEnabled: false,
    search: { name: 'fake', async search() {
      if (pages === 'error') throw new SearchFailure(432);
      return pages.map((page, i) => ({ ...page, score: 1 - i / 10, publishedAt: null, retrievedAt: wallClock.nowIso() }));
    } } });
  const id = repo.create('live', wallClock.nowIso());
  try {
    const response = await app.request('/api/conversations/' + id + '/turns', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: question, tz: 'UTC', clientTurnId: 'a' }) });
    const events = (await response.text()).split('\n').filter((line) => line.startsWith('data: ')).map((line) => eventSchema.parse(JSON.parse(line.slice(6))));
    const saved = repo.detail(id)!.messages.at(-1)!;
    return { events, last: events.at(-1), content: saved.content, stats: statsSchema.parse(saved.stats), code: saved.terminalCode };
  } finally { repo.close(); rmSync(dir, { recursive: true, force: true }); }
}

test('insufficient evidence gets a clear limitation, with withheld drafts kept as details', async () => {
  const result = await ask(price, [other], refusal);
  expect(result.content).toBe("I couldn't establish a reliable price from the sources I found.");
  expect(result.stats).toMatchObject({ limitation: 'insufficient_evidence', withheld: 1 });
  expect(result.events).toContainEqual(expect.objectContaining({ type: 'answer.withheld', count: 1 }));
  expect(result.last?.type).toBe('turn.completed');
});

test('the limitation names what was asked for', async () => {
  const page = { ...other, content: 'Veltrane is a ledger.' };
  expect((await ask('What is the latest version of Veltrane?', [page], 'The latest version is 9 [E1.1].')).content).toContain('a reliable version');
  expect((await ask('When was Veltrane 4 released?', [page], 'It was released in 2024 [E1.1].')).content).toContain('a reliable date');
  expect((await ask('Who is the current CEO of Veltrane?', [page], 'The CEO is Jo Park [E1.1].')).content).toContain('a reliable answer');
});

test('a sourced sentence that does not contain the requested price is not treated as the answer', async () => {
  const result = await ask(price, [{ ...other, title: 'Veltrane', content: 'Veltrane Pro includes audit exports.' }], 'Veltrane Pro includes audit exports [E1.1].');
  expect(result.content).toContain('Veltrane Pro includes audit exports. [E1.1]');
  expect(result.content).toContain("I couldn't establish a reliable price");
  expect(result.stats.limitation).toBe('insufficient_evidence');
});

test('conflicting evidence is described as a conflict and both values stay cited', async () => {
  const pages = [{ url: 'https://veltrane.example/', title: 'Veltrane', content: 'Veltrane Pro costs $18 per month.' },
    { url: 'https://reseller.example/', title: 'Reseller', content: 'Veltrane Pro costs $20 per month.' }];
  for (const draft of ['Veltrane Pro costs $18 per month [E1.1].', 'Veltrane Pro costs $18 per month [E1.1]. Veltrane Pro costs $20 per month [E2.1].', refusal]) {
    const result = await ask(price, pages, draft);
    expect(result.content).toContain("The sources I found disagree, so I couldn't confirm one price.");
    expect(result.stats.limitation).toBe('conflicting_evidence');
    if (draft !== refusal) expect(result.content).toMatch(/\$18[\s\S]*\[E1\.1\][\s\S]*\$20[\s\S]*\[E2\.1\]/);
  }
});

test('a search that works but finds nothing is not reported as unavailable', async () => {
  const empty = await ask(price, [], refusal);
  expect(empty.content).toBe("My search returned no usable sources, so I couldn't establish a reliable price.");
  expect(empty).toMatchObject({ code: 'COMPLETED', stats: { limitation: 'no_results' } });
  const down = await ask(price, 'error', refusal);
  expect(down.content).toContain("couldn't search the web");
  expect(down.code).toBe('SEARCH_UNAVAILABLE');
  expect(down.stats.limitation).toBeUndefined();
});

test('a provider failure is not described as missing evidence', async () => {
  const result = await ask(price, [other], 'provider_error');
  expect(result.last).toMatchObject({ type: 'turn.error', code: 'PROVIDER_UNAVAILABLE', message: expect.stringContaining('model') });
  expect(result.content).not.toMatch(/couldn't establish|sources I found/);
  expect(result.stats.limitation).toBeUndefined();
});

test('finding nothing is never turned into a claim that the product does not exist', async () => {
  for (const claim of ['Veltrane does not exist.', 'There is no such product as Veltrane Pro.', 'Veltrane Pro appears to be fictional.', "Veltrane isn't a real product."]) {
    const result = await ask(price, [other], claim);
    expect(result.content).toBe("I couldn't establish a reliable price from the sources I found.");
  }
});

test('only the unanswered subject is named when another one was answered', async () => {
  const result = await ask('What are the current Acme and Veltrane prices?', [{ url: 'https://acme.com/', title: 'Acme', content: 'Acme costs $12 per month.' }],
    'Acme costs $12 per month [E1.1].', ['Acme', 'Veltrane']);
  expect(result.content).toContain('Acme costs $12 per month. [E1.1]');
  expect(result.content).toContain("I couldn't establish a reliable price for Veltrane from the sources I found.");
});

test('a complete answer has no limitation', async () => {
  const result = await ask('What is the current Acme price?', [{ url: 'https://acme.com/', title: 'Acme', content: 'Acme costs $12 per month.' }],
    'Acme costs $12 per month [E1.1].', ['Acme']);
  expect(result.content).toBe('Acme costs $12 per month. [E1.1]');
  expect(result.stats.limitation).toBeUndefined();
});
