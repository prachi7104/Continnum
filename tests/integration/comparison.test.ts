// Compares stored answers through the real repository, including eligibility, isolation and deletion.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { Workspace } from '../../server/src/clock.ts';
import { Repo } from '../../server/src/db/repo.ts';
import { compareClaims } from '../../server/src/validate/compare.ts';
import { ineligible } from '../../server/src/validate/claims.ts';
import type { ComparisonItem, Side } from '../../shared/comparison.ts';

let dir: string;
let repo: Repo;
const real = '2026-12-01T09:00:00.000Z';
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'continuum-compare-')); repo = new Repo(dir, false, { nowIso: () => real }); });
afterEach(() => { repo.close(); rmSync(dir, { recursive: true, force: true }); });

function answer(workspace: Workspace, status = 'complete', logical = real) {
  const conversationId = repo.create(workspace, logical);
  const admitted = repo.admit({ conversationId, clientTurnId: 'a', text: 'What does Hostly Pro cost?', tz: 'UTC', route: 'research', logicalNow: new Date(logical), realNow: real });
  if (admitted.kind !== 'admitted') throw new Error(admitted.kind);
  const { turn } = admitted;
  repo.saveEvidence(turn, [{ ref: 'E1', url: 'https://hostly.example/', title: 'Hostly pricing', domain: 'hostly.example', domainMatch: 'exact', entity: 'Hostly', query: 'Hostly',
    sentences: ['Hostly Pro costs $25 per month.'], retrievedAt: real, publishedAt: null }], 'test');
  repo.appendSentence(turn, 'Hostly Pro costs $25 per month. [E1.1]', ['E1.1']);
  repo.finish(turn, status === 'complete' ? 'COMPLETED' : 'CANCELLED', status, {});
  return { id: turn.assistantMessageId, conversationId };
}
const side = (value: string, cite: string): Side => ({ value, numericClaim: null, currency: null, unit: null, period: null, variant: null, region: null, conditions: [], cites: [cite] });
const compare = (id: string, workspace: Workspace) => {
  const item: ComparisonItem = { entity: 'Hostly', attribute: 'price', baselineRefs: ['H' + id + '.1'], then: side('$25 per month', 'H' + id + '.1'), nowObservations: [side('$30 per month', 'E1.1')], modelVerdict: 'unchanged', note: '' };
  return compareClaims({ answers: repo.historicalAnswers(workspace, [id]), items: [item], realNow: '2026-12-22T12:00:00.000Z', requested: [{ entity: 'Hostly', attribute: 'price' }],
    evidence: [{ ref: 'E1', title: 'Hostly pricing', entity: 'Hostly', sentences: ['Hostly Pro costs $30 per month.'], retrievedAt: '2026-12-22T12:00:00.000Z', publishedAt: null }] });
};

test('a stored sourced answer gives an evidence-based change, whatever the model concluded', () => {
  const report = compare(answer('live').id, 'live');
  expect(report.rows[0]).toMatchObject({ verdict: 'changed', basis: 'evidence', modelVerdict: 'unchanged', intervalMinutes: 21 * 1440 + 180 });
  expect(report.verdictDisagreements).toBe(1);
});

test('a cancelled answer is excluded and cannot supply the earlier value', () => {
  const { id } = answer('live', 'cancelled');
  expect(ineligible(repo.historicalAnswers('live', [id])[0])).toBe('cancelled_answer');
  const report = compare(id, 'live');
  expect(report.excluded).toEqual([{ messageId: id, reason: 'cancelled_answer' }]);
  expect(report.rows).toMatchObject([{ verdict: 'unverified', then: null }]);
});

test('answers stay inside their workspace and disappear with their conversation', () => {
  const lab = answer('lab', 'complete', '2027-05-01T09:00:00.000Z');
  expect(repo.historicalAnswers('live', [lab.id])).toEqual([]);
  expect(compare(lab.id, 'live').rows[0].verdict).toBe('unverified');
  // The Lab date is in the future. The interval still uses the real retrieval times.
  expect(compare(lab.id, 'lab').rows[0]).toMatchObject({ verdict: 'changed', intervalMinutes: 21 * 1440 + 180, changeDate: null });
  repo.delete(lab.conversationId);
  expect(repo.historicalAnswers('lab', [lab.id])).toEqual([]);
});
