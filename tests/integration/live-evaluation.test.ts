// Exercises the live runner with mocked providers only.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { runStage } from '../../scripts/live-evaluation.ts';

const keys = { gemini: 'secret-gemini', tavily: 'secret-tavily' };
const sse = (part: unknown) => new Response('data: ' + JSON.stringify({ candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP' }] }) + '\n\n',
  { headers: { 'content-type': 'text/event-stream' } });
const unavailable = () => Response.json({ error: { status: 'UNAVAILABLE', message: 'private detail' } }, { status: 503 });
const call = sse.bind(null, { functionCall: { name: 'web_search', args: { query: 'price', entity: 'Subject' } } });
function providers(gemini: (() => Response)[], page: { url: string; title: string; content: string }) {
  const hosts: string[] = [];
  const request: typeof fetch = async (input) => {
    const { hostname } = new URL(String(input));
    hosts.push(hostname);
    return hostname === 'api.tavily.com' ? Response.json({ results: [{ ...page, score: 0.9 }] }) : (gemini.shift() ?? unavailable)();
  };
  return { request, hosts };
}
async function inRoot(run: (root: string) => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'continuum-live-'));
  try {
    await runStage('connectivity', root, keys, providers([() => sse({ text: 'Red' }), unavailable], page).request);
    await run(root);
  } finally { rmSync(root, { recursive: true, force: true }); }
}
const page = { url: 'https://supabase.com/pricing', title: 'Pricing & Fees | Supabase', content: '### Pro\n\nFrom\n\n$25\n\n/ month' };
const receipt = (root: string, stage: string) => readFileSync(join(root, stage, 'result.json'), 'utf8');

test('connectivity spends one request per model and gates the answer stages', async () => {
  await inRoot(async (root) => {
    expect(JSON.parse(receipt(root, 'connectivity'))).toMatchObject({ connectivity: 'pass', used: { gemini: 2, tavily: 0 },
      models: [{ outcome: 'ok' }, { outcome: 'http 503' }], requests: [{ status: 200 }, { status: 503, providerCode: 'UNAVAILABLE' }] });
    await expect(runStage('connectivity', root, keys, providers([], page).request)).rejects.toMatchObject({ code: 'EEXIST' });
  });
  const root = mkdtempSync(join(tmpdir(), 'continuum-live-'));
  try {
    await runStage('connectivity', root, keys, providers([unavailable, unavailable], page).request);
    await expect(runStage('fact', root, keys, providers([], page).request)).rejects.toThrow('Connectivity');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a recovered turn passes with an official citation and a receipt without credentials', async () => {
  await inRoot(async (root) => {
    const { request, hosts } = providers([unavailable, call, () => sse({ text: 'The Supabase Pro plan costs from $25 per month [E1.2].' })], page);
    expect(await runStage('pricing', root, keys, request)).toMatchObject({ connectivity: 'pass', answer: 'pass', used: { gemini: 3, tavily: 1 } });
    expect(hosts).toHaveLength(4);
    const text = receipt(root, 'pricing');
    expect(text).not.toMatch(/secret|private detail/);
    expect(JSON.parse(text)).toMatchObject({ drafts: [{ text: '' }, { text: '' }, { mode: 'none' }], searches: [{ query: 'price' }] });
    expect(JSON.parse(text).requests[1]).toMatchObject({ headersMs: expect.any(Number), firstBodyMs: expect.any(Number) });
  });
});

test('healthy providers with an unsupported draft are reported as withheld, not as a connectivity failure', async () => {
  await inRoot(async (root) => {
    const { request } = providers([call, () => sse({ text: 'The Supabase Pro plan costs $30 per month [E1.2].' })], page);
    expect(await runStage('pricing', root, keys, request)).toMatchObject({ connectivity: 'pass', answer: 'withheld' });
  });
});

test('the insufficient case fails if a price for another product is presented as an answer', async () => {
  await inRoot(async (root) => {
    const other = { url: 'https://ledger.example/', title: 'Ledger', content: 'Ledger Pro costs $9 per month.' };
    const wrong = providers([call, () => sse({ text: 'Ledger Pro costs $9 per month [E1.1].' })], other);
    expect(await runStage('insufficient', root, keys, wrong.request)).toMatchObject({ answer: 'wrong' });
  });
  await inRoot(async (root) => {
    const other = { url: 'https://ledger.example/', title: 'Ledger', content: 'Ledger Pro costs $9 per month.' };
    const honest = providers([call, () => sse({ text: 'Veltrane Ledger Pro costs $9 per month [E1.1].' })], other);
    expect(await runStage('insufficient', root, keys, honest.request)).toMatchObject({ connectivity: 'pass', answer: 'pass' });
  });
});

test('the transport never exceeds its allocation', async () => {
  await inRoot(async (root) => {
    const { request, hosts } = providers([], page);
    expect(await runStage('fact', root, keys, request)).toMatchObject({ connectivity: 'fail', answer: 'not_reached', used: { gemini: 2, tavily: 0 } });
    expect(hosts).toHaveLength(2);
  });
});
