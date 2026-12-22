// Verifies the pinned SDK's single-step mocking surface and disabled automatic retries.
import { expect, test, vi } from 'vitest';
import { simulateReadableStream, streamText } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { config } from '../../server/src/config.ts';
import { candidates, geminiModel, singleStep } from '../../server/src/llm/gemini.ts';
import type { ResearchChunk } from '../../server/src/llm/provider.ts';

test('retired Gemini models are excluded from qualification and live configuration', () => {
  expect(candidates).toEqual(['gemini-3.5-flash-lite', 'gemini-3.6-flash']);
  expect(config({ CONTINUUM_MODELS: 'gemini-3.8-flash,gemini-3.6-flash,gemini-3.6-flash,gemini-3.5-flash-lite' }).geminiModels)
    .toEqual(['gemini-3.6-flash', 'gemini-3.5-flash-lite']);
});

test('Gemini 503 remains a typed failure without retrying or dumping provider details', async () => {
  const model = 'gemini-3.5-flash-lite';
  const request = vi.fn(async () => Response.json({ error: { message: 'private provider detail', status: 'UNAVAILABLE' } }, { status: 503 }));
  const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
  const adapter = geminiModel('fixture', [model], request);
  const signal = new AbortController().signal;
  try {
    const stream = adapter.research!({ model, system: 'Search',
      messages: [{ role: 'user', content: 'Current price?' }], mode: 'required' }, signal);
    await expect(stream[Symbol.asyncIterator]().next()).rejects.toMatchObject({ kind: 'http', status: 503 });
    expect(request).toHaveBeenCalledTimes(1);
    expect(logger).not.toHaveBeenCalled();
  } finally {
    logger.mockRestore();
  }
});

test('the slower fallback model asks for minimal thinking and the preferred model keeps its qualified request', async () => {
  for (const [model, level] of [['gemini-3.6-flash', 'minimal'], ['gemini-3.5-flash-lite', undefined]] as const) {
    const bodies: { generationConfig?: { thinkingConfig?: { thinkingLevel?: string } } }[] = [];
    const adapter = geminiModel('fixture', [model], async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response('data: ' + JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: 'Hi' }] }, finishReason: 'STOP' }] }) + '\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      });
    });
    const signal = new AbortController().signal;
    const input = { model, system: 'Respond', messages: [{ role: 'user' as const, content: 'Hello' }] };
    for await (const chunk of adapter.generate(input, signal)) expect(chunk).toBe('Hi');
    for await (const chunk of adapter.research!({ ...input, mode: 'none' }, signal)) expect(chunk).toBeDefined();
    expect(bodies.map((body) => body.generationConfig?.thinkingConfig?.thinkingLevel)).toEqual([level, level]);
  }
});

test('the search tool tells the model what an entity and a query are', async () => {
  let body = '';
  const model = 'gemini-3.5-flash-lite';
  const adapter = geminiModel('fixture', [model], async (_url, init) => { body = String(init?.body); throw new TypeError('offline'); });
  await expect(adapter.research!({ model, system: 'Search', mode: 'required', messages: [{ role: 'user', content: 'Price?' }] },
    new AbortController().signal)[Symbol.asyncIterator]().next()).rejects.toMatchObject({ kind: 'network' });
  expect(body).toMatch(/Only the name of the product, company or person/);
});

test('the comparison request sends the item schema, no tools and the native tool history', async () => {
  let body: Record<string, unknown> = {};
  const model = 'gemini-3.5-flash-lite';
  const adapter = geminiModel('fixture', [model], async (_url, init) => {
    body = JSON.parse(String(init?.body)) as typeof body;
    return new Response('data: ' + JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '{"elements":[]}' }] }, finishReason: 'STOP' }] }) + '\n\n', { headers: { 'content-type': 'text/event-stream' } });
  });
  const chunks: ResearchChunk[] = [];
  for await (const chunk of adapter.research!({ model, system: 'Extract', mode: 'omitted', output: 'comparison', messages: [{ role: 'user', content: 'Changed?' },
    { role: 'assistant', content: [{ type: 'tool-call', toolCallId: 'a', toolName: 'web_search', input: { query: 'q', entity: 'Hostly' } }] },
    { role: 'tool', content: [{ type: 'tool-result', toolCallId: 'a', toolName: 'web_search', output: { type: 'text', value: '{}' } }] }] }, new AbortController().signal)) chunks.push(chunk);
  expect(chunks[0]).toBe('{"elements":[]}');
  expect(body.tools).toBeUndefined();
  expect(JSON.stringify(body.contents)).toMatch(/functionCall[\s\S]*functionResponse/);
  expect(body.generationConfig).toMatchObject({ responseMimeType: 'application/json' });
  expect(JSON.stringify(body.generationConfig)).toMatch(/baselineRefs[\s\S]*nowObservations/);
});

test('one streamText step consumes one mocked model stream', async () => {
  let requests = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      requests++;
      return { stream: simulateReadableStream({ chunks: [
        { type: 'text-start', id: 'part' },
        { type: 'text-delta', id: 'part', delta: 'hello' },
        { type: 'text-end', id: 'part' },
        { type: 'finish', finishReason: { unified: 'stop', raw: undefined }, usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
          outputTokens: { total: 1, text: 1, reasoning: undefined },
        } },
      ] }) };
    },
  });
  const result = streamText({ ...singleStep, model, prompt: 'Say hello' });
  expect(await result.text).toBe('hello');
  expect(await result.steps).toHaveLength(1);
  expect(singleStep.maxRetries).toBe(0);
  expect(requests).toBe(1);
});

test('live adapter emits Gemini text from one fetch and leaves search tools disabled', async () => {
  const model = 'gemini-3.5-flash-lite';
  let calls = 0;
  const adapter = geminiModel('test-key', [model], async (url, init) => {
    calls++;
    expect(String(url)).toContain('/models/' + model + ':streamGenerateContent');
    expect(init?.redirect).toBe('error');
    expect(JSON.parse(String(init?.body))).not.toHaveProperty('tools');
    const events = [
      { candidates: [{ content: { role: 'model', parts: [{ text: 'Hello' }] } }] },
      { candidates: [{ content: { role: 'model', parts: [{ text: ' again' }] }, finishReason: 'STOP' }] },
    ];
    return new Response(events.map((event) => 'data: ' + JSON.stringify(event) + '\n\n').join(''), {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  const chunks: string[] = [];
  for await (const chunk of adapter.generate(
    { model, system: 'Respond briefly.', messages: [{ role: 'user', content: 'Hello' }] },
    new AbortController().signal,
  )) chunks.push(chunk);
  expect(chunks).toEqual(['Hello', ' again']);
  expect(calls).toBe(1);
});

test('the Google adapter serializes the search result with the original call and explicit tool disabling', async () => {
  const model = 'gemini-3.6-flash';
  const args = { query: 'Alpha price', entity: 'Alpha' };
  const thoughtSignature = 'dGVzdA==';
  const bodies: unknown[] = [];
  const adapter = geminiModel('test-key', [model], async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body)));
    const part = bodies.length === 1 ? { functionCall: { name: 'web_search', args }, thoughtSignature } : { text: 'Alpha costs $12 [E1.1].' };
    return new Response('data: ' + JSON.stringify({ candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP' }] }) + '\n\n', {
      headers: { 'content-type': 'text/event-stream' },
    });
  });
  const signal = new AbortController().signal;
  const user = { role: 'user' as const, content: 'What is the current price of Alpha?' };
  const steps: ResearchChunk[] = [];
  for await (const chunk of adapter.research!({ model, system: 'Search reliable sources', messages: [user], mode: 'required' }, signal)) steps.push(chunk);
  const toolStep = steps.find((chunk) => typeof chunk === 'object' && 'calls' in chunk);
  if (!toolStep || !('calls' in toolStep)) throw new Error('The SDK did not return the search call.');
  expect(toolStep.calls).toEqual([{ id: expect.any(String), toolName: 'web_search', ...args }]);
  const output = { type: 'text' as const, value: '{"sourcesFound":1}' };
  const followUp = adapter.research!({ model, system: 'Use the supplied evidence', mode: 'none',
    messages: [user, ...toolStep.messages, { role: 'tool', content: [{ type: 'tool-result', toolCallId: toolStep.calls[0].id,
      toolName: 'web_search', output }] }],
  }, signal);
  const answer: ResearchChunk[] = [];
  for await (const chunk of followUp) answer.push(chunk);
  expect(answer.filter((chunk) => typeof chunk === 'string')).toEqual(['Alpha costs $12 [E1.1].']);
  expect(bodies).toHaveLength(2);
  expect(bodies[0]).toMatchObject({ toolConfig: { functionCallingConfig: { mode: 'ANY' } } });
  expect(bodies[1]).toMatchObject({
    toolConfig: { functionCallingConfig: { mode: 'NONE' } },
    tools: [{ functionDeclarations: [{ name: 'web_search' }] }],
    contents: [expect.anything(), { role: 'model', parts: [{ functionCall: { name: 'web_search', args }, thoughtSignature }] },
      { parts: [{ functionResponse: { name: 'web_search' } }] }],
  });
  expect(adapter.acceptsOmittedTools?.(model)).toBe(false);
});
