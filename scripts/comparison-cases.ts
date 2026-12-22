// Expands the compact comparison cases into engine input and grades the reports.
import { readFileSync } from 'node:fs';
import type { ComparisonReport, Side } from '../shared/comparison.ts';
import type { Workspace } from '../server/src/clock.ts';
import { compareClaims, type ComparisonInput } from '../server/src/validate/compare.ts';
import { relationAgreement, statements, type Agreement } from '../server/src/validate/relations.ts';
import { readValue } from '../server/src/validate/values.ts';

type Now = [value: string, cite: string, numericClaim?: number];
type Expected = { entity: string; verdict: string; basis?: string; reasons?: string[]; intervalMinutes?: number; changeDate?: string | null };
export type ComparisonCase = {
  id: string; category: string; answer: string; question?: string; status?: string; origin?: string; workspace?: Workspace; logicalAt?: string;
  history?: string[]; historyAt?: string; current: string[]; currentAt?: string; publishedAt?: string; title?: string;
  requested?: [string, string][]; failed?: string[]; askedNew?: boolean;
  items: { entity: string; attribute: string; then: string | null; thenCites?: string[]; thenNumber?: number; now: Now[]; model: string }[];
  expect: Expected[]; counts?: Partial<ComparisonReport['coverage']>;
};
export type Dataset = { notice: string; comparisons: ComparisonCase[];
  relations: { id: string; claim: string; evidence: string; expect: Agreement }[]; values: { id: string; text: string; expect: Record<string, unknown> }[] };

const realNow = '2026-12-22T12:00:00.000Z';
export const load = (name: string) => JSON.parse(readFileSync(new URL('../eval/comparison/' + name + '.json', import.meta.url), 'utf8')) as Dataset;
const side = (value: string, cites: string[], numericClaim: number | null = null): Side => ({ value, numericClaim, currency: null, unit: null, period: null, variant: null, region: null, conditions: [], cites });

export function toInput(test: ComparisonCase): ComparisonInput {
  // Each string is one source. Several sentences in one string become its separate passages.
  const sources = (texts: string[], retrievedAt: string, title: string) => texts.map((text, index) => ({ ref: 'E' + (index + 1), title, entity: test.items[0]?.entity ?? '',
    sentences: text.split(/(?<=\.)\s(?=[A-Z])/), retrievedAt, publishedAt: test.publishedAt ?? null }));
  const sentence = test.answer.split(/(?<=\.)\s(?=[A-Z])/);
  return {
    answers: [{ messageId: 'a1', conversationId: 'c1', workspace: test.workspace ?? 'live', question: test.question ?? '', content: test.answer, status: test.status ?? 'complete',
      origin: test.origin ?? 'real', logicalAt: test.logicalAt ?? '2026-12-01T09:00:00.000Z', recordedAt: '2026-12-01T09:00:00.000Z',
      evidence: sources(test.history ?? [], test.historyAt ?? '2026-12-01T09:00:00.000Z', '').map((source) => ({ ...source, publishedAt: null, origin: test.origin ?? 'real' })) }],
    items: test.items.map((item) => {
      const own = 'Ha1.' + (Math.max(0, sentence.findIndex((text) => item.then !== null && text.includes(item.then))) + 1);
      return { entity: item.entity, attribute: item.attribute, baselineRefs: item.thenCites ?? [own], then: item.then === null ? null : side(item.then, item.thenCites ?? [own], item.thenNumber),
        nowObservations: item.now.map(([value, cite, claim]) => side(value, [cite], claim)), modelVerdict: item.model, note: '' };
    }),
    evidence: sources(test.current, test.currentAt ?? realNow, test.title ?? ''),
    requested: test.requested?.map(([entity, attribute]) => ({ entity, attribute })), failedEntities: test.failed, askedForNew: test.askedNew, realNow,
  };
}

export function gradeComparison(test: ComparisonCase, report: ComparisonReport): string[] {
  const problems: string[] = [];
  const rows = [...report.rows];
  for (const expected of test.expect) {
    const at = rows.findIndex((row) => row.entity === expected.entity);
    if (at < 0) { problems.push('no row for ' + expected.entity); continue; }
    const [row] = rows.splice(at, 1);
    if (row.verdict !== expected.verdict) problems.push(`${row.entity}: ${row.verdict}, expected ${expected.verdict} (${row.reasons.join(', ')})`);
    for (const key of ['basis', 'intervalMinutes', 'changeDate'] as const) {
      if (expected[key] !== undefined && row[key] !== expected[key]) problems.push(`${row.entity} ${key}: ${row[key]}, expected ${expected[key]}`);
    }
    for (const reason of expected.reasons ?? []) if (!row.reasons.includes(reason)) problems.push(`${row.entity} lacks reason ${reason} (${row.reasons.join(', ')})`);
  }
  if (rows.length) problems.push('unexpected rows: ' + rows.map((row) => row.entity + ' ' + row.verdict).join(', '));
  for (const [key, value] of Object.entries(test.counts ?? {})) {
    if (report.coverage[key as keyof typeof report.coverage] !== value) problems.push(`${key}: ${report.coverage[key as keyof typeof report.coverage]}, expected ${value}`);
  }
  return problems;
}

export function evaluate(name: string) {
  const data = load(name);
  const comparisons = data.comparisons.map((test) => {
    const report = compareClaims(toInput(test));
    return { id: test.id, category: test.category, verdicts: report.rows.map(({ entity, verdict }) => entity + ': ' + verdict), expected: test.expect.map(({ entity, verdict }) => entity + ': ' + verdict),
      problems: gradeComparison(test, report) };
  });
  const relations = data.relations.map(({ id, claim, evidence, expect }) => {
    const actual = relationAgreement(statements(claim), evidence);
    return { id, expected: expect, actual, problems: actual === expect ? [] : [`${actual}, expected ${expect}`] };
  });
  const values = data.values.map(({ id, text, expect }) => {
    const actual = readValue(text) as unknown as Record<string, unknown>;
    return { id, text, problems: Object.entries(expect).filter(([key, value]) => actual[key] !== value).map(([key, value]) => `${key}: ${String(actual[key])}, expected ${String(value)}`) };
  });
  const tally = (cases: { problems: string[] }[]) => ({ passed: cases.filter(({ problems }) => !problems.length).length, total: cases.length });
  return { summary: { comparisons: tally(comparisons), relations: tally(relations), values: tally(values) }, comparisons, relations, values };
}
