// Releases only structurally supported checkable sentences and strips invalid references.
import { copies } from '../../../shared/copies.ts';
import { sentenceSegmenter, type StoredSource } from './sources.ts';
import { conflictingValue, quantities, support } from './support.ts';

const reference = /\b(?:E\d+(?:\.\d+)?|H[\da-f-]+\.\d+)\b/gi;
export const checkable = /[\p{N}\p{Sc}%]|\b(?:ceo|chief executive|president|price|pricing|costs?|limits?|versions?|released?|today|yesterday|latest|january|february|march|april|june|july|august|september|october|november|december)\b/iu;
// Not finding a product is not evidence that it does not exist.
const nonexistence = /\b(?:does|do|did)(?: not|n['’]t) (?:\w+ )?(?:exist|appear to (?:exist|be))\b|\bno such\b|\b(?:is|are)(?: not|n['’]t) (?:an? )?(?:real|actual|existing)\b|\b(?:fictional|fictitious|non-?existent|made[- ]up|invented)\b/i;
const disagreementLead = 'Another retrieved source gives a different value: ';
const sameSourceLead = 'The same source also gives a different value: ';
export const isDisagreement = (text: string) => text.startsWith(disagreementLead) || text.startsWith(sameSourceLead);
const normalizeQuotation = (value: string) => value.normalize('NFKC').replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');

function chunks(text: string): string[] {
  const attached = text.replace(/([.!?])\s*((?:\[[EH][^\]\n]+\]\s*)+)/g, (_whole, mark: string, refs: string) => ' ' + refs.trim() + mark + ' ');
  return Array.from(sentenceSegmenter.segment(attached), ({ segment }) => segment.trim()).filter(Boolean);
}

export type Released = { text: string; refs: string[]; support: 'sourced' | 'no_source' };
export type HistoricalSource = { ref: string; entity: string; sentences: string[]; messageId: string };
export const unavailableText = "I couldn't search the web, so I can't confirm current facts.";

export function releaseAnswer(draft: string, sources: readonly StoredSource[], history?: readonly HistoricalSource[]) {
  const index = new Map((history ?? sources).flatMap((source) => source.sentences.map((sentence, i) => [
    source.ref + '.' + (i + 1), { sentence, entity: source.entity, title: 'title' in source ? source.title : '',
      domain: 'domain' in source ? source.domain : '', retrievedAt: 'retrievedAt' in source ? source.retrievedAt : null },
  ] as const)));
  const sentences: Released[] = [];
  const supported = new Set<string>();
  let withheld = 0;
  for (const line of chunks(draft)) {
    const refs = [...new Set((line.match(reference) ?? []).map((ref) => ref.startsWith('e') ? ref.toUpperCase() : ref).filter((ref) => index.has(ref)))];
    const text = line.replace(/\[(?:\s*[EH][\w.-]+[,;\s]*)+\]/gi, '').replace(reference, '').replace(/\[\s*[,;\s]*\]/g, '')
      .replace(/https?:\/\/[^\s<>]+/gi, '').replace(/\s+([.,!?])/g, '$1').trim();
    if (!/[\p{L}\p{N}]/u.test(text)) continue;
    const cited = refs.map((ref) => index.get(ref)!);
    if (history) {
      // Historical synthesis can select and order actual sentences. Exact matches
      // prevent a model from swapping entities or values within a cited sentence.
      const matching = refs.filter((ref) => normalizeQuotation(index.get(ref)!.sentence) === normalizeQuotation(text));
      if (!matching.length) { withheld++; continue; }
      matching.forEach((ref) => supported.add(index.get(ref)!.entity));
      sentences.push({ text, refs: matching, support: 'sourced' });
      continue;
    }
    const needed = quantities(text);
    const supporting = refs.flatMap((ref, i) => {
      const stated = support(text, { text: cited[i].sentence, title: cited[i].title, domain: cited[i].domain, retrievedAt: cited[i].retrievedAt });
      return stated ? [{ ref, entity: cited[i].entity, stated }] : [];
    });
    const covered = supporting.length > 0 && needed.every(({ index: at }) => supporting.some(({ stated }) => stated.has(at)));
    if ((checkable.test(text) || nonexistence.test(text)) && !covered) { withheld++; continue; }
    // A plain statement may stay without a source, but it never keeps a citation that does not cover it.
    if (covered) supporting.forEach(({ entity }) => supported.add(entity));
    sentences.push({ text, refs: covered ? supporting.map(({ ref }) => ref) : [], support: covered ? 'sourced' : 'no_source' });
  }
  if (!history) sentences.push(...disagreements(sentences, index, copies(sources)));
  return { sentences, withheld, supported };
}

// Reports a retrieved value that contradicts a released one and that the draft did not mention.
function disagreements(released: readonly Released[], index: ReadonlyMap<string, { sentence: string; title: string; retrievedAt: string | null }>, repeated: ReadonlyMap<string, string>): Released[] {
  const refs = new Set(released.flatMap((sentence) => sentence.refs));
  const cited = new Set([...refs].map((ref) => ref.split('.')[0]));
  // One note for each source is enough.
  const noted = new Set<string>();
  const notes: Released[] = [];
  for (const { text } of released.filter(({ support }) => support === 'sourced')) {
    for (const [ref, passage] of index) {
      const source = ref.split('.')[0];
      const original = repeated.get(source) ?? source;
      // A page can contradict itself, so the other passages of a cited source are read too.
      if (refs.has(ref) || noted.has(original)) continue;
      const value = conflictingValue(text, { text: passage.sentence, title: passage.title, retrievedAt: passage.retrievedAt });
      if (!value || released.some((other) => conflictingValue(text, { text: other.text, title: '' }) === value)) continue;
      noted.add(original);
      notes.push({ text: (cited.has(source) ? sameSourceLead : disagreementLead) + value + '.', refs: [ref], support: 'sourced' });
    }
  }
  return notes;
}
