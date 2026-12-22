// Shared request parsing and typed failures for the JSON endpoints.
import type { Context } from 'hono';
import type { ErrorCode } from '../../../shared/events.ts';

const bodyLimit = 32 * 1024;
class BodyTooLarge extends Error {}

export function problem(c: Context, status: 400 | 404 | 409 | 413 | 422 | 500, code: ErrorCode,
  message: string, details = {}) {
  return c.json({ code, message, ...details }, status);
}

export async function jsonBody(c: Context): Promise<unknown> {
  if (Number(c.req.header('Content-Length')) > bodyLimit) throw new BodyTooLarge();
  if (c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new Error('Expected application/json');
  }
  const reader = c.req.raw.body?.getReader();
  if (!reader) throw new Error('Missing request body');
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let size = 0;
  let body = '';
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > bodyLimit) {
        void reader.cancel().catch(() => undefined);
        throw new BodyTooLarge();
      }
      body += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode()) as unknown;
  } finally {
    reader.releaseLock();
  }
}

export function invalidBody(c: Context, error: unknown) {
  return error instanceof BodyTooLarge
    ? problem(c, 413, 'BODY_TOO_LARGE', 'The body exceeds 32 KB.')
    : problem(c, 400, 'INVALID_REQUEST', 'Send a valid JSON request body.');
}

export function validZone(tz: string) {
  if (/^[+-]/.test(tz)) return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch { return false; }
}
