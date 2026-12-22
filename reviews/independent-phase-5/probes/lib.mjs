// Shared setup for the follow-up probes. Scripted providers only, no network, temporary databases only.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../../../server/src/api/routes.ts';
import { LogicalClock, monotonic } from '../../../server/src/clock.ts';
import { Repo } from '../../../server/src/db/repo.ts';

globalThis.fetch = () => { throw new Error('Probes must not use the network.'); };
const cleanup = [];
export const tempDir = () => { const dir = mkdtempSync(join(tmpdir(), 'continuum-probe-')); cleanup.push(() => rmSync(dir, { recursive: true, force: true })); return dir; };
export const finish = () => { for (const step of cleanup.reverse()) step(); };
export const now = '2026-12-16T04:30:00.000Z';

export function world({ dir = tempDir(), hits = () => [], final = '', items } = {}) {
  const wall = { nowIso: () => now };
  const repo = new Repo(dir, false, wall);
  const calls = { model: 0, search: 0, systems: [] };
  const state = { hits, final, items };
  const model = { name: 'scripted', models: ['scripted'], acceptsOmittedTools: () => true,
    async *generate(input) { calls.model++; calls.systems.push(input.system); yield 'Scripted chat.'; },
    async *research(input) {
      calls.model++; calls.systems.push(input.system);
      if (input.output) { yield JSON.stringify({ elements: state.items ?? [] }); yield { calls: [], messages: [] }; return; }
      if (!input.messages.some(({ role }) => role === 'tool')) {
        const wanted = [].concat(state.entities ?? 'Harborbase').map((entity, i) => ({ id: 'c' + i, entity, query: entity + ' current facts' }));
        yield { calls: wanted, messages: [{ role: 'assistant', content: wanted.map(({ id, entity, query }) => ({ type: 'tool-call', toolCallId: id, toolName: 'web_search', input: { entity, query } })) }] };
        return;
      }
      yield state.final; yield { calls: [], messages: [] };
    } };
  const search = { name: 'scripted', async search(query) { calls.search++; return state.hits(query).map((hit, i) => ({ title: 'Harborbase overview', url: 'https://now.example/page', score: 1 - i / 100, publishedAt: null, retrievedAt: now, ...hit })); } };
  const app = createApp({ repo, model, search, wall, logical: new LogicalClock(repo, wall), monotonic, deadlineMs: 30_000, retryDelayMs: 1, fakeMode: false, hasGeminiKey: true, hasTavilyKey: true, labEnabled: true });
  cleanup.push(() => { try { repo.close(); } catch { /* Already closed. */ } });
  return { dir, repo, app, calls, state };
}

export function seed(w, { q, a, evidence, at = '2026-12-14T05:00:00.000Z' }) {
  const conversationId = w.repo.create('live', at);
  const { turn } = w.repo.admit({ conversationId, clientTurnId: 'seed', text: q, tz: 'Asia/Kolkata', route: 'research', logicalNow: new Date(at), realNow: at });
  w.repo.append(turn, a);
  if (evidence) w.repo.saveEvidence(turn, [{ ref: 'E1', url: 'https://history.example/page', title: 'Harborbase archive', domain: 'history.example', domainMatch: 'none', entity: 'Harborbase', query: 'q', sentences: evidence, retrievedAt: at, publishedAt: null }], 'scripted');
  w.repo.finish(turn, 'COMPLETED', 'complete', { generations: 1, attempts: 1, modelUsed: 'scripted', route: 'research', tFirstProgressMs: 0, tFirstAnswerTextMs: 1, tTotalMs: 2 });
  return { conversationId, answerId: turn.assistantMessageId };
}

export const post = (w, path, body, headers = {}) => w.app.request(new Request('http://127.0.0.1:8787' + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) }));
export async function ask(w, text, conversationId) {
  conversationId ??= (await (await post(w, '/api/conversations', { workspace: 'live' })).json()).id;
  const response = await post(w, `/api/conversations/${conversationId}/turns`, { text, tz: 'Asia/Kolkata', clientTurnId: 'turn-' + Math.random() });
  const raw = await response.text();
  const events = raw.split('\n').filter((line) => line.startsWith('data:')).map((line) => JSON.parse(line.slice(5)));
  const detail = await (await w.app.request('/api/conversations/' + conversationId)).json();
  const saved = detail.messages?.at(-1);
  return { conversationId, http: response.status, body: events.length ? undefined : raw, events, detail, saved, text: saved?.content,
    comparison: events.find(({ type }) => type === 'comparison')?.comparison, error: events.find(({ type }) => type === 'turn.error')?.code };
}
export const side = (value, cites, more = {}) => ({ value, numericClaim: null, currency: 'USD', unit: null, period: 'month', variant: null, region: null, conditions: [], cites, ...more });
export const rows = (r) => r.comparison?.rows.map(({ entity, attribute, verdict, basis, reasons, statement, now: current }) => ({ entity, attribute, verdict, basis, reasons, statement, now: current.map(({ value, refs }) => value.raw + ' ' + refs) }));
