// Phase 6B: dates, one-time prices, qualifiers, paraphrases, copies and freshness. Names and values differ from every fixture on purpose.
import { describe, expect, test } from 'vitest';
import { copies } from '../../shared/copies.ts';
import { limitationFor } from '../../server/src/evidence/limitation.ts';
import { releaseAnswer } from '../../server/src/evidence/release.ts';
import { sourceContext, type StoredSource } from '../../server/src/evidence/sources.ts';
import { compareClaims } from '../../server/src/validate/compare.ts';
import { namesIn } from '../../server/src/validate/claims.ts';
import { uncovered, type RecheckPlan } from '../../server/src/engine/reverify.ts';

const fetched = '2026-12-22T06:00:00.000Z';
const page = (sentences: string[], ref = 'E1', extra: Partial<StoredSource> = {}): StoredSource => ({ ref, url: `https://${ref.toLowerCase()}.example.com/`, domain: ref.toLowerCase() + '.example.com', title: 'Page',
  entity: 'Ondaro', domainMatch: 'none', sentences, retrievedAt: fetched, publishedAt: null, query: 'Ondaro', ...extra });
const says = (draft: string, ...sources: StoredSource[]) => releaseAnswer(draft + ' [E1.1].', sources).sentences.map(({ text }) => text);
const side = (value: string, ref: string) => ({ value, numericClaim: null, currency: null, unit: null, period: null, variant: null, region: null, conditions: [], cites: [ref] });
const check = (earlier: string, value: string, attribute: string, sources: StoredSource[], entity = 'Ondaro', then: string | null = null) => compareClaims({
  answers: [{ messageId: 'a', conversationId: 'c', workspace: 'live', question: 'Tell me about Ondaro', content: earlier, status: 'complete', origin: 'real', logicalAt: '2026-12-01T09:00:00.000Z', recordedAt: '2026-12-01T09:00:00.000Z', evidence: [] }],
  items: [{ entity, attribute, baselineRefs: ['Ha.1'], then: then === null ? null : side(then, 'Ha.1'), nowObservations: [side(value, 'E1.1')] }], evidence: sources, realNow: fetched }).rows[0];

describe('dates', () => {
  const said = 'Ondaro 7 was released on 14 May 2025.';
  test.each(['May 14, 2025', '2025-05-14', '14th of May 2025', 'May 14th, 2025'])('%s equals 14 May 2025', (written) => {
    expect(check(said, written, 'release date', [page([`Ondaro 7 was released on ${written}.`])], 'Ondaro 7').verdict).toBe('unchanged');
  });
  test('another day differs, and a month or year alone is too vague to decide', () => {
    expect(check(said, '15 May 2025', 'release date', [page(['Ondaro 7 was released on 15 May 2025.'])], 'Ondaro 7').verdict).toBe('changed');
    for (const vague of ['May 2025', '2025']) {
      const row = check(said, vague, 'release date', [page([`Ondaro 7 was released in ${vague}.`])], 'Ondaro 7');
      expect([row.verdict, row.reasons]).toEqual(['incomparable', ['precision_mismatch']]);
    }
  });
  test('a founding year is a date, stays true, and conflicts with another founding year', () => {
    expect(check('Ondaro was founded in 1998.', '1998', 'founding date', [page(['Founded in 1998, Ondaro employs 40 people.'])]).verdict).toBe('unchanged');
    expect(check('Ondaro was founded in 1998.', '1998', 'founding date', [page(['Ondaro was founded in 1998.']), page(['Ondaro was founded in 2001.'], 'E2')]).verdict).toBe('conflicting');
  });
  test('a date for something else is not the release date', () => {
    expect(check(said, '3 June 2025', 'release date', [page(['Support for Ondaro 7 ends on 3 June 2025.'])], 'Ondaro 7').now).toEqual([]);
    expect(check(said, '3 June 2025', 'release date', [page(['Ondaro 7.2 was released on 3 June 2025.'])], 'Ondaro 7').now).toEqual([]);
  });
  test('months and weekdays are not names', () => {
    expect(namesIn('Ondaro 7 was released on Wednesday, 14 May 2025.')).toEqual(['Ondaro 7']);
    expect(namesIn('In March, Ondaro raised its price.')).toEqual(['Ondaro']);
  });
});

describe('prices', () => {
  test('a stated one-time price needs no billing period', () => {
    const row = check('The Ondaro camera has a one-time price of USD 410.', 'USD 450', 'price', [page(['The Ondaro camera retails for USD 450.'])]);
    expect([row.verdict, row.then?.period, row.now[0]?.period]).toEqual(['changed', 'one_time', 'one_time']);
  });
  test.each(['Ondaro costs USD 450.', 'Ondaro costs USD 450, billed once a year.', 'Ondaro costs USD 450 per month.'])('%s is not taken as a one-time price', (text) => {
    expect(check('Ondaro has a one-time price of USD 410.', 'USD 450', 'price', [page([text])]).verdict).toBe('incomparable');
  });
  test('a different price with an unknown region is not called a change', () => {
    const row = check('Ondaro Pro costs USD 20 per month.', 'USD 26', 'price', [page(['In Germany, Ondaro Pro costs USD 26 per month.'])]);
    expect([row.verdict, row.reasons]).toEqual(['incomparable', ['qualifier_unknown:region']]);
    expect(check('Ondaro Pro costs USD 20 per month.', 'USD 20', 'price', [page(['In Germany, Ondaro Pro costs USD 20 per month.'])]).verdict).toBe('unchanged');
  });
  test('a "$" in a country with its own dollar is not read as US dollars', () => {
    expect(check('Ondaro Pro costs USD 20 per month in Canada.', '$20', 'price', [page(['Ondaro Pro costs $20 per month in Canada.'])]).reasons).toContain('qualifier_unknown:currency');
    expect(check('Ondaro Pro costs USD 20 per month.', '$20', 'price', [page(['Ondaro Pro costs $20 per month.'])]).reasons).toContain('currency_symbol_assumed');
  });
});

describe('who holds a role', () => {
  const said = 'Mira Castellan is the CEO of Ondaro.';
  const now = page(['Mira Castellan is the CEO of Ondaro.']);
  const row = (other: string) => check(said, 'Mira Castellan', 'CEO', [now, page([other], 'E2')], 'Ondaro', 'Mira Castellan');
  test.each(['Theo Lindqvist is the chief executive officer of Ondaro.', 'Ondaro CEO Theo Lindqvist opened the event.', 'Theo Lindqvist, CEO of Ondaro, spoke first.'])('a different holder is a conflict: %s', (text) => {
    expect(row(text).verdict).toBe('conflicting');
  });
  test.each(['Theo Lindqvist is the former CEO of Ondaro.', 'Theo Lindqvist is the co-CEO of Ondaro.', 'Theo Lindqvist is the CEO of Ondaro Bank.', 'Theo Lindqvist met the CEO of Ondaro.', 'Theo Lindqvist is the CFO of Ondaro.', 'Theo Lindqvist is not the CEO of Ondaro.'])('no conflict: %s', (text) => {
    expect(row(text).verdict).toBe('unchanged');
  });
});

describe('safe paraphrases', () => {
  test.each([
    ["Ondaro's Basic plan is priced at $8 per month", 'Ondaro charges $8 each month for the Basic plan.'], ['Ondaro has 4 offices', 'Ondaro has four offices.'],
    ['Mira Castellan is the CEO of Ondaro', 'Mira Castellan is the chief executive of Ondaro.'], ['Ondaro Basic costs $80 per year', 'Ondaro Basic costs $80 annually.'],
  ])('%s is supported by "%s"', (claim, text) => { expect(says(claim, page([text]))).toHaveLength(1); });
  test.each([
    ['Ondaro has 4 offices', 'Ondaro does not have four offices.'], ['Ondaro has 4 offices', 'Ondaro has forty-four offices.'], ['Ondaro has 4 offices', 'Ondaro has five offices.'],
    ['Ondaro Basic costs $8 per month', 'Ondaro charges an $8 setup fee and $15 per month for Basic.'], ['Ondaro Basic costs $8 per month', 'Velmo charges $8 each month for the Basic plan.'],
    ['Ondaro Basic costs $8 per month', 'Ondaro Basic costs $8 per month, billed annually.'], ['Ondaro acquired 3 companies', 'Three companies acquired Ondaro.'],
  ])('%s is not supported by "%s"', (claim, text) => { expect(says(claim, page([text]))).toEqual([]); });
});

describe('copied pages', () => {
  const long = 'Ondaro Basic costs USD 8 per month and includes twenty projects, email support and a public status page.';
  test('the same address or a long identical passage is one source', () => {
    expect([...copies([page([long]), page([long], 'E2'), page(['Other text.'], 'E3', { url: 'https://www.e1.example.com' })])]).toEqual([['E2', 'E1'], ['E3', 'E1']]);
  });
  test('a short shared fact or a different number is not a copy', () => {
    expect(copies([page(['Ondaro Basic costs USD 8 per month.']), page(['Ondaro Basic costs USD 8 per month.'], 'E2')]).size).toBe(0);
    expect(copies([page([long]), page([long.replace('USD 8', 'USD 9')], 'E2')]).size).toBe(0);
  });
  test('a copy keeps its reference but is marked as repeated', () => {
    const sources = [page([long]), page([long], 'E2')];
    const row = check('Ondaro Basic costs USD 8 per month.', 'USD 8', 'price', sources);
    expect(row.now[0].refs).toEqual(['E1.1', 'E2.1']);
    expect(row.reasons).toContain('copied_sources');
    expect(sourceContext(sources)).toContain('id="E2" same_text_as="E1"');
  });
  test('two values on one page stay two observations', () => {
    expect(says('Ondaro Basic costs $8 per month', page(['Ondaro Basic costs $8 per month.', 'Ondaro Basic costs $9 per month.'])).at(-1)).toMatch(/also gives a different value: \$9/);
  });
  test('a subject that the retrieved pages already name costs no second search', () => {
    const plan = { entities: ['Ondaro Basic', 'Velmo'], claims: [] } as unknown as RecheckPlan;
    expect(uncovered(plan, ['pricing'], [page([long])]).map(({ entity }) => entity)).toEqual(['Velmo']);
  });
});

describe('recent is not the same as current', () => {
  const claim = 'Ondaro Basic costs $8 per month';
  const row = (text: string) => check('Ondaro Basic costs $5 per month.', '$8 per month', 'price', [page([text])]);
  test.each(['As of 1 December 2026, Ondaro Basic costs $8 per month.', 'Ondaro Basic cost $8 per month in June 2026.', 'As of September 2026, Ondaro Basic costs $8 per month.', 'In 2026, Ondaro Basic cost $8 per month.', 'As of 30 November 2025, Ondaro Basic costs $8 per month.'])('a dated snapshot is not current: %s', (text) => {
    expect(says(claim, page([text]))).toEqual([]);
    expect(row(text).verdict).toBe('unverified');
  });
  test.each([['As of 22 December 2026, Ondaro Basic costs $8 per month.', 'stated_now'], ['Ondaro Basic has cost $8 per month since 2023.', 'continuing'], ['Effective 1 October 2026, Ondaro Basic costs $8 per month.', 'continuing'],
    ['Ondaro Basic now costs $8 per month.', 'stated_now'], ['Ondaro Basic costs $8 per month.', 'undated']])('%s is read as %s', (text, freshness) => {
    expect(row(text)).toMatchObject({ verdict: 'changed', now: [{ applicable: { freshness } }] });
  });
  test('a price that starts later is not current yet', () => {
    expect(row('Effective 1 February 2027, Ondaro Basic costs $8 per month.').verdict).toBe('unverified');
  });
  test('a price change within one year keeps only the later price', () => {
    const text = 'Ondaro Basic cost $5 per month in March 2026, but now costs $8 per month.';
    expect(row(text).verdict).toBe('changed');
    expect(says('Ondaro Basic costs $5 per month', page([text]))).toEqual([]);
  });
  test('a claim may repeat the date, and then it does not answer a question about today', () => {
    const dated = 'As of September 2026, Ondaro Basic costs $8 per month';
    const sources = [page([dated + '.'])];
    expect(says(dated, ...sources)).toHaveLength(1);
    expect(says('As of 2026, Ondaro Basic costs $8 per month', ...sources)).toEqual([]);
    expect(limitationFor('What does Ondaro Basic cost?', releaseAnswer(dated + ' [E1.1].', sources).sentences, [], sources)?.kind).toBe('insufficient_evidence');
  });
  test('completed events keep their date', () => {
    expect(says('Ondaro raised $9M in June 2026', page(['Ondaro raised $9M in June 2026.']))).toHaveLength(1);
  });
});
