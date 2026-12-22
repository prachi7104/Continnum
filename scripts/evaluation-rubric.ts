// Grades a research turn on independent dimensions. Stricter than the original stage verdicts, which stay unchanged.
import type { EvidenceSource, Limitation, TurnEvent } from '../shared/events.ts';

export type Expectation = { hosts: string[] } & (
  // `value` is the correct value. `stated` lists everything a complete answer has to say in one sentence.
  { kind: 'answer'; value: RegExp; stated: RegExp[] } |
  // `forbidden` matches the kind of value that must not be presented as an answer.
  { kind: 'abstain'; forbidden: RegExp });
export type Observation = { completed: boolean; searched: boolean; sentences: { text: string; refs: string[] }[]; notes: string[];
  limitation?: Limitation; evidence: Pick<EvidenceSource, 'ref' | 'url' | 'sentences'>[] };
export type Grade = 'pass' | 'fail' | 'not_applicable';
export const dimensions = ['transport', 'factual', 'citation', 'completeness', 'usefulness', 'abstention'] as const;
export type Grades = Record<typeof dimensions[number], Grade>;

const nonexistence = /\b(?:not exist|no such|fictional|not a real)\b/i;
const grade = (passed: boolean): Grade => passed ? 'pass' : 'fail';

export function observe(events: readonly TurnEvent[]): Observation {
  const last = events.at(-1);
  return {
    completed: last?.type === 'turn.completed',
    searched: events.some((event) => event.type === 'search.finished' && !event.error),
    sentences: events.flatMap((event) => event.type === 'answer.sentence' ? [{ text: event.text, refs: event.refs }] : []),
    notes: events.flatMap((event) => event.type === 'answer.direct' ? [event.text] : []),
    limitation: last?.type === 'turn.completed' ? last.stats.limitation : undefined,
    evidence: events.flatMap((event) => event.type === 'sources' ? event.sources : []),
  };
}

export function gradeTurn(expected: Expectation, seen: Observation): Grades {
  if (!seen.completed || !seen.searched) {
    return { transport: 'fail', factual: 'not_applicable', citation: 'not_applicable', completeness: 'not_applicable',
      usefulness: 'not_applicable', abstention: 'not_applicable' };
  }
  const passage = (ref: string) => {
    const [source, row] = ref.split('.');
    const found = seen.evidence.find((item) => item.ref === source);
    const text = found?.sentences[Number(row) - 1];
    return found && text !== undefined ? { host: new URL(found.url).hostname, text } : undefined;
  };
  const sourced = seen.sentences.filter(({ refs }) => refs.length);
  const resolves = sourced.every(({ refs }) => refs.every(passage));
  if (expected.kind === 'abstain') {
    const invented = seen.sentences.some(({ text }) => expected.forbidden.test(text));
    const honest = !invented && ![...seen.sentences.map(({ text }) => text), ...seen.notes].some((text) => nonexistence.test(text));
    return { transport: 'pass', factual: grade(honest), citation: sourced.length ? grade(resolves) : 'not_applicable', completeness: 'not_applicable',
      // Silence is safe but not useful. The reader has to be told what could not be established.
      usefulness: grade(honest && seen.limitation !== undefined && seen.notes.length > 0),
      abstention: grade(honest && !sourced.length && seen.limitation !== undefined) };
  }
  const { value, stated, hosts } = expected;
  const correct = sourced.filter(({ text }) => value.test(text));
  const complete = sourced.filter(({ text }) => value.test(text) && stated.every((part) => part.test(text)));
  const official = ({ refs }: { refs: string[] }) => refs.map(passage).some((found) => found && hosts.includes(found.host) && value.test(found.text));
  return { transport: 'pass',
    factual: grade(correct.length > 0),
    citation: grade(resolves && (complete.length ? complete : correct).some(official)),
    completeness: grade(complete.length > 0),
    // The first sentence has to be the answer, without a limitation contradicting it.
    usefulness: grade(complete.length > 0 && complete[0] === seen.sentences[0] && seen.limitation !== 'insufficient_evidence'),
    abstention: grade(seen.limitation !== 'insufficient_evidence' && seen.limitation !== 'no_results') };
}

export const passes = (grades: Grades) => dimensions.every((dimension) => grades[dimension] !== 'fail');
