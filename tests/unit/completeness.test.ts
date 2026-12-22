// Pricing layouts and gate cases taken from the shape of live run 5a-01. Products, pages and prices are invented.
import { describe, expect, test } from 'vitest';
import { releaseAnswer } from '../../server/src/evidence/release.ts';
import { selectSources, type StoredSource } from '../../server/src/evidence/sources.ts';

const select = (content: string, question: string) => selectSources([{ entity: 'Acme', query: question, url: 'https://acme.com/pricing',
  title: 'Pricing | Acme', content, score: 1, publishedAt: null, retrievedAt: '2026-12-22T06:00:00.000Z' }], ['Acme'], question)[0];
const page = (sentence: string, title = 'https://acme.com/pricing.md'): StoredSource => ({ ref: 'E1', url: 'https://acme.com/', domain: 'acme.com', title,
  entity: 'Acme', domainMatch: 'exact', sentences: [sentence], retrievedAt: '2026-12-22T06:00:00.000Z', publishedAt: null, query: 'Acme' });
const sourced = (claim: string, passage: string, title?: string) =>
  releaseAnswer(claim + ' [E1.1].', [page(passage, title)]).sentences.some(({ support }) => support === 'sourced');
const supportedBy = (claim: string, source: StoredSource) => source.sentences.some((_, i) =>
  releaseAnswer(claim + ' [E1.' + (i + 1) + '].', [source]).sentences.some(({ support }) => support === 'sourced'));
const ask = (plan: string) => 'What is the current monthly price of the Acme ' + plan + ' plan?';

describe('pricing cards', () => {
  test('the price of the requested plan outranks a sibling that only mentions the plan', () => {
    const source = select(['# Simple pricing', '## Tools', '### Solo', 'For people who ship on their own.', '', 'From', '', '$12', '', '/ month', '', 'Get Started', '',
      'Everything in the Free Plan, plus:', '- 5 GB disk size', 'then $0.10 per GB [...] ', '- Email support', '', '### Crew', '', 'Add shared access.', '', 'From', '', '$80', '',
      '/ month', '', 'Everything in the Solo Plan, plus: [...]', '## Compute', '### Solo', 'Paid plans include $5/mo in credits.'].join('\n'), ask('Solo'));
    expect(source.sentences).toContain('Solo From $12 / month');
    expect(supportedBy('The Acme Solo plan costs from $12 a month', source)).toBe(true);
    expect(supportedBy('The Acme Solo plan costs $12 a month', source)).toBe(false);
    expect(supportedBy('The Acme Crew plan costs from $12 a month', source)).toBe(false);
    expect(supportedBy('The Acme Solo plan costs from $80 a month', source)).toBe(false);
  });

  // Held out: written before the correction and not used to design it.
  test.each([
    ['price and period on one line', '## Basic\n$7/month\nStart now\n## Gold\n$21/month', 'Basic', 'Basic $7/month', '$21'],
    ['plan names without headings', '# Pricing\nStarter\n$9\nper month\nTeam\n$18\nper month', 'Team', 'Pricing Team $18 per month', undefined],
    ['billing condition under the price', '### Plus\n€20\nper user / month\nbilled annually\n### Max\n€40\nper user / month\nbilled annually', 'Plus', 'Plus €20 per user / month billed annually', undefined],
    ['two billing periods on one line', '### Light\n$49/month ($39/month annual)\n### Growth\n$87/month ($69/month annual)', 'Light', 'Light $49/month ($39/month annual)', undefined],
    ['two billing periods in one card', '### Pro\nMonthly\n$25\nAnnual\n$240', 'Pro', 'Pro Monthly $25', undefined],
    ['condition before the price', '### Storage\nFirst 10 GB free, then\n$0.02\nper GB', 'Storage', 'Storage First 10 GB free, then $0.02 per GB', undefined],
    ['heading that limits every plan below it', '# Legacy plans\n### Pro\n$15\n/ month', 'Pro', 'Legacy plans Pro $15 / month', undefined],
  ])('held out: %s', (_name, content, plan, expected, absent) => {
    const { sentences } = select(content, ask(plan));
    expect(sentences).toContain(expected);
    if (absent) expect(sentences.join('\n')).not.toContain(expected.split(' ')[0] + ' ' + absent);
  });
  // Found by probing after the first correction.
  test.each([
    ['bold plan names', '# Plans\n**Starter**\n$10 / month\n**Growth**\n$30 / month', 'Growth', 'Plans Growth $30 / month'],
    ['a description between the name and the price', 'Basic\nGood for one person\n£5\n/month, billed yearly\nPlus\nGood for two\n£9\n/month, billed yearly', 'Plus', 'Plus £9 /month, billed yearly'],
    ['a price written as a list item', '### Pro\n- $20 / month\n- 5 seats', 'Pro', 'Pro $20 / month'],
    ['a struck-out price', '### Pro\n~~$30~~\n$24\n/ month\nfor the first 3 months', 'Pro', 'Pro $24 / month for the first 3 months'],
  ])('%s', (_name, content, plan, expected) => {
    const { sentences } = select(content, ask(plan));
    expect(sentences).toContain(expected);
    expect(sentences.join('\n')).not.toContain('~~');
  });
  test('held out: a second plan without a heading does not inherit the first plan name', () => {
    const { sentences } = select('### Pro\n$25\n/ month\nEnterprise\n$599\n/ month', ask('Enterprise'));
    expect(sentences.some((text) => text.includes('$599'))).toBe(true);
    expect(sentences.some((text) => text.includes('Pro') && text.includes('$599'))).toBe(false);
  });
  test('held out: a price that comes before any plan name is not given one', () => {
    const { sentences } = select('$15\n/ month\nGold\nBest for teams', ask('Gold'));
    expect(sentences.some((text) => text.includes('Gold') && text.includes('$15'))).toBe(false);
  });
});

describe('subjects and feature labels', () => {
  const card = '### Solo - from $12/month - 5 GB disk size (then $0.10 per GB) - Email support - Daily backups stored for 7 days - Add Log Drains (additional $6 per drain) - Note: First project included. Additional projects from $4/mo.';
  test.each([
    ['headline price from a feature list', 'The Acme Solo plan costs from $12 a month', card],
    ['held out: features after an including clause', 'The Acme Solo plan costs $12 per month', 'The Solo plan costs $12 per month and includes Email Support and Daily Backups.'],
    ['held out: bullet characters', 'The Acme Solo plan costs $12 per month', 'Solo • $12 per month • Priority support • Slack community'],
    ['held out: billing condition kept', 'The Acme Solo plan costs $12 per month billed annually', 'Solo $12 per month, billed annually'],
  ])('releases %s', (_name, claim, passage) => { expect(sourced(claim, passage)).toBe(true); });
  test.each([
    ['starting price stated as exact', 'The Acme Solo plan costs $12 a month', card],
    ['another plan', 'The Acme Crew plan costs from $12 a month', card],
    ['a feature given the plan price', 'Acme Email support costs from $12 a month', card],
    ['held out: a feature given the plan price, without a title subject', 'Email support is from $12 a month', card],
    ['an add-on price given to the plan', 'The Acme Solo plan costs from $4 a month', card],
    ['a usage price given to the plan', 'The Acme Solo plan costs $0.10 a month', card],
    ['another product in the label', 'Acme costs from $12 a month', '### Zoho - from $12/month - Email support - Daily backups'],
    ['held out: another product just before the price', 'Acme plans cost $25', 'Plans - Beta - $25 - Gamma - $30'],
    ['held out: another product in prose', 'Acme costs $14 per month', 'Zoho costs $14 per month and includes Email Support.'],
    ['held out: negated price', 'The Acme Solo plan costs $12 per month', 'Solo - not $12 per month - Email support - Daily backups'],
    ['held out: future price', 'The Acme Solo plan costs $12 per month', 'Solo - $12 per month effective March 1, 2027 - Email support - Daily backups'],
    ['held out: wrong unit', 'The Acme Solo plan has 5 TB disk', card],
    ['annual billing dropped', 'The Acme Solo plan costs $12 per month', 'Solo $12 per month, billed annually'],
    ['held out: annual billing dropped after a dash', 'The Acme Solo plan costs $12 per month', 'Solo – $12 per month – annual commitment'],
    ['held out: audience dropped', 'The Acme Solo plan costs $6 per month', 'Student Solo plan costs $6 per month.'],
    ['introductory period dropped', 'The Acme Solo plan costs $5 per month', 'Solo - $5 per month for the first 3 months - Email support - Daily backups'],
    ['old price in a list', 'The Acme Solo plan costs $25 per month', 'Solo - was $25 per month - now $30 per month - Email support'],
    ['old price in prose', 'The Acme Solo plan costs $25 per month', 'The Solo plan was $25 per month and is now $30 per month.'],
    ['held out: legacy heading dropped', 'The Acme Solo plan costs $9 per month', 'Legacy plans Solo $9 / month'],
  ])('withholds %s', (_name, claim, passage) => { expect(sourced(claim, passage)).toBe(false); });
  test('an annual price elsewhere in the sentence does not block the monthly one', () => {
    expect(sourced('Acme Solo costs $12 per month', 'Acme Solo costs $12 per month, or $120 billed annually.')).toBe(true);
  });
});
