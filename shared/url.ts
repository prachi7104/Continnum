// The one rule for web addresses, used by the search adapter, evidence, storage, the API contract and the browser.
import { z } from 'zod';

/** A public http(s) page, or undefined. Everything that this accepts can be stored, sent, reloaded and linked. */
export function webUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    // IP addresses and single-label names such as "localhost" can point into the reader's own network.
    const host = url.hostname.replace(/\.$/, '');
    if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host) || /\.(?:localhost|local|internal)$/.test(host)) return undefined;
    return url;
  } catch { return undefined; }
}
export const webUrlSchema = z.string().refine((value) => webUrl(value) !== undefined, 'Not a public web address');
