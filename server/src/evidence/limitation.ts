// Decides when research did not answer the question and words that limitation. The model never writes these sentences.
import type { Coverage, Limitation } from '../../../shared/events.ts';
import { disagreementLead, type Released } from './release.ts';
import type { StoredSource } from './sources.ts';
import { conflictingValue, quantities, terms } from './support.ts';

type Topic = 'price' | 'version' | 'date' | 'answer';
const notAValueQuestion = /^\s*(?:did|does|do|is|are|was|were|has|have|will|can|should|why)\b/i;
const fillers = terms('what which who when how much does current latest now plan tier tell about price cost');

export function topicOf(question: string): Topic {
  if (notAValueQuestion.test(question)) return 'answer';
  if (/\b(?:prices?|pricing|costs?|fees?)\b(?! (?:model|page|structure|strategy|change))|\bhow much (?:is|are)\b/i.test(question)) return 'price';
  if (/\bwhen\b|\bwhat (?:date|day|year)\b|\b(?:release|launch) date\b/i.test(question)) return 'date';
  return /\b(?:latest|current|newest|which|what)\b[^?]*\b(?:version|release)\b/i.test(question) ? 'version' : 'answer';
}

function states(topic: Topic, text: string) {
  const values = quantities(text);
  if (topic === 'price') return values.some(({ currency }) => currency) || /\bfree\b/i.test(text);
  if (topic === 'date') return values.some(({ day, number }) => day || /^(?:19|20)\d{2}$/.test(number));
  return topic === 'answer' || values.length > 0;
}

function evidenceConflicts(question: string, topic: Topic, sources: readonly StoredSource[]) {
  // Only passages that name everything the question asks about can disagree on its answer.
  const wanted = [...terms(question)].filter((word) => !fillers.has(word));
  const relevant = sources.flatMap(({ url, title, sentences }) => sentences.map((text) => ({ url, title, text })))
    .filter(({ text }) => states(topic, text) && wanted.every((word) => terms(text).has(word) || (word === 'month' && /\bmo\b/i.test(text))));
  return relevant.some((left) => relevant.some((right) => left.url !== right.url && conflictingValue(left.text, right)));
}

export function limitationFor(question: string, released: readonly Released[], coverage: readonly Coverage[],
  sources: readonly StoredSource[]): { kind: Limitation; lines: string[] } | undefined {
  const topic = topicOf(question);
  if (!sources.length) {
    return { kind: 'no_results', lines: ["My search returned no usable sources, so I couldn't establish a reliable " + topic + '.'] };
  }
  const answers = released.filter(({ text, support }) => support === 'sourced' && states(topic, text));
  const conflict = answers.some(({ text }) => text.startsWith(disagreementLead) ||
    answers.some((other) => conflictingValue(text, { text: other.text, title: '' }))) ||
    (!answers.length && evidenceConflicts(question, topic, sources));
  if (conflict) return { kind: 'conflicting_evidence', lines: ["The sources I found disagree, so I couldn't confirm one " + topic + '.'] };
  const line = (subject = '') => "I couldn't establish a reliable " + topic + subject + ' from the sources I found.';
  if (!answers.length) return { kind: 'insufficient_evidence', lines: [line()] };
  // The model can search one subject under two names, so a subject named in a released answer counts as answered.
  const open = coverage.filter(({ entity, evidenceFound, supported }) => evidenceFound && !supported &&
    !answers.some(({ text }) => [...terms(entity)].every((word) => word === 'plan' || terms(text).has(word))));
  return open.length ? { kind: 'insufficient_evidence', lines: open.map(({ entity }) => line(' for ' + entity)) } : undefined;
}
