// Verdict, coverage and provenance rules of the comparison engine, beyond the evaluation dataset.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { evaluate, load, toInput, type ComparisonCase } from '../../scripts/comparison-cases.ts';
import { support } from '../../server/src/evidence/support.ts';
import { selectSources } from '../../server/src/evidence/sources.ts';
import { compareClaims } from '../../server/src/validate/compare.ts';
import { extractClaims } from '../../server/src/validate/claims.ts';
import { parseValues, readValue, relate } from '../../server/src/validate/values.ts';

type Item = ComparisonCase['items'][number];
const item = (now: string | null, extra: Partial<Item> = {}): Item => ({ entity: 'Hostly', attribute: 'price', then: '$25 per month', now: now ? [[now, 'E1.1']] : [], model: 'changed', ...extra });
const input = (test: Partial<ComparisonCase>) => toInput({ id: '', category: '', answer: 'Hostly Pro costs $25 per month.', current: [], items: [], expect: [], ...test });
const run = (test: Partial<ComparisonCase>) => compareClaims(input(test));
const verdict = (current: string, now: string, extra: Partial<ComparisonCase> = {}) => run({ current: [current], items: [item(now)], ...extra }).rows[0].verdict;

describe('comparison dataset', () => {
  it.each(['development', 'held-out'])('%s cases all pass', (name) => {
    const { comparisons, relations, values } = evaluate(name);
    expect([...comparisons, ...relations, ...values].filter(({ problems }) => problems.length)).toEqual([]);
  });
  it('keeps the held-out cases as they were before the engine existed', () => {
    const text = readFileSync(new URL('../../eval/comparison/held-out.json', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    expect(createHash('sha256').update(text).digest('hex')).toBe('1110492f41eb4e32605f56452e3c8b408906281f84cea56346b258b17f757e14');
  });
  it('counts every row exactly once', () => {
    for (const test of [...load('development').comparisons, ...load('held-out').comparisons]) {
      const { rows, coverage } = compareClaims(toInput(test));
      const count = (name: string) => rows.filter((row) => row.verdict === name).length;
      expect(coverage.requested, test.id).toBe(rows.length);
      expect(coverage.comparable + count('incomparable') + count('new') + coverage.unsupported + coverage.missing, test.id).toBe(rows.length);
    }
  });
});

describe('current observations', () => {
  it.each([
    ['changed', 'Hostly raised the Pro price from $25 to $30 per month.', '$30'],
    ['unverified', 'Hostly raised the Pro price from $25 to $30 per month.', '$25'],
    ['unchanged', 'Hostly will raise the Pro price from $25 to $30 per month.', '$25'],
    ['unverified', 'Hostly will raise the Pro price from $25 to $30 per month.', '$30'],
    ['unverified', 'Unlike Hostly Pro, Zedhost costs $30 per month.', '$30'],
    ['unverified', 'Hostly rival Zedhost Pro costs $30 per month.', '$30'],
    ['unverified', 'Hostly Pro has a setup fee of $30 per month.', '$30'],
    ['unverified', 'Hostly Pro could cost $30 per month.', '$30'],
    ['unverified', 'Hostly Pro does not cost $30 per month.', '$30'],
    ['unverified', 'Hostly Pro costs $300 per month.', '$30'],
    ['unverified', 'Hostly Pro costs $20 to $40 per month.', '$20'],
    ['incomparable', 'Hostly Pro costs $30 per month for students.', '$30'],
    ['incomparable', 'Hostly Pro (billed annually) costs $20 per month.', '$20'],
    ['incomparable', 'Hostly Pro starts at $20 per month.', '$20'],
    ['changed', 'Hostly Pro starts at $30 per month.', '$30'],
    ['incomparable', 'Hostly Pro costs ¥30 per month.', '¥30'],
    ['changed', 'Hostly Free costs $0 per month, Hostly Pro costs $30 per month and Hostly Team costs $99 per month.', '$30 per month'],
    ['incomparable', 'Hostly Free costs $0 per month, Hostly Pro costs $30 per month and Hostly Team costs $99 per month.', '$99 per month'],
  ])('%s: %s [%s]', (expected, current, now) => expect(verdict(current, now)).toBe(expected));

  it.each([['Gitly CEO Kay Vale spoke.', 'changed'], ['Kay Vale is not the CEO of Gitly.', 'unverified'], ['Kay Vale interviewed the CEO of Gitly.', 'unverified'], ['Ada Quill replaced Kay Vale as CEO of Gitly.', 'unverified']])(
    'reads a role holder only from a direct statement: %s', (current, expected) => {
      expect(verdict(current, 'Kay Vale', { answer: 'Bo Lark is the CEO of Gitly.', items: [item('Kay Vale', { entity: 'Gitly', attribute: 'CEO', then: 'Bo Lark' })] })).toBe(expected);
    });

  it('uses a page title as the subject only for a page about one product', () => {
    expect(verdict('Pro From $30 / month', '$30', { title: 'Pricing | Hostly' })).toBe('changed');
    expect(verdict('Zedhost Pro costs $30 per month', '$30', { title: 'Hostly pricing' })).toBe('unverified');
    expect(verdict('Pro costs $30 per month', '$30', { title: 'Hostly alternatives' })).toBe('unverified');
  });

  it('reads through Markdown escapes and bold text in retrieved pages', () => {
    const limit = { entity: 'ROW_MAX_WIDTH', attribute: 'default setting', then: '2000' };
    expect(verdict('The default setting for ROW\\_MAX\\_WIDTH is 2000.', '2000', { answer: 'The default setting for ROW_MAX_WIDTH is 2000.', items: [item('2000', limit)] })).toBe('unchanged');
    expect(verdict('**Hostly Pro** costs **$30** per month.', '$30')).toBe('changed');
  });

  it('keeps a billing period with the price, not with storage in the same clause', () => {
    const storage = { entity: 'Hostly', attribute: 'storage', then: '5 GB' };
    expect(verdict('Hostly includes 10 GB of storage.', '10 GB', { answer: 'Hostly starts at $9 monthly with 5 GB of storage.', items: [item('10 GB', storage)] })).toBe('changed');
  });

  it('ignores qualifiers that the model states and the passage does not', () => {
    const lying = input({ current: ['Hostly costs $30.'], answer: 'Hostly costs $25.', items: [item('$30', { then: '$25' })] });
    const [side] = lying.items as { then: { period: string }; nowObservations: { period: string; variant: string }[] }[];
    side.then.period = side.nowObservations[0].period = 'month';
    side.nowObservations[0].variant = 'Team';
    const [row] = compareClaims(lying).rows;
    expect(row).toMatchObject({ verdict: 'incomparable', now: [{ period: null, variant: null }] });
    expect(row.reasons).toEqual(expect.arrayContaining(['qualifier_unsupported:period', 'qualifier_unknown:period', 'qualifier_unsupported:variant']));
  });
});

describe('coverage', () => {
  it('counts malformed, missing and unrequested items without improving coverage', () => {
    const report = compareClaims({ ...input({ current: ['Hostly Pro costs $30 per month.'] }), items: [null, {}, 'x'] });
    expect(report).toMatchObject({ invalidItems: 3, coverage: { requested: 1, comparable: 0, missing: 1 }, headline: "Checked 1 · 1 couldn't confirm" });
    const padded = run({ current: ['Otherly costs $5 per month.'], items: [item('$5 per month', { entity: 'Otherly', then: null })] });
    expect(padded.coverage.requested).toBe(1);
    expect(padded.unrequested).toHaveLength(1);
  });
  it('covers a repeated value only when the item cites both sentences', () => {
    const answer = 'Hostly Pro costs $25 per month. In short, Hostly Pro is $25 per month.';
    const current = ['Hostly Pro costs $30 per month.'];
    expect(run({ answer, current, items: [item('$30 per month')] }).coverage).toMatchObject({ requested: 2, missing: 1 });
    expect(run({ answer, current, items: [item('$30 per month', { thenCites: ['Ha1.1', 'Ha1.2'] })] }).coverage).toMatchObject({ requested: 1, missing: 0 });
  });
});

describe('basis and time', () => {
  const answer = 'Hostly Pro costs $25 per month. [E1.1]';
  const current = ['Hostly Pro costs $30 per month.'];
  const items = [item('$30 per month')];
  it('needs a stored source for the same offer before it claims an evidence basis', () => {
    expect(run({ answer, current, items, history: ['Hostly Pro costs $25 per month.'] }).rows[0].basis).toBe('evidence');
    expect(run({ answer, current, items, history: ['Hostly Team costs $25 per month.'] }).rows[0].basis).toBe('claim_only');
    expect(run({ answer: 'Hostly Pro costs $25 per month.', current, items, history: ['Hostly Pro costs $25 per month.'] }).rows[0].basis).toBe('claim_only');
  });
  it('says that an unsupported earlier answer may have been wrong', () => {
    expect(run({ current, items }).rows[0].statement).toContain('may have been wrong');
  });
  it('never derives an interval or change date from a simulated date', () => {
    const [row] = run({ answer, current, items, workspace: 'lab', logicalAt: '2030-01-01T00:00:00.000Z', history: ['Hostly Pro costs $25 per month.'], historyAt: '2026-12-22T11:30:00.000Z' }).rows;
    expect(row).toMatchObject({ intervalMinutes: 30, changeDate: null });
    expect(row.statement).toContain('30 minutes apart; this shows a difference between retrievals, not a dated change');
    expect(row.statement).not.toContain('2030');
  });
  it('reports no interval when the stored times are out of order', () => {
    const [row] = run({ answer, current, items, history: ['Hostly Pro costs $25 per month.'], historyAt: '2026-12-23T00:00:00.000Z' }).rows;
    expect(row).toMatchObject({ intervalMinutes: null, changeDate: null });
    expect(row.reasons).toContain('retrieval_times_out_of_order');
  });
});

describe('historical claims', () => {
  const claims = (test: Partial<ComparisonCase>) => extractClaims(input(test).answers);
  it('separates statements, sourced statements and comparable observations', () => {
    expect(claims({}).claims[0]).toMatchObject({ id: 'Ha1.1', standing: 'statement' });
    expect(claims({ answer: 'Hostly Pro costs $25. [E1.1]', history: ['Hostly Pro costs $25.'] }).claims[0].standing).toBe('evidence_backed');
    expect(claims({ answer: 'Hostly Pro costs $25 per month. [E1.1]', history: ['Hostly Pro costs $25 per month.'] }).claims[0]).toMatchObject({
      standing: 'comparable_observation', evidenceRefs: ['E1.1'], evidenceRetrievedAt: ['2026-12-01T09:00:00.000Z'] });
    expect(claims({ answer: 'It costs $25.' }).claims[0].standing).toBe('incomplete');
  });
  it('attaches a citation stored after the full stop to the sentence before it', () => {
    const { claims: found } = claims({ answer: 'Hostly Pro costs $25 per month. [E1.1]\n\nZedhost Pro costs $9 per month. [E2.1]', history: ['Hostly Pro costs $25 per month.', 'Zedhost Pro costs $9 per month.'] });
    expect(found.map(({ text, evidenceRefs }) => [text, evidenceRefs])).toEqual([['Hostly Pro costs $25 per month.', ['E1.1']], ['Zedhost Pro costs $9 per month.', ['E2.1']]]);
  });
  it('excludes answers that are not complete, not real or only state a limitation', () => {
    expect(claims({ status: 'cancelled' }).excluded).toEqual([{ messageId: 'a1', reason: 'cancelled_answer' }]);
    expect(claims({ status: 'error' }).excluded[0].reason).toBe('incomplete_answer');
    expect(claims({ origin: 'fake' }).excluded[0].reason).toBe('scripted_answer');
    expect(claims({ origin: 'sample' }).excluded[0].reason).toBe('sample_outside_lab');
    expect(claims({ answer: "I couldn't establish a reliable price from the sources I found." }).claims).toEqual([]);
  });
});

describe('values', () => {
  it('leaves ambiguous numbers unparsed', () => {
    for (const text of ['1,5', '1e3', '24/7', '1/2/2026', '€1.234', 'Q3 2026', '5m', '31 February 2026']) expect(parseValues(text).filter(({ kind }) => kind !== 'date'), text).toEqual([]);
  });
  it('compares only like with like', () => {
    const compare = (a: string, b: string, hint = '') => relate(readValue(a, hint), readValue(b, hint));
    expect(compare('1 GB', '1 GiB')).toBe('different');
    expect(compare('1 TB', '1000 GB')).toBe('equal');
    expect(compare('$10-$20', '$15')).toBe('unclear');
    expect(compare('18.2', '18.2.1', 'version')).toBe('unclear');
    expect(compare('Postgres 17 server', 'Postgres client')).toBe('unclear');
  });
});

describe('live answer path', () => {
  it('withholds a reversed relationship and keeps the stated one', () => {
    const passage = { text: 'Acme acquired Beta.', title: '' };
    expect(support('Beta acquired Acme.', passage)).toBeUndefined();
    expect(support('Acme acquired Beta.', passage)).toBeDefined();
  });
  it('extracts prices written with a currency code', () => {
    const select = (content: string) => selectSources([{ url: 'https://example.com/pricing', title: 'Hostly pricing', content, score: 1, publishedAt: null, retrievedAt: '', query: 'Hostly Pro price', entity: 'Hostly' }],
      ['Hostly'], 'What does Hostly Pro cost per month?')[0].sentences;
    expect(select('## Pro\n25 USD\n/ month\nFor teams\n- 8 GB disk')).toContain('Pro 25 USD / month');
    expect(select('Pro\n\nEUR 25 per month\n\nEmail support')).toContain('Pro EUR 25 per month');
  });
});
