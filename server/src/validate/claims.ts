// Derives checkable claims from stored answers. An earlier answer is a statement, never proof.
import type { Claim, ComparisonReport, Side, Value } from '../../../shared/comparison.ts';
import type { Workspace } from '../clock.ts';
import { checkable, isDisagreement } from '../evidence/release.ts';
import { sentenceSegmenter } from '../evidence/sources.ts';
import { mentions, nearest, observe, type Passage } from './observe.ts';
import { statements } from './relations.ts';
import { isEvent } from '../evidence/applicability.ts';
import { canonical, dateSpans, parseValues, stateHint, versionHint, withoutPosition } from './values.ts';

export type HistoricalEvidence = { ref: string; title: string; url?: string; domain?: string; entity: string; sentences: string[]; retrievedAt: string; publishedAt: string | null; origin: string };
export type HistoricalAnswer = {
  messageId: string; conversationId: string; workspace: Workspace; title?: string; question: string; content: string;
  // True for recall summaries and earlier comparisons, which only repeat other answers.
  derived?: boolean;
  status: string; origin: string; logicalAt: string; recordedAt: string; evidence: HistoricalEvidence[];
};
export type BaselineClaim = Claim & { context: string; evidence: Passage[] };

const markers = /\[(?:\s*E\d+(?:\.\d+)?[,;\s]*)+\]/g;
const leadingMarkers = /^\s*(?:\[(?:\s*E\d+(?:\.\d+)?[,;\s]*)+\]\s*)+/;
// Sentences written by code about its own limits. They describe no fact.
const limitation = /^(?:I (?:couldn't|can't|could not|cannot|left out)\b|My search returned|The sources I found disagree)/;
const notName = new Set('The This That These In For Prices Price Example Sample Its It Our A An And On At From Since When Both Each As Latest Current Version Plan Plans Pricing There They'.split(' '));
const tiers = /\s(?:Free|Hobby|Starter|Basic|Standard|Plus|Pro|Professional|Premium|Growth|Launch|Scale|Teams?|Business|Enterprise|Developer|Personal|LTS)$/;

/** Why an answer cannot serve as the earlier side, or undefined when it can (ARCHITECTURE §5.5). */
export function ineligible(answer: HistoricalAnswer): string | undefined {
  if (answer.status !== 'complete') return answer.status === 'cancelled' ? 'cancelled_answer' : 'incomplete_answer';
  if (answer.origin === 'fake') return 'scripted_answer';
  if (answer.derived) return 'derived_answer';
  if (answer.origin === 'sample' && answer.workspace !== 'lab') return 'sample_outside_lab';
  return answer.content.trim() ? undefined : 'empty_answer';
}

function names(text: string, known: readonly string[]) {
  const stated = mentions(text, known);
  const dates = dateSpans(text);
  const guessed = Array.from(text.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}]*(?:[.-][\p{L}\p{N}]+)*(?:\s(?:\p{Lu}[\p{L}\p{N}]*|\d+(?=\s\p{Ll})))*/gu), (match) => {
    let label = match[0];
    let index = match.index;
    while (notName.has(label.split(' ')[0])) { const first = label.split(' ')[0].length + 1; label = label.slice(first); index += first; if (!label) break; }
    while (tiers.test(label)) label = label.replace(tiers, '');
    return { label, index, end: index + label.length };
  }).filter(({ label, index, end }) => label.length > 1 && !stated.some((item) => index < item.end && end > item.index) && !dates.some((item) => index < item.end && end > item.index));
  return [...stated, ...guessed].sort((a, b) => a.index - b.index);
}

function valuesIn(text: string, known: readonly string[]) {
  const hint = [versionHint, stateHint].flatMap((pattern) => pattern.exec(text)?.[0] ?? []).join(' ');
  const all = parseValues(text, hint);
  const strong = all.filter(({ kind }) => ['money', 'percent', 'quantity', 'version'].includes(kind));
  // "Acme 4 was released on 3 March 2026" and "Acme was founded in 2011" are about the date, not about the number.
  const happened = strong.length || !isEvent(text) ? [] : parseValues(text, 'date').filter(({ kind }) => kind === 'date');
  // A year or a bare count is only the point of a sentence that states nothing more specific.
  const chosen = strong.length ? strong : happened.length ? happened : all.some(({ kind }) => kind === 'number') ? all.filter(({ kind }) => kind === 'number') : all;
  const found = names(text, known);
  // "SSO is available on Hostly" is about the product being checked, not only the feature.
  const products = mentions(text, known);
  return chosen.map((value) => ({ entity: nearest(text, value, value.kind === 'boolean' && products.length ? products : found)?.label ?? null, value: withoutPosition(value) }));
}

export const asSide = (value: Value, cites: string[]): Side => ({ value: value.raw, numericClaim: null, currency: null, unit: null, period: null,
  variant: null, region: null, conditions: [], cites });
const attributeOf = (value: Value | undefined) => value?.kind === 'money' ? 'price' : value?.kind === 'version' ? 'version' : null;
export { attributeOf };
/** What happened on a date, as an attribute that the checks understand. */
const eventOf = (text: string) => /\b(?:founded|established|incorporated)\b/i.test(text) ? 'founding date' : /\bborn\b/i.test(text) ? 'birth date' : 'release date';

/** Names that a text states or appears to state, in reading order. */
export const namesIn = (text: string, known: readonly string[] = []) => names(canonical(text), known).map(({ label }) => label);

// Greetings, headings and offers of help state nothing that could be checked.
const notStatement = /^(?:#|here(?:'s| is| are)\b|let me\b|hope\b|sure\b|of course\b|thanks?\b|thank you\b|in (?:short|summary)[:.]?$|I(?:'d| would| can| will|'ll| found| checked| rechecked| recommend| suggest)\b|you (?:can|may|could|should)\b|please\b)|:$/i;
const stating = /\b(?:is|are|was|were|has|have|had|costs?|includes?|supports?|offers?|provides?|allows?|runs?|uses?|stores?|lacks?|requires?|needs?|comes?|lets?|works?|holds?|keeps?|ships?|charges?|limits?)\b|\b\p{Ll}{3,}(?:es|s|ed)\b/iu;
const statesSomething = (text: string) => !notStatement.test(text) && (text.match(/[\p{L}\p{N}]+/gu) ?? []).length > 2 && stating.test(text);
/** Whether a sentence says more than the values taken from it, such as "costs $20 and includes SSO". This is a rough check, not a full count. */
function saysMore(text: string, taken: readonly Value[]) {
  if (!taken.length) return false;
  return text.split(/;|\s(?:and|but|while|whereas)\s|,\s(?:and|but|which|with)\s/).some((clause) => {
    const values = parseValues(clause, stateHint.exec(clause)?.[0] ?? versionHint.exec(clause)?.[0]);
    if (/\d/.test(clause) || values.some(({ raw }) => taken.some((value) => value.raw === raw))) return false;
    return values.length > 0 || statesSomething(clause);
  });
}

export type Unchecked = ComparisonReport['unchecked'][number];
export function extractClaims(answers: readonly HistoricalAnswer[], known: readonly string[] = []) {
  const claims: BaselineClaim[] = [];
  const excluded: { messageId: string; reason: string }[] = [];
  const unchecked: Unchecked[] = [];
  for (const answer of answers) {
    const reason = ineligible(answer);
    if (reason) { excluded.push({ messageId: answer.messageId, reason }); continue; }
    // Numbered exactly like the H references that recall already shows, but without its two-sentence limit.
    const short = (line: string) => Buffer.byteLength(line) <= 800;
    const lines = [...sentenceSegmenter.segment(answer.content)].map(({ segment }) => segment.trim()).filter(Boolean);
    const segments = lines.filter(short);
    const skip = (text: string, reason: Unchecked['reason']) => unchecked.push({ messageId: answer.messageId, text: text.slice(0, 300), reason });
    for (const line of lines) if (!short(line)) skip(line, 'too_long');
    const context: string[] = [canonical(answer.question)];
    segments.forEach((segment, index) => {
      // A stored citation follows the full stop, so it opens the next segment.
      const cited = segment.replace(leadingMarkers, '').match(markers) ?? [];
      const following = leadingMarkers.exec(segments[index + 1] ?? '')?.[0] ?? '';
      const refs = [...new Set([...cited, following].join(' ').match(/E\d+(?:\.\d+)?/g) ?? [])];
      const text = canonical(segment.replace(markers, '').replace(/\s+([.,!?])/g, '$1').trim());
      if (!/[\p{L}\p{N}]/u.test(text)) return;
      const before = context.join(' ');
      context.push(text);
      if (isDisagreement(text) || limitation.test(text) || text.endsWith('?')) return;
      if (!checkable.test(text) && !statements(text).length && !parseValues(text, stateHint.exec(text)?.[0]).length) {
        if (statesSomething(text)) skip(text, 'not_extracted');
        return;
      }
      const evidence = answer.evidence.filter(({ origin }) => origin === 'real').flatMap((source) => source.sentences.flatMap((sentence, i): Passage[] => {
        const ref = source.ref + '.' + (i + 1);
        return refs.includes(ref) || refs.includes(source.ref)
          ? [{ ref, text: sentence, title: source.title, entity: source.entity, retrievedAt: source.retrievedAt, publishedAt: source.publishedAt }] : [];
      }));
      const id = 'H' + answer.messageId + '.' + (index + 1);
      const values = valuesIn(text, known);
      if (saysMore(text, values.map(({ value }) => value))) skip(text, 'partly_extracted');
      const others = [...new Set(values.flatMap(({ entity }) => entity ?? []))];
      const passage: Passage = { ref: id, text, title: '', entity: null, retrievedAt: null, publishedAt: null };
      // Standing describes the best-supported value, so a citation about something else does not raise it.
      const standings = values.map(({ entity, value }): Claim['standing'] => {
        if (!entity) return 'incomplete';
        const input = { entity, attribute: attributeOf(value) ?? value.unit ?? (value.kind === 'date' ? eventOf(text) : ''), others, asOf: null, context: before };
        const said = observe(asSide(value, [id]), passage, input);
        if ('rejected' in said) return 'incomplete';
        const source = evidence.map((item) => observe(asSide(value, [item.ref]), item, { ...input, asOf: item.retrievedAt, context: undefined, snapshots: true })).find((item) => 'reading' in item);
        if (!source) return 'statement';
        return value.kind === 'money' && (!said.reading.period || !said.reading.value.currency) ? 'evidence_backed' : 'comparable_observation';
      });
      const order: Claim['standing'][] = ['comparable_observation', 'evidence_backed', 'statement', 'incomplete'];
      claims.push({ id, messageId: answer.messageId, conversationId: answer.conversationId, text,
        standing: order.find((level) => standings.includes(level)) ?? (evidence.length ? 'evidence_backed' : 'statement'),
        origin: answer.origin === 'sample' ? 'sample' : 'real', statedAtLogical: answer.logicalAt, recordedAt: answer.recordedAt,
        evidenceRefs: evidence.map(({ ref }) => ref), evidenceRetrievedAt: [...new Set(evidence.flatMap(({ retrievedAt }) => retrievedAt ?? []))],
        values, context: before, evidence });
    });
  }
  return { claims, excluded, unchecked };
}
