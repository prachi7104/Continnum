// Serves the real API over an isolated store whose earlier answers may be a baseline. Models and search are scripted.
import { serve } from '@hono/node-server';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { createApp } from '../server/src/api/routes.ts';
import { LogicalClock, monotonic, wallClock } from '../server/src/clock.ts';
import { Repo } from '../server/src/db/repo.ts';
import { ModelFailure, type ModelProvider } from '../server/src/llm/provider.ts';
import type { SearchProvider } from '../server/src/search/provider.ts';

const repo = new Repo(mkdtempSync(join(tmpdir(), 'continuum-e2e-recheck-')), false, wallClock);
const seed = (question: string, answer: string, at: string, sentence: string) => {
  const admitted = repo.admit({ conversationId: repo.create('live', at), clientTurnId: 'seed', text: question, tz: 'UTC', route: 'research', logicalNow: new Date(at), realNow: at });
  if (admitted.kind !== 'admitted') throw new Error(admitted.kind);
  repo.appendSentence(admitted.turn, answer, []);
  repo.saveEvidence(admitted.turn, [{ ref: 'E1', url: 'https://hosting.example/old', title: 'Old price page', domain: 'hosting.example', domainMatch: 'none', entity: 'Hostly', query: 'q', sentences: [sentence], retrievedAt: at, publishedAt: null }], 'scripted');
  repo.finish(admitted.turn, 'COMPLETED', 'complete', { generations: 2, attempts: 2, modelUsed: 'scripted', route: 'research', tFirstProgressMs: 0, tFirstAnswerTextMs: 1, tTotalMs: 2 });
};
seed('Compare Hostly and Mistly', 'Hostly costs $20 per month [E1.1]. Mistly costs $8 per month.', '2026-12-01T09:00:00.000Z', 'Hostly costs $20 per month.');
seed('Compare Zedbox and Brokenly', 'Zedbox costs $5 per month [E1.1]. Brokenly costs $6 per month.', '2026-12-01T12:00:00.000Z', 'Zedbox costs $5 per month.');

const side = (value: string, cites: string[]) => ({ value, numericClaim: null, currency: null, unit: null, period: null, variant: null, region: null, conditions: [], cites });
const item = (entity: string, ref: string, then: string, now: [string, string][]) => ({ entity, attribute: 'price', baselineRefs: [ref], then: side(then, [ref]), nowObservations: now.map(([value, cite]) => side(value, [cite])), modelVerdict: 'unchanged', note: '' });
const model: ModelProvider = {
  name: 'scripted', models: ['scripted'], acceptsOmittedTools: () => true, async *generate() { yield 'Hello.'; },
  async *research(input, signal) {
    await wait(250, undefined, { signal });
    const first = input.system.includes('Hostly') ? ['Hostly', 'Mistly'] : ['Zedbox', 'Brokenly'];
    if (input.output) {
      if (first[0] === 'Zedbox') throw new ModelFailure('http', 429);
      yield JSON.stringify({ elements: [item('Hostly', 'H1.1', '$20', [['$24', 'E1.1']]), item('Mistly', 'H1.2', '$8', [['$8', 'E2.1'], ['$11', 'E3.1']])] });
      yield { calls: [], messages: [] };
      return;
    }
    const calls = first.map((entity) => ({ id: entity, entity, query: entity + ' price' }));
    yield { calls, messages: [{ role: 'assistant', content: calls.map(({ id, entity, query }) => ({ type: 'tool-call', toolCallId: id, toolName: 'web_search', input: { entity, query } })) }] };
  },
};
const pages: Record<string, string[]> = { Hostly: ['Hostly costs $24 per month.'], Mistly: ['Mistly costs $8 per month.', 'Mistly costs $11 per month.'], Zedbox: ['Zedbox costs $5 per month.'] };
const search: SearchProvider = { name: 'scripted', async search(query, signal) {
  await wait(700, undefined, { signal });
  const name = query.split(' ')[0];
  return (pages[name] ?? []).map((content, index) => ({ url: `https://${name.toLowerCase()}${index + 1}.example/`, title: name + ' price page ' + (index + 1), content, score: 1 - index / 10, publishedAt: null, retrievedAt: wallClock.nowIso() }));
} };
const app = createApp({ repo, model, search, wall: wallClock, logical: new LogicalClock(repo, wallClock), monotonic, deadlineMs: 30_000, fakeMode: false, hasGeminiKey: false, hasTavilyKey: false, labEnabled: false });
serve({ fetch: app.fetch, hostname: '127.0.0.1', port: 18788 });
