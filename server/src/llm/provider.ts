// Shared streaming chat and single-step research contracts.
import type { ModelMessage as SDKMessage } from 'ai';

export type ModelMessage = { role: 'user' | 'assistant'; content: string };
export type ModelRequest = { model: string; system: string; messages: ModelMessage[] };
export type ToolCall = { id: string; query: string; entity: string; toolName?: string };
export type ResearchChunk = string | { activity: true } | { calls: ToolCall[]; messages: SDKMessage[] };
export type ResearchMode = 'required' | 'auto' | 'none' | 'omitted';
export type ResearchRequest = Omit<ModelRequest, 'messages'> & { messages: SDKMessage[]; mode: ResearchMode;
  /** Asks for JSON that follows the comparison contract. The engine still reads and checks the text itself. */
  output?: 'comparison' };
export interface ModelProvider {
  readonly name: string;
  readonly models: readonly string[];
  generate(input: ModelRequest, signal: AbortSignal): AsyncIterable<string>;
  research?(input: ResearchRequest, signal: AbortSignal): AsyncIterable<ResearchChunk>;
  acceptsOmittedTools?(model: string): boolean;
  /** Fastest recorded wait for first output. A fallback that cannot beat the limit is skipped. */
  fastestFirstOutputMs?(model: string): number | undefined;
}

export class ModelFailure extends Error {
  readonly kind: 'http' | 'network' | 'safety' | 'first_byte' | 'provider';
  readonly status?: number;
  constructor(kind: ModelFailure['kind'], status?: number) {
    super('Model attempt failed: ' + kind);
    this.kind = kind;
    this.status = status;
  }
}

// Overload and server errors are often brief. Quota and missing-model errors are not, so those move on at once.
export function isServerError(failure: unknown): boolean {
  return failure instanceof ModelFailure && failure.kind === 'http' && failure.status !== undefined &&
    failure.status >= 500 && failure.status <= 599;
}

export function canFallback(failure: unknown): boolean {
  if (!(failure instanceof ModelFailure)) return false;
  if (failure.kind === 'network' || failure.kind === 'first_byte') return true;
  return isServerError(failure) || (failure.kind === 'http' && (failure.status === 404 || failure.status === 429));
}
