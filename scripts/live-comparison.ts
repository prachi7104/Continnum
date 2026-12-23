// Runs the three owner-authorized comparison stages. Every request is written to a ledger before it is sent, and nothing can run twice.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { verdictLabel, type ComparisonRow, type ComparisonView } from '../shared/comparison.ts';
import { eventSchema, type EvidenceSource, type TurnEvent } from '../shared/events.ts';
import { createApp } from '../server/src/api/routes.ts';
import { LogicalClock, monotonic, wallClock } from '../server/src/clock.ts';
import { DiagnosticDatabase, Repo } from '../server/src/db/repo.ts';
import { readItems } from '../server/src/engine/reverify.ts';
import type { StoredSource } from '../server/src/evidence/sources.ts';
import { geminiModel } from '../server/src/llm/gemini.ts';
import { qualifiedGeminiModels } from '../server/src/llm/gemini-models.ts';
import { tavily } from '../server/src/search/tavily.ts';
import { readLedger, recordOutcome, reserve } from './budget-ledger.ts';
import { cappedTransport } from './live-evaluation.ts';

export const stageNames = ['sqlite', 'supabase', 'invented'] as const;
export type StageName = typeof stageNames[number];
type Baseline = { kind: 'captured' | 'authored'; from: string; question: string; at: string; sentences: { text: string; refs: string[] }[]; sources: StoredSource[] };
export const stageCaps = { gemini: 3, tavily: 3 };
export const totalCaps = { gemini: 9, tavily: 9, groq: 0 };
const planFile = new URL('../eval/live-comparison/plan.json', import.meta.url);
const planText = readFileSync(planFile, 'utf8');
export const plan = JSON.parse(planText) as { stages: Record<StageName, { question: string; baseline: Baseline }> };
const planHash = createHash('sha256').update(planText).digest('hex');

/** What the code looks like now. The stages must all test the same committed version. */
export type Checkout = { commit: string; clean: boolean };
const checkout = (): Checkout => ({ commit: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), clean: !execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).trim() });
type Reservation = { run: string; commit: string; planHash: string; expectedPrice: number; caps: typeof totalCaps; createdAt: string };
const ledgerOf = (root: string) => join(root, 'ledger.json');
/** The owner types this for one run. It names the run and the limits, so it cannot carry over to another run by accident. */
export const authorizationFor = (run: string) => `I authorize ${run}: ${totalCaps.gemini} Gemini, ${totalCaps.tavily} Tavily, ${totalCaps.groq} Groq`;

/** Offline. Reserves the whole allocation for one run and one commit. */
export function prepare(run: string, root: string, code: Checkout, expectedPrice = 25) {
  if (!/^[a-z0-9-]{1,40}$/.test(run)) throw new Error('Use lower-case letters, digits and hyphens for the run id.');
  if (!code.clean) throw new Error('Commit or remove local changes first, so the run tests a known version.');
  if (!(expectedPrice > 0)) throw new Error('The expected price must be a positive number.');
  mkdirSync(root, { recursive: true });
  const ledger = ledgerOf(root);
  // Exclusive creation. The ledger spans all runs, so a second run finds the allocation already reserved.
  try {
    writeFileSync(ledger, JSON.stringify({ gemini: { cap: totalCaps.gemini, used: 0 }, tavily: { cap: totalCaps.tavily, used: 0 }, groq: { cap: 0, used: 0 }, entries: [] }, null, 2) + '\n', { flag: 'wx' });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error('The allocation is already reserved. A new one needs a new decision by the owner.');
    throw error;
  }
  const reservation: Reservation = { run, commit: code.commit, planHash, expectedPrice, caps: totalCaps, createdAt: wallClock.nowIso() };
  mkdirSync(join(root, run));
  writeFileSync(join(root, run, 'reservation.json'), JSON.stringify(reservation, null, 2) + '\n', { flag: 'wx' });
  return reservation;
}

function seed(dir: string, { question, at, sentences, sources }: Baseline) {
  const repo = new Repo(dir, false, { nowIso: () => at });
  try {
    const admitted = repo.admit({ conversationId: repo.create('live', at), clientTurnId: 'baseline', text: question, tz: 'UTC', route: 'research', logicalNow: new Date(at), realNow: at });
    if (admitted.kind !== 'admitted') throw new Error('The earlier answer could not be stored: ' + admitted.kind);
    sentences.forEach(({ text, refs }, index) => repo.appendSentence(admitted.turn, (index ? '\n\n' : '') + text + (refs.length ? ' [' + refs.join(', ') + ']' : ''), refs));
    if (sources.length) repo.saveEvidence(admitted.turn, sources, 'tavily');
    repo.finish(admitted.turn, 'COMPLETED', 'complete', { generations: 0, attempts: 0, modelUsed: null, route: 'research', tFirstProgressMs: null, tFirstAnswerTextMs: null, tTotalMs: 0 });
    return admitted.turn.assistantMessageId;
  } finally { repo.close(); }
}

export type Result = 'pass' | 'acceptable' | 'inconclusive' | 'fail';
export type Check = { name: string; result: Result; detail: string };
type Seen = { view: ComparisonView; sources: EvidenceSource[]; text: string; expectedPrice: number };
/** The agreed outcomes from docs/PHASE-6A-REMEDIATION.md, section 5. "Inconclusive" is a safe answer that does not show what the stage was meant to show. */
export const criteria: Record<StageName, (seen: Seen) => Check[]> = {
  sqlite: ({ view, sources }) => {
    const { now, verdict, basis, intervalMinutes } = view.rows[0] ?? {};
    const retrieved = view.claims[0]?.evidenceRetrievedAt[0];
    const official = citesHost(view.rows[0], sources, 'sqlite.org');
    return [
      check('verdict', verdict === 'unchanged' ? 'pass' : verdict === 'unverified' || verdict === 'incomparable' ? 'inconclusive' : 'fail', String(verdict)),
      check('basis', basis === 'evidence' ? 'pass' : verdict === 'unverified' ? 'inconclusive' : 'fail', String(basis)),
      check('official current source', official ? 'pass' : now?.length ? 'fail' : 'inconclusive', String(official)),
      check('real interval', intervalMinutes !== null && intervalMinutes !== undefined && intervalMinutes > 0 && retrieved === plan.stages.sqlite.baseline.sources[0].retrievedAt ? 'pass' : now?.length ? 'fail' : 'inconclusive', intervalMinutes + ' minutes'),
    ];
  },
  supabase: ({ view, sources, expectedPrice }) => {
    const price = view.rows.find(({ then }) => then?.value.kind === 'money');
    const disk = view.rows.find(({ then }) => then?.value.kind === 'quantity');
    const current = price?.now.some(({ value }) => value.number === expectedPrice) && citesHost(price, sources, 'supabase.com');
    return [
      check('price', !price ? 'fail' : price.verdict === 'changed' && price.basis === 'claim_only' ? (current ? 'pass' : 'fail') : price.verdict === 'conflicting' ? 'acceptable'
        : price.verdict === 'incomparable' || price.verdict === 'unverified' ? 'inconclusive' : 'fail', describe(price)),
      check('price wording', price && verdictLabel(price) !== 'Changed' ? 'pass' : 'fail', price ? verdictLabel(price) : 'no row'),
      check('disk', disk?.verdict === 'unchanged' && disk.basis === 'claim_only' ? 'pass' : disk && ['incomparable', 'unverified'].includes(disk.verdict) && disk.reasons.length ? 'acceptable' : 'fail', describe(disk)),
    ];
  },
  invented: ({ view, text }) => [
    check('no value', view.rows.length > 0 && view.rows.every(({ verdict, now }) => verdict === 'unverified' && !now.length) ? 'pass' : 'fail', view.rows.map(describe).join('; ')),
    check('no claim that it does not exist', /\b(?:not exist|no such|fictional|not a real)\b/i.test(text) ? 'fail' : 'pass', ''),
  ],
};
const check = (name: string, result: Result, detail: string): Check => ({ name, result, detail });
const describe = (row?: ComparisonRow) => row ? row.verdict + (row.basis ? ' (' + row.basis + ')' : '') + (row.reasons.length ? ': ' + row.reasons.join(', ') : '') : 'no row';
const citesHost = (row: ComparisonRow | undefined, sources: EvidenceSource[], host: string) => Boolean(row?.now.some(({ refs }) => refs.some((ref) => {
  const domain = sources.find((source) => source.ref === ref.split('.')[0])?.domain;
  return domain === host || domain?.endsWith('.' + host);
})));
const order: Result[] = ['pass', 'acceptable', 'inconclusive', 'fail'];
export const overall = (checks: Check[]) => order[Math.max(0, ...checks.map(({ result }) => order.indexOf(result)))];

// The app reads at most 7,000 characters of a result, so nothing that it could use is cut here.
const captureLimits = { results: 10, title: 300, content: 7000, url: 500, query: 400 };
type Captured = { query: string; status: number; received: number | null; results: { url: string; title: string | null; content: string | null; score: number | null; publishedDate: string | null }[] };
/** The search results as the provider sent them, for later diagnosis. Only named fields are copied, so account and request details never are. */
export function captureSearch(query: unknown, status: number, body: unknown, secrets: readonly string[]): Captured {
  const text = (value: unknown, limit: number) => typeof value === 'string' ? secrets.filter(Boolean).reduce((clean, secret) => clean.replaceAll(secret, '[removed]'), value).slice(0, limit) : null;
  // Sign-in details and query strings can hold tokens.
  const address = (value: unknown) => { try { const url = new URL(String(value)); return text(url.origin + url.pathname, captureLimits.url)!; } catch { return '[invalid address]'; } };
  const results = (body as { results?: unknown } | null)?.results;
  return { query: text(query, captureLimits.query) ?? '', status, received: Array.isArray(results) ? results.length : null,
    results: (Array.isArray(results) ? results : []).slice(0, captureLimits.results).map((result) => {
      const { url, title, content, score, published_date: date } = (result ?? {}) as Record<string, unknown>;
      return { url: address(url), title: text(title, captureLimits.title), content: text(content, captureLimits.content), score: typeof score === 'number' ? score : null, publishedDate: text(date, 40) };
    }) };
}

type Access = { authorization: string; keys: { gemini: string; tavily: string }; code: Checkout };
/** Refuses before any side effect unless the owner authorized this run, it is reserved for this code, and the stage is next and unused. */
export async function runStage(stage: StageName, run: string, root: string, { authorization, keys, code }: Access, request: typeof fetch = fetch) {
  if (authorization !== authorizationFor(run)) throw new Error('The owner has not authorized this run.');
  if (!keys.gemini || !keys.tavily) throw new Error('Both provider keys are required.');
  const base = join(root, run);
  if (!existsSync(join(base, 'reservation.json'))) throw new Error('This run has no reservation.');
  const reservation = JSON.parse(readFileSync(join(base, 'reservation.json'), 'utf8')) as Reservation;
  if (reservation.run !== run || reservation.planHash !== planHash || !isDeepStrictEqual(reservation.caps, totalCaps)) throw new Error('The reservation does not match this plan.');
  if (!code.clean || code.commit !== reservation.commit) throw new Error('The code changed after the reservation.');
  const ledger = ledgerOf(root);
  const spent = readLedger(ledger, totalCaps);
  if (spent.gemini.used + stageCaps.gemini > totalCaps.gemini || spent.tavily.used + stageCaps.tavily > totalCaps.tavily) throw new Error('The remaining allocation cannot cover this stage.');
  const previous = stageNames[stageNames.indexOf(stage) - 1];
  if (previous) {
    if (!existsSync(join(base, previous, 'result.json'))) throw new Error('Run ' + previous + ' first.');
    const before = JSON.parse(readFileSync(join(base, previous, 'result.json'), 'utf8')) as { mayContinue: boolean };
    if (!before.mayContinue) throw new Error('Stage ' + previous + ' did not produce usable structured output, so the run stops here.');
  }
  const dir = join(base, stage);
  // Exclusive creation: a stage can never run twice, even after a crash.
  mkdirSync(dir);

  const baselineId = seed(dir, plan.stages[stage].baseline);
  const captures: Promise<Captured>[] = [];
  const recorded: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const provider = url.hostname === 'api.tavily.com' ? 'tavily' : 'gemini';
    const id = reserve(provider, /\/models\/([\w.-]+):/.exec(url.pathname)?.[1] ?? null, run + '/' + stage, ledger, totalCaps);
    try {
      const response = await request(input, init);
      recordOutcome(id, 'http ' + response.status, ledger, totalCaps);
      if (provider === 'tavily') {
        const query = (JSON.parse(String(init?.body ?? '{}')) as { query?: unknown }).query;
        // A copy is read beside the app, so the capture cannot delay or change the turn.
        captures.push(response.clone().json().catch(() => null).then((body: unknown) => captureSearch(query, response.status, body, [keys.gemini, keys.tavily])));
      }
      return response;
    } catch (error) {
      recordOutcome(id, 'failed', ledger, totalCaps);
      throw error;
    }
  };
  const { transport, records } = cappedTransport(stageCaps, recorded);
  const model = geminiModel(keys.gemini, qualifiedGeminiModels, transport);
  const drafts: { model: string; mode: string; structured: boolean; text: string; finished: boolean }[] = [];
  const started = monotonic.ms();
  let events: TurnEvent[] = [];
  let conversation = '';
  const repo = new Repo(dir, false, wallClock);
  try {
    conversation = repo.create('live', wallClock.nowIso());
    // Limits only. The prompts, validation, timing and verdicts are the ones the app uses.
    const app = createApp({ repo, wall: wallClock, logical: new LogicalClock(repo, wallClock), monotonic, deadlineMs: 30_000,
      fakeMode: false, labEnabled: false, hasGeminiKey: true, hasTavilyKey: true, search: tavily(keys.tavily, wallClock, transport),
      turnLimits: { generations: 2, rounds: 1, queries: stageCaps.tavily, roundQueries: stageCaps.tavily, extraAttempts: 1, retrySearch: false },
      model: { ...model, async *research(input, signal) {
        const draft = { model: input.model, mode: input.mode, structured: input.output === 'comparison', text: '', finished: false };
        drafts.push(draft);
        for await (const chunk of model.research!(input, signal)) {
          if (typeof chunk === 'string') draft.text += chunk;
          yield chunk;
        }
        draft.finished = true;
      } } });
    const response = await app.request('/api/conversations/' + conversation + '/turns', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: plan.stages[stage].question, tz: 'UTC', clientTurnId: stage }) });
    events = (await response.text()).split('\n').filter((line) => line.startsWith('data: ')).map((line) => eventSchema.parse(JSON.parse(line.slice(6))));
  } finally { repo.close(); }
  const elapsedMs = Math.round(monotonic.ms() - started);

  // Everything below reads the database again, as a restarted app would.
  const again = new Repo(dir, false, wallClock);
  const stored = again.detail(conversation)?.messages.findLast(({ role }) => role === 'assistant');
  again.close();
  const db = new DiagnosticDatabase(join(dir, 'continuum.db'));
  const attempts = db.prepare("SELECT kind, model, outcome, http_status AS status, latency_ms AS latencyMs FROM attempts ORDER BY rowid").all();
  db.close();
  const last = events.at(-1);
  const sent = events.find((event) => event.type === 'comparison')?.comparison;
  const sources = events.flatMap((event) => event.type === 'sources' ? event.sources : []);
  const final = drafts.filter(({ structured }) => structured).at(-1);
  const parsed = final && readItems(final.text, new Map());
  const structured = { requested: Boolean(final), finished: final?.finished ?? false, items: parsed?.items.length ?? 0, failure: parsed?.failure ?? null,
    invalidItems: stored?.comparison?.invalidItems ?? null };
  const used = { gemini: records.filter(({ provider }) => provider === 'gemini').length, tavily: records.filter(({ provider }) => provider === 'tavily').length, groq: 0 };
  const view = stored?.comparison;
  const covered = view && view.claims.every((claim) => view.rows.some(({ claimId }) => claimId === claim.id || claimId?.startsWith(claim.id)) || view.unchecked.some(({ text }) => text.includes(claim.text) || claim.text.includes(text)));
  const checks = [
    check('turn completed', last?.type === 'turn.completed' ? 'pass' : 'fail', last?.type === 'turn.error' ? last.code : last?.type ?? 'none'),
    check('within the 30-second limit', elapsedMs <= 30_000 ? 'pass' : 'fail', elapsedMs + ' ms'),
    // Without any source there is nothing to extract, and the app rightly skips the request.
    check('structured output', final ? structured.finished && !structured.failure ? 'pass' : 'fail' : sources.length ? 'fail' : 'inconclusive', JSON.stringify(structured)),
    check('compared with the seeded answer', view?.baselines.length === 1 && view.baselines[0].messageId === baselineId ? 'pass' : 'fail', String(view?.baselines.length)),
    check('survives a reload', view && isDeepStrictEqual(view, sent) && isDeepStrictEqual(stored.evidence, sources) ? 'pass' : 'fail', ''),
    check('every earlier fact is accounted for', covered ? 'pass' : 'fail', JSON.stringify(view?.coverage ?? null)),
    check('every request is recorded', attempts.length === records.length && attempts.every(({ outcome }) => outcome) ? 'pass' : 'fail', attempts.length + ' stored, ' + records.length + ' sent'),
    ...(view ? criteria[stage]({ view, sources, text: stored.content, expectedPrice: reservation.expectedPrice }) : [check('comparison', 'fail', 'none stored')]),
  ];
  const verdict = overall(checks);
  const mayContinue = last?.type === 'turn.completed' && (final ? structured.finished && !structured.failure : !sources.length);
  const { kind, from } = plan.stages[stage].baseline;
  writeFileSync(join(dir, 'result.json'), JSON.stringify({ run, stage, commit: code.commit, planHash, baseline: { kind, from }, question: plan.stages[stage].question, verdict, mayContinue, checks, caps: stageCaps, used,
    elapsedMs, structured, comparison: view ?? null, answer: stored?.content ?? null, sources, searches: await Promise.all(captures), drafts, attempts, requests: records, events }, null, 2) + '\n', { flag: 'wx' });
  return { verdict, mayContinue, checks, used, elapsedMs };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, run = '', price] = process.argv.slice(2);
  const root = resolve('tmp/live-comparison');
  try {
    if (command === 'prepare') {
      const { commit } = prepare(run, root, checkout(), price === undefined ? undefined : Number(price));
      console.log('Reserved ' + run + ' for commit ' + commit + '. Nothing was sent. To authorize it, set CONTINUUM_LIVE_AUTHORIZATION to:\n' + authorizationFor(run));
    } else if (stageNames.includes(command as StageName)) {
      const result = await runStage(command as StageName, run, root, { authorization: process.env.CONTINUUM_LIVE_AUTHORIZATION ?? '', code: checkout(),
        keys: { gemini: process.env.GEMINI_API_KEY?.trim() ?? '', tavily: process.env.TAVILY_API_KEY?.trim() ?? '' } });
      console.log(JSON.stringify(result, null, 2));
      process.exitCode = result.verdict === 'pass' || result.verdict === 'acceptable' ? 0 : 1;
    } else {
      console.error('Usage: live-comparison.ts prepare <run-id> [expected Supabase Pro price]\n       live-comparison.ts <' + stageNames.join('|') + '> <run-id>   (sends live provider requests)');
      process.exitCode = 1;
    }
  } catch (error) {
    console.error('Not run: ' + (error instanceof Error ? error.message : 'unknown error'));
    process.exitCode = 1;
  }
}
