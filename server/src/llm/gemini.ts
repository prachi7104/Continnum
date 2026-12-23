// Sets up single-step Google SDK transport for qualification and live chat.
import { createGoogle } from '@ai-sdk/google';
import { APICallError, defaultSettingsMiddleware, isStepCount, Output, streamText, tool, wrapLanguageModel } from 'ai';
import { z } from 'zod';
import { comparisonProposalSchema } from '../../../shared/comparison.ts';
import { fastestFirstOutputMs, isQualifiedGeminiModel, qualifiedGeminiModels } from './gemini-models.ts';
import { ModelFailure, type ModelProvider } from './provider.ts';

export const singleStep = { stopWhen: isStepCount(1), maxRetries: 0 };
export const candidates = qualifiedGeminiModels;
// Stream error parts become typed failures below. Skip the SDK's raw error logging.
const handleStreamError = () => {};
const searchInput = z.object({
  query: z.string().trim().min(1).max(500).describe('A plain-language search query with spaces between all words. Do not append site addresses.'),
  entity: z.string().trim().min(1).max(100).describe('Only the name of the product, company or person, such as "Node.js". No versions, attributes or other search words.'),
});
// Gemini 3.6 Flash thinks at medium by default, which delays its first text. Flash Lite already defaults to minimal.
const minimalThinking = defaultSettingsMiddleware({
  settings: { providerOptions: { google: { thinkingConfig: { thinkingLevel: 'minimal' } } } },
});
export const researchTools = {
  web_search: tool({ description: 'Search the current web for a query about a named entity or topic.', inputSchema: searchInput }),
};

const comparisonOutput = Output.array({ element: comparisonProposalSchema });

export function oneGoogleRequest(apiKey: string, model: string, request: typeof fetch = fetch) {
  let dispatched = false;
  const google = createGoogle({
    apiKey,
    fetch: async (input, options) => {
      if (dispatched) throw new ModelFailure('provider');
      dispatched = true;
      try {
        return await request(input, { ...options, redirect: 'error' });
      } catch (error) {
        options?.signal?.throwIfAborted();
        throw new ModelFailure(error instanceof TypeError ? 'network' : 'provider');
      }
    },
  })(model);
  return model === 'gemini-3.6-flash' ? wrapLanguageModel({ model: google, middleware: minimalThinking }) : google;
}

export function geminiModel(apiKey: string, models: readonly string[], request: typeof fetch = fetch): ModelProvider {
  return {
    name: 'gemini',
    models,
    acceptsOmittedTools: (model) => model === 'gemini-3.5-flash-lite',
    fastestFirstOutputMs: (model) => isQualifiedGeminiModel(model) ? fastestFirstOutputMs[model] : undefined,
    async *research(input, signal) {
      try {
        signal.throwIfAborted();
        const result = streamText({
          ...singleStep, model: oneGoogleRequest(apiKey, input.model, request), system: input.system,
          messages: input.messages, abortSignal: signal, maxOutputTokens: input.output ? 8192 : 4096,
          onError: handleStreamError,
          ...(input.mode === 'omitted' ? {} : { tools: researchTools, toolChoice: input.mode }),
          ...(input.output ? { output: comparisonOutput } : {}),
        });
        for await (const part of result.fullStream) {
          signal.throwIfAborted();
          if (part.type === 'error') throw modelFailure(part.error);
          if (part.type === 'text-delta' && part.text) yield part.text;
          if (part.type === 'tool-call') yield { activity: true };
        }
        signal.throwIfAborted();
        const [reason, calls, response] = await Promise.all([result.finishReason, result.toolCalls, result.response]);
        if (reason === 'content-filter') throw new ModelFailure('safety');
        if (reason === 'error') throw new ModelFailure('provider');
        yield {
          calls: calls.map((call) => {
            const parsed = call.toolName === 'web_search' ? searchInput.safeParse(call.input) : undefined;
            return { id: call.toolCallId, toolName: call.toolName,
              query: parsed?.success ? parsed.data.query : '', entity: parsed?.success ? parsed.data.entity : '' };
          }),
          messages: response.messages,
        };
      } catch (error) {
        signal.throwIfAborted();
        throw modelFailure(error);
      }
    },
    async *generate(input, signal) {
      try {
        signal.throwIfAborted();
        const result = streamText({
          ...singleStep,
          model: oneGoogleRequest(apiKey, input.model, request),
          system: input.system,
          messages: input.messages,
          abortSignal: signal,
          onError: handleStreamError,
        });
        for await (const part of result.fullStream) {
          signal.throwIfAborted();
          if (part.type === 'error') throw modelFailure(part.error);
          if (part.type === 'text-delta' && part.text) yield part.text;
        }
        signal.throwIfAborted();
        const reason = await result.finishReason;
        if (reason === 'content-filter') throw new ModelFailure('safety');
        if (reason === 'error') throw new ModelFailure('provider');
      } catch (error) {
        signal.throwIfAborted();
        throw modelFailure(error);
      }
    },
  };
}

export function modelFailure(error: unknown): ModelFailure {
  if (error instanceof ModelFailure) return error;
  if (APICallError.isInstance(error)) {
    if (error.statusCode !== undefined) return new ModelFailure('http', error.statusCode);
    if (error.cause instanceof ModelFailure) return error.cause;
    if (error.cause instanceof TypeError) return new ModelFailure('network');
  }
  return new ModelFailure('provider');
}
