// Performs exactly one basic Tavily request and normalizes provider metadata.
import { z } from 'zod';
import { webUrlSchema } from '../../../shared/url.ts';
import type { WallClock } from '../clock.ts';
import { SearchFailure, type SearchProvider } from './provider.ts';

// The response and its results are checked separately, so one odd result cannot discard the others.
const envelope = z.object({ results: z.array(z.unknown()) });
const resultSchema = z.object({
  url: webUrlSchema, content: z.string().refine((text) => text.trim() !== ''),
  // Neither field carries evidence. A missing title falls back to the site name later.
  title: z.string().catch(''), score: z.number().catch(0), published_date: z.string().nullish().catch(null),
});

function retryAfter(value: string | null, clock: WallClock) {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.parse(clock.nowIso())) : undefined;
}

export function tavily(key: string, wall: WallClock, request: typeof fetch = fetch): SearchProvider {
  return {
    name: 'tavily',
    async search(query, signal) {
      if (!key) throw new SearchFailure();
      try {
        const response = await request('https://api.tavily.com/search', {
          method: 'POST', signal, redirect: 'error',
          headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' },
          body: JSON.stringify({ query, search_depth: 'basic', max_results: 5, chunks_per_source: 3, include_published_date: true }),
        });
        if (!response.ok) {
          void response.body?.cancel().catch(() => undefined);
          throw new SearchFailure(response.status, response.status === 429 ? retryAfter(response.headers.get('retry-after'), wall) : undefined);
        }
        const body = envelope.safeParse(await response.json().catch(() => { signal.throwIfAborted(); return undefined; }));
        if (!body.success) throw new SearchFailure(response.status, undefined, true);
        const results = body.data.results.flatMap((result) => resultSchema.safeParse(result).data ?? []);
        const retrievedAt = wall.nowIso();
        const hits = results.map((hit) => {
          const date = hit.published_date ? Date.parse(hit.published_date) : NaN;
          return { url: hit.url, title: hit.title, content: hit.content, score: hit.score,
            publishedAt: Number.isFinite(date) ? new Date(date).toISOString() : null, retrievedAt };
        });
        return Object.assign(hits, { unusable: body.data.results.length - results.length });
      } catch (error) {
        signal.throwIfAborted();
        if (error instanceof SearchFailure) throw error;
        throw new SearchFailure();
      }
    },
  };
}
