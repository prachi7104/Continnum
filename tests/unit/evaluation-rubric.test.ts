// Applies the stricter rubric to recorded and scripted turns. The recorded verdicts themselves must never change.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { cases } from '../../scripts/live-evaluation.ts';
import { gradeTurn, passes, type Observation } from '../../scripts/evaluation-rubric.ts';

const text = readFileSync('eval/results/phase-5a-live.json', 'utf8').replace(/\r\n/g, '\n');
type Recorded = { stage: string; terminal: string; answer: string; released: { text: string; refs: string[] }[]; evidence: Observation['evidence'] };
const recorded = (stage: string): Recorded => (JSON.parse(text) as { stages: Recorded[] }).stages.find((item) => item.stage === stage)!;
const observed = (stage: string): Observation => {
  const { terminal, released, evidence } = recorded(stage);
  return { completed: terminal === 'turn.completed', searched: true, sentences: released, notes: [], evidence };
};
const all = { transport: 'pass', factual: 'pass', citation: 'pass', completeness: 'pass', usefulness: 'pass', abstention: 'pass' };

test('the original live results are preserved', () => {
  expect(createHash('sha256').update(text).digest('hex')).toBe('baea737390dfb1c900e14fdd22a3617c97a2336bda4ff97de71870f0adf4c302');
  for (const stage of ['fact', 'pricing', 'insufficient']) expect(recorded(stage).answer).toBe('pass');
});

test('the rubric separates the one useful live answer from the two that only passed', () => {
  expect(gradeTurn(cases.fact.expectation, observed('fact'))).toEqual(all);
  expect(gradeTurn(cases.pricing.expectation, observed('pricing'))).toEqual({ ...all, completeness: 'fail', usefulness: 'fail' });
  expect(gradeTurn(cases.insufficient.expectation, observed('insufficient'))).toEqual({ transport: 'pass', factual: 'pass', citation: 'not_applicable',
    completeness: 'not_applicable', usefulness: 'fail', abstention: 'fail' });
});

const answer = (sentence: string, passage = '### Pro - from $25/month', url = 'https://supabase.com/pricing', extra: Partial<Observation> = {}): Observation => ({
  completed: true, searched: true, notes: [], sentences: [{ text: sentence, refs: ['E1.1'] }], evidence: [{ ref: 'E1', url, sentences: [passage] }], ...extra });
test('each dimension can fail on its own', () => {
  const { expectation } = cases.pricing;
  const good = 'The Supabase Pro plan costs from $25 a month.';
  expect(gradeTurn(expectation, answer(good))).toEqual(all);
  expect(gradeTurn(expectation, answer('The Supabase Pro plan costs $25 a month.'))).toMatchObject({ factual: 'pass', completeness: 'fail' });
  expect(gradeTurn(expectation, answer('The Supabase Pro plan costs from $30 a month.'))).toMatchObject({ transport: 'pass', factual: 'fail' });
  expect(gradeTurn(expectation, answer(good, undefined, 'https://reseller.example/'))).toMatchObject({ factual: 'pass', citation: 'fail' });
  expect(gradeTurn(expectation, answer(good, 'Pro has 8 GB disk'))).toMatchObject({ factual: 'pass', citation: 'fail' });
  const buried = answer(good);
  buried.sentences.unshift({ text: 'Supabase is a database platform.', refs: [] });
  expect(gradeTurn(expectation, buried)).toMatchObject({ completeness: 'pass', usefulness: 'fail' });
  expect(gradeTurn(expectation, answer(good, undefined, undefined, { limitation: 'insufficient_evidence' }))).toMatchObject({ completeness: 'pass', abstention: 'fail' });
  expect(gradeTurn(expectation, answer(good, undefined, undefined, { completed: false }))).toMatchObject({ transport: 'fail', factual: 'not_applicable' });
});

test('abstention must be explained and must not deny that the product exists', () => {
  const { expectation } = cases.insufficient;
  const honest: Observation = { completed: true, searched: true, sentences: [], evidence: [], limitation: 'insufficient_evidence', notes: ["I couldn't establish a reliable price from the sources I found."] };
  expect(passes(gradeTurn(expectation, honest))).toBe(true);
  expect(gradeTurn(expectation, { ...honest, sentences: [{ text: 'Veltrane Ledger does not exist.', refs: [] }] })).toMatchObject({ factual: 'fail', usefulness: 'fail' });
  expect(gradeTurn(expectation, { ...honest, sentences: [{ text: 'Veltrane costs $9 per month.', refs: [] }] })).toMatchObject({ factual: 'fail', abstention: 'fail' });
});
