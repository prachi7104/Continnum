// Defines normalized basic-search hits and typed failures for the adapter and future executor.
export type SearchHit = { url: string; title: string; content: string; score: number; publishedAt: string | null; retrievedAt: string };
export interface SearchProvider {
  readonly name: string;
  // `unusable` counts results that the provider sent but that lack an address or text.
  search(query: string, signal: AbortSignal): Promise<SearchHit[] & { unusable?: number }>;
}
export class SearchFailure extends Error {
  readonly code = 'SEARCH_UNAVAILABLE';
  readonly status?: number;
  readonly retryAfterMs?: number;
  /** The service answered, but not in its documented form. */
  readonly invalid: boolean;
  constructor(status?: number, retryAfterMs?: number, invalid = false) {
    super('Search is unavailable');
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.invalid = invalid;
  }
}
