// Derives checkable claims from stored answers. An earlier answer is a statement, never proof.
import type { Claim, Side, Value } from '../../../shared/comparison.ts';
import type { Workspace } from '../clock.ts';
import { checkable, disagreementLead } from '../evidence/release.ts';
import { sentenceSegmenter } from '../evidence/sources.ts';
import { mentions, nearest, observe, type Passage } from './observe.ts';
import { statements } from './relations.ts';
import { canonical, parseValues, stateHint, versionHint, withoutPosition } from './values.ts';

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
  const guessed = Array.from(text.matchAll(/(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}]*(?:[.-][\p{L}\p{N}]+)*(?:\s(?:\p{Lu}[\p{L}\p{N}]*|\d+(?=\s\p{Ll})))*/gu), (match) => {
    let label = match[0];
    let index = match.index;
    while (notName.has(label.split(' ')[0])) { const first = label.split(' ')[0].length + 1; label = label.slice(first); index += first; if (!label) break; }
    while (tiers.test(label)) label = label.replace(tiers, '');
    return { label, index, end: index + label.length };
  }).filter(({ label, index, end }) => label.length > 1 && !stated.some((item) => index < item.end && end > item.index));
  return [...stated, ...guessed].sort((a, b) => a.index - b.index);
}

function valuesIn(text: string, known: readonly string[]) {
  const hint = [versionHint, stateHint].flatMap((pattern) => pattern.exec(text)?.[0] ?? []).join(' ');
  const all = parseValues(text, hint);
  const strong = all.filter(({ kind }) => ['money', 'percent', 'quantity', 'version'].includes(kind));
  // A year or a bare count is only the point of a sentence that states nothing more specific.
  const chosen = strong.length ? strong : all.some(({ kind }) => kind === 'number') ? all.filter(({ kind }) => kind === 'number') : all;
  const found = names(text, known);
  // "SSO is available on Hostly" is about the product being checked, not only the feature.
  const products = mentions(text, known);
  return chosen.map((value) => ({ entity: nearest(text, value, value.kind === 'boolean' && products.length ? products : found)?.label ?? null, value: withoutPosition(value) }));
}

export const asSide = (value: Value, cites: string[]): Side => ({ value: value.raw, numericClaim: null, currency: null, unit: null, period: null,
  variant: null, region: null, conditions: [], cites });
const attributeOf = (value: Value | undefined) => value?.kind === 'money' ? 'price' : value?.kind === 'version' ? 'version' : null;
export { attributeOf };

/** Names that a text states or appears to state, in reading order. */
export const namesIn = (text: string, known: readonly string[] = []) => names(canonical(text), known).map(({ label }) => label);

export function extractClaims(answers: readonly HistoricalAnswer[], known: readonly string[] = []) {
  const claims: BaselineClaim[] = [];
  const excluded: { messageId: string; reason: string }[] = [];
  for (const answer of answers) {
    const reason = ineligible(answer);
    if (reason) { excluded.push({ messageId: answer.messageId, reason }); continue; }
    // Numbered exactly like the H references that recall already shows, but without its two-sentence limit.
    const segments = [...sentenceSegmenter.segment(answer.content)].map(({ segment }) => segment.trim()).filter((line) => line && Buffer.byteLength(line) <= 800);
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
      if (text.startsWith(disagreementLead) || limitation.test(text) || text.endsWith('?')) return;
      if (!checkable.test(text) && !statements(text).length && !parseValues(text, stateHint.exec(text)?.[0]).length) return;
      const evidence = answer.evidence.filter(({ origin }) => origin === 'real').flatMap((source) => source.sentences.flatMap((sentence, i): Passage[] => {
        const ref = source.ref + '.' + (i + 1);
        return refs.includes(ref) || refs.includes(source.ref)
          ? [{ ref, text: sentence, title: source.title, entity: source.entity, retrievedAt: source.retrievedAt, publishedAt: source.publishedAt }] : [];
      }));
      const id = 'H' + answer.messageId + '.' + (index + 1);
      const values = valuesIn(text, known);
      const others = [...new Set(values.flatMap(({ entity }) => entity ?? []))];
      const passage: Passage = { ref: id, text, title: '', entity: null, retrievedAt: null, publishedAt: null };
      // Standing describes the best-supported value, so a citation about something else does not raise it.
      const standings = values.map(({ entity, value }): Claim['standing'] => {
        if (!entity) return 'incomplete';
        const input = { entity, attribute: attributeOf(value) ?? value.unit ?? '', others, asOf: null, context: before };
        const said = observe(asSide(value, [id]), passage, input);
        if ('rejected' in said) return 'incomplete';
        const source = evidence.map((item) => observe(asSide(value, [item.ref]), item, { ...input, asOf: item.retrievedAt, context: undefined })).find((item) => 'reading' in item);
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
  return { claims, excluded };
}
