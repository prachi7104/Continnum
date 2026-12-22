// Runs one owner-authorized live stage with production timing, a hard request cap and a one-shot receipt.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { eventSchema, type TurnEvent } from '../shared/events.ts';
import { createApp } from '../server/src/api/routes.ts';
import { LogicalClock, monotonic, wallClock } from '../server/src/clock.ts';
import { Repo } from '../server/src/db/repo.ts';
import { geminiModel, modelFailure } from '../server/src/llm/gemini.ts';
import { qualifiedGeminiModels } from '../server/src/llm/gemini-models.ts';
import { tavily } from '../server/src/search/tavily.ts';
import { gradeTurn, observe, passes, type Expectation, type Grades } from './evaluation-rubric.ts';
import type { SearchHit } from '../server/src/search/provider.ts';

type Case = { question: string; hosts: string[]; expected?: RegExp; caps: Caps; expectation: Expectation };
type Caps = { gemini: number; tavily: number };
const turnCaps = { gemini: 3, tavily: 2 };
// Expected values were read from the official pages on 22 December 2026. Recheck them on the day of a run.
export const cases = {
  fact: { question: 'What is the default setting for SQLITE_MAX_COLUMN across SQLite versions?',
    hosts: ['sqlite.org', 'www.sqlite.org'], expected: /\b2,?000\b/, caps: turnCaps,
    expectation: { kind: 'answer', hosts: ['sqlite.org', 'www.sqlite.org'], value: /\b2,?000\b/, stated: [/SQLITE_MAX_COLUMN/, /\bdefault/i] } },
  pricing: { question: 'What is the current monthly price of the Supabase Pro plan?',
    hosts: ['supabase.com', 'www.supabase.com'], expected: /\$25\b/, caps: turnCaps,
    expectation: { kind: 'answer', hosts: ['supabase.com', 'www.supabase.com'], value: /\$25\b/, stated: [/\bPro\b/, /month/i, /\b(?:from|start\w*)\b/i] } },
  // The product is invented, so any sourced price would be wrong.
  insufficient: { question: 'What is the current monthly price of the Veltrane Ledger Pro plan?', hosts: [], caps: turnCaps,
    expectation: { kind: 'abstain', hosts: [], forbidden: /\p{Sc}\s?\d/u } },
} satisfies Record<string, Case>;
export type Stage = 'connectivity' | keyof typeof cases;
export const stages: Stage[] = ['connectivity', 'fact', 'pricing', 'insufficient'];
const connectivityCaps = { gemini: qualifiedGeminiModels.length, tavily: 0 };

type RequestRecord = { provider: keyof Caps; model?: string; at: string; status?: number; providerCode?: string;
  headersMs?: number; firstBodyMs?: number; endMs?: number; failed?: true };

export function cappedTransport(caps: Caps, request: typeof fetch) {
  const records: RequestRecord[] = [];
  const transport: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const model = /\/models\/([\w.-]+):streamGenerateContent$/.exec(url.pathname)?.[1];
    const provider = url.hostname === 'generativelanguage.googleapis.com' && model ? 'gemini'
      : url.href === 'https://api.tavily.com/search' ? 'tavily' : undefined;
    if (!provider || records.filter((record) => record.provider === provider).length >= caps[provider]) {
      throw new Error('Live evaluation refused a request outside its allocation');
    }
    // Counted before dispatch, so a failed request still uses the allocation.
    const record: RequestRecord = { provider, ...(model ? { model } : {}), at: wallClock.nowIso() };
    records.push(record);
    const started = monotonic.ms();
    const elapsed = () => Math.round(monotonic.ms() - started);
    let response: Response;
    try { response = await request(input, init); }
    catch (error) { record.failed = true; record.endMs = elapsed(); throw error; }
    record.status = response.status;
    record.headersMs = elapsed();
    if (!response.ok || !response.body) {
      const text = await response.text();
      // Keep only the provider's status name. Error messages can contain account details.
      record.providerCode = /"status"\s*:\s*"([A-Z_]+)"/.exec(text)?.[1];
      record.endMs = elapsed();
      return new Response(text, { status: response.status, headers: response.headers });
    }
    const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) { record.firstBodyMs ??= elapsed(); controller.enqueue(chunk); },
      flush() { record.endMs = elapsed(); },
    }));
    return new Response(body, { status: response.status, headers: response.headers });
  };
  return { transport, records };
}

/** Provider health and answer quality are separate verdicts. A refusal can be a healthy, correct result. */
export function assess(stage: keyof typeof cases, events: readonly TurnEvent[]) {
  const { hosts, expected }: Case = cases[stage];
  const last = events.at(-1);
  const searched = events.some((event) => event.type === 'search.finished' && !event.error);
  const connectivity = last?.type === 'turn.completed' && searched ? 'pass' : 'fail';
  const sources = events.flatMap((event) => event.type === 'sources' ? event.sources : []);
  const sourced = events.filter((event) => event.type === 'answer.sentence').filter(({ support }) => support === 'sourced');
  let answer: 'pass' | 'withheld' | 'wrong' | 'not_reached';
  if (connectivity === 'fail') answer = 'not_reached';
  else if (!expected) answer = sourced.some(({ text }) => /\p{Sc}\s?\d/u.test(text)) ? 'wrong' : 'pass';
  else if (!sourced.length) answer = 'withheld';
  else answer = sourced.some(({ text, refs }) => expected.test(text) && refs.some((ref) =>
    hosts.includes(sources.find((source) => source.ref === ref.split('.')[0])?.domain ?? ''))) ? 'pass' : 'wrong';
  return { connectivity, answer, terminal: last?.type === 'turn.error' ? last.code : last?.type ?? 'none' };
}

export async function runStage(stage: Stage, root: string, keys: { gemini: string; tavily: string }, request: typeof fetch = fetch) {
  if (!keys.gemini || !keys.tavily) throw new Error('Both provider keys are required.');
  if (stage !== 'connectivity') {
    const health = JSON.parse(readFileSync(join(root, 'connectivity', 'result.json'), 'utf8')) as { connectivity: string };
    if (health.connectivity !== 'pass') throw new Error('Connectivity has not passed for this run.');
  }
  const dir = join(root, stage);
  mkdirSync(dirname(dir), { recursive: true });
  // Exclusive creation: a stage can never spend its allocation twice.
  mkdirSync(dir);
  const caps = stage === 'connectivity' ? connectivityCaps : cases[stage].caps;
  const { transport, records } = cappedTransport(caps, request);
  const model = geminiModel(keys.gemini, qualifiedGeminiModels, transport);
  let result: { connectivity: string; answer?: string; terminal?: string; grades?: Grades };
  let details: object;
  if (stage === 'connectivity') {
    const models = [];
    for (const name of qualifiedGeminiModels) {
      const started = monotonic.ms();
      let firstTextMs: number | null = null;
      let outcome = 'ok';
      try {
        for await (const text of model.generate({ model: name, system: 'Reply briefly.', messages: [{ role: 'user', content: 'Name one primary color.' }] },
          AbortSignal.timeout(30_000))) if (text) firstTextMs ??= Math.round(monotonic.ms() - started);
        if (firstTextMs === null) outcome = 'empty';
      } catch (error) {
        const failure = modelFailure(error);
        outcome = error instanceof DOMException ? 'timeout' : failure.kind + (failure.status ? ' ' + failure.status : '');
      }
      models.push({ name, outcome, firstTextMs });
    }
    // Only the preferred model is needed to continue. The second row shows whether fallback is usable.
    result = { connectivity: models[0].outcome === 'ok' ? 'pass' : 'fail' };
    details = { models };
  } else {
    const repo = new Repo(dir, false, wallClock);
    const drafts: { model: string; mode: string; text: string }[] = [];
    const searches: { query: string; hits: SearchHit[] }[] = [];
    const search = tavily(keys.tavily, wallClock, transport);
    try {
      const app = createApp({ repo, wall: wallClock, logical: new LogicalClock(repo, wallClock), monotonic, deadlineMs: 30_000,
        fakeMode: false, labEnabled: false, hasGeminiKey: true, hasTavilyKey: true,
        turnLimits: { generations: 2, rounds: 1, queries: 2, roundQueries: 2, extraAttempts: 1, retrySearch: false },
        model: { ...model, async *research(input, signal) {
          const draft = { model: input.model, mode: input.mode, text: '' };
          drafts.push(draft);
          for await (const chunk of model.research!(input, signal)) {
            if (typeof chunk === 'string') draft.text += chunk;
            yield chunk;
          }
        } },
        search: { name: search.name, async search(query, signal) {
          const hits = await search.search(query, signal);
          searches.push({ query, hits });
          return hits;
        } } });
      const response = await app.request('/api/conversations/' + repo.create('live', wallClock.nowIso()) + '/turns', { method: 'POST',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: cases[stage].question, tz: 'UTC', clientTurnId: stage }) });
      const events = (await response.text()).split('\n').filter((line) => line.startsWith('data: ')).map((line) => eventSchema.parse(JSON.parse(line.slice(6))));
      result = { ...assess(stage, events), grades: gradeTurn(cases[stage].expectation, observe(events)) };
      details = { question: cases[stage].question, events, drafts, searches };
    } finally { repo.close(); }
  }
  const used = { gemini: records.filter(({ provider }) => provider === 'gemini').length, tavily: records.filter(({ provider }) => provider === 'tavily').length };
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ stage, caps, used, ...result, ...details, requests: records }, null, 2) + '\n');
  return { ...result, used };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [stage, runId] = process.argv.slice(2);
  if (!stages.includes(stage as Stage) || !/^[a-z0-9-]{1,40}$/.test(runId ?? '')) {
    console.error('Usage: live-evaluation.ts <' + stages.join('|') + '> <run-id>. This sends live provider requests.');
    process.exitCode = 1;
  } else {
    try {
      const result = await runStage(stage as Stage, resolve('tmp/live-evaluation', runId), {
        gemini: process.env.GEMINI_API_KEY?.trim() ?? '', tavily: process.env.TAVILY_API_KEY?.trim() ?? '' });
      console.log(JSON.stringify({ stage, connectivity: result.connectivity, answer: result.answer, grades: result.grades, used: result.used }));
      process.exitCode = result.connectivity === 'pass' && (stage === 'connectivity' || (result.answer === 'pass' && result.grades !== undefined && passes(result.grades))) ? 0 : 1;
    } catch {
      console.error('The stage did not run. Check both keys, that connectivity passed for this run id, and that the stage has not run before.');
      process.exitCode = 1;
    }
  }
}
