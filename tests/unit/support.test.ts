// Representative offline claims for the release gate, using invented products and pages.
import { describe, expect, test } from 'vitest';
import { releaseAnswer } from '../../server/src/evidence/release.ts';
import { selectSources, sourceContext, type FoundSource, type StoredSource } from '../../server/src/evidence/sources.ts';

const found = (content: string, extra: Partial<FoundSource> = {}): FoundSource => ({
  entity: 'Acme', query: 'Acme pricing', url: 'https://acme.com/pricing', title: 'Acme pricing', content,
  score: 1, publishedAt: null, retrievedAt: '2026-12-22T06:00:00.000Z', ...extra,
});
const stored = (sentence: string, title = 'Page', ref = 'E1'): StoredSource => ({
  ref, url: 'https://' + ref.toLowerCase() + '.example.com/', domain: ref.toLowerCase() + '.example.com', title, entity: 'Acme',
  domainMatch: 'none', sentences: [sentence], retrievedAt: '2026-12-22T06:00:00.000Z', publishedAt: null, query: 'Acme',
});
const sourced = (claim: string, passage: string, title?: string) =>
  releaseAnswer(claim + ' [E1.1].', [stored(passage, title)]).sentences.some(({ support }) => support === 'sourced');
const plans = '| Plan | Monthly price | Annual price |\n| Team | $18 | $15 |';

describe('claims the cited passage does not support', () => {
  test.each([
    ['software version, negated', 'Orion 5 is the latest release', 'Orion 5 is not the latest release.'],
    ['software version, neighbouring series', 'The latest Orion 12.x version is 14.1.0', 'The latest Orion version is 14.1.0.'],
    ['software version, listing without a recency statement', 'The latest Orion release is 4.8.1', 'orion-v4.8.1-linux-x64.tar.gz 11-Nov-2026 16:39 58 MB'],
    ['specification, wrong unit', 'The Luma Mini has 16 TB RAM', 'The Luma Mini has 16 GB RAM.'],
    ['specification, upper bound dropped', 'The Luma Mini battery lasts 20 hours', 'The Luma Mini battery lasts up to 20 hours.'],
    ['magnitude dropped', 'Acme raised $10 in 2024', 'Acme raised $10M in 2024.'],
    ['pricing, wrong table column', 'Team monthly price is $15', plans],
    ['pricing, table column scope dropped', 'Team price is $15', plans],
    ['pricing, neighbouring plan', 'Starter costs $18 per month', 'Starter costs $9 per month and Team costs $18 per month.'],
    ['pricing, starting price stated as exact', 'Acme plans cost $9', 'Acme plans cost from $9.'],
    ['policy change, future price stated as present', 'Acme Team costs $24 per user', 'Starting January 15, 2027, Acme Team costs $24 per user.'],
    ['policy change, past price stated as present', 'Acme Team cost $12', 'Acme Team previously cost $12.'],
    ['policy change, possibility stated as fact', 'Acme Team price rises to $24', 'Acme Team price may rise to $24.'],
    ['policy change, rejected value', 'The Acme Team price is $24', 'The Acme Team price is $18, not $24.'],
    ['policy change, former role stated as present', 'The CEO of Acme is Jo Park', 'Jo Park, former CEO of Acme, joined Beta.'],
    ['release date, wrong table column', 'Orion 24 was last updated on May 6, 2025', '| Orion | First released | Last updated |\n| 24 | May 06, 2025 | Nov 10, 2025 |'],
    ['pricing, two values swapped', 'Acme Team costs $30 per month and Acme Pro costs $18 per month', 'Acme Team costs $18 per month and Acme Pro costs $30 per month.'],
    ['amount paired with another year', 'Acme raised $10M in 2018', 'Acme raised $5M in 2018 and $10M in 2020.'],
    ['direction reversed by the passive voice', 'Acme acquired Beta in 2025', 'Acme was acquired by Beta in 2025.'],
    ['title subject applied to another product', 'Acme costs $14 per month', 'Zoho costs $14 per month.', 'Acme pricing guide'],
    ['recency taken from the page title', 'The latest Orion release is 4.8.1', 'Orion release 4.8.1 is available.', 'Latest Orion downloads'],
    ['subject taken from a comparison title', 'Acme Team costs $18 per month', 'The Team plan costs $18 per month.', 'Acme vs Beta pricing'],
  ])('%s', (_name, claim, passage, title?: string) => {
    expect(sourced(claim, passage, title)).toBe(false);
  });

  test('an attribution must name the cited site', () => {
    const page = { ...stored('The default column limit is 2000.'), domain: 'www.acme.com' };
    expect(releaseAnswer('According to acme.com, the default column limit is 2000 [E1.1].', [page]).withheld).toBe(0);
    expect(releaseAnswer('According to sqlite.org, the default column limit is 2000 [E1.1].', [page]).withheld).toBe(1);
  });

  test('a citation that does not cover a plain statement is removed', () => {
    const result = releaseAnswer('Acme was founded by Susie [E1.1].', [stored('Acme costs $12 per month.')]);
    expect(result.sentences).toEqual([{ text: 'Acme was founded by Susie.', refs: [], support: 'no_source' }]);
    expect(result.supported.size).toBe(0);
  });
});

describe('straightforward supported paraphrases', () => {
  test.each([
    ['software version in the requested series', 'The latest Orion 12.x version is 12.9.4', 'The latest Orion version is 12.9.4.'],
    ['software version, inflection', 'Orion released version 4.8.1 in May', 'Orion version 4.8.1 was released in May 2026.'],
    ['release date format', 'Orion 4.8.1 was released November 11, 2026', 'Orion 4.8.1 was released 11-Nov-2026.'],
    ['pricing, cost for price', 'Acme Team costs $18 per month', 'The Acme Team price is $18 per month.'],
    ['pricing, period adverb', 'Acme Team costs $18 monthly', 'Acme Team costs $18.00 per month.'],
    ['pricing, table column', 'Team annual price is $15', plans],
    ['pricing, subject from the page title', 'The Acme Team plan costs $18 per month', 'The Team plan costs $18 per month.', 'Acme pricing'],
    ['pricing, unrelated negative clause', 'Acme Team costs $18 per month', 'Acme Team costs $18 per month, no credit card required.'],
    ['pricing, neighbouring plan present', 'Team costs $18 per month', 'Starter costs $9 per month and Team costs $18 per month.'],
    ['specification, unit spacing', 'The Luma Mini has 16 GB RAM', 'The Luma Mini has 16GB RAM.'],
    ['specification, unit in the table header', 'The Luma Mini has 16 GB RAM', '| Model | RAM (GB) |\n| Luma Mini | 16 |'],
    ['specification, bound kept', 'The Luma Mini battery lasts up to 20 hours', 'The Luma Mini battery lasts up to 20 hours.'],
    ['policy change, scope kept', 'Starting January 15, 2027, Acme Team costs $24 per user', 'Starting January 15, 2027, Acme Team costs $24 per user.'],
    ['release date, table column', 'Orion 24 was first released on May 6, 2025', '| Orion | First released | Last updated |\n| 24 | May 06, 2025 | Nov 10, 2025 |'],
    ['pricing, other cells in the row', 'Acme Micro costs $10', '| Compute | Price | CPU |\n| Micro | $10 | Shared |', 'Acme pricing'],
    ['release date, table columns in different years', 'Orion 24 was first released on May 6, 2025', '| Orion | First released | Last updated |\n| 24 | May 06, 2025 | Nov 10, 2026 |'],
    ['amount with its own year', 'Acme raised $10M in 2020', 'Acme raised $5M in 2018 and $10M in 2020.'],
    ['pricing, two values', 'Acme Team costs $18 per month and Acme Pro costs $30 per month', 'Acme Team costs $18 per month and Acme Pro costs $30 per month.'],
    ['pricing, starting price wording', 'The Acme Pro plan starts at $25 per month', 'Pro From $25 / month', 'Acme pricing'],
    ['modal verb is distinct from the month', 'Orion 4.8.1 was released May 6', 'Orion 4.8.1 was released on May 6.'],
  ])('%s', (_name, claim, passage, title?: string) => {
    expect(sourced(claim, passage, title)).toBe(true);
  });
});

describe('conflicting sources', () => {
  const official = stored('Acme Team costs $18 per month.');
  const reseller = stored('Acme Team costs $20 per month.', 'Page', 'E2');
  test('adds the disagreeing value with its own citation', () => {
    expect(releaseAnswer('Acme Team costs $18 per month [E1.1].', [official, reseller]).sentences).toEqual([
      { text: 'Acme Team costs $18 per month.', refs: ['E1.1'], support: 'sourced' },
      { text: 'Another retrieved source gives a different value: $20.', refs: ['E2.1'], support: 'sourced' },
    ]);
  });
  test('stays silent when the answer already cites both, or the sources agree', () => {
    expect(releaseAnswer('Acme Team costs $18 per month [E1.1]. Acme Team costs $20 per month [E2.1].', [official, reseller]).sentences).toHaveLength(2);
    expect(releaseAnswer('Acme Team costs $18 per month [E1.1].', [official, { ...official, ref: 'E2' }]).sentences).toHaveLength(1);
  });
  test('two dated releases are not a conflict, two latest releases are', () => {
    const dated = (version: string, ref: string) => stored('Orion ' + version + ' was released in May.', 'Page', ref);
    expect(releaseAnswer('Orion 4.8.1 was released in May [E1.1].', [dated('4.8.1', 'E1'), dated('4.8.2', 'E2')]).sentences).toHaveLength(1);
    const latest = (version: string, ref: string) => stored('The latest Orion release is ' + version + '.', 'Page', ref);
    expect(releaseAnswer('The latest Orion release is 4.8.1 [E1.1].', [latest('4.8.1', 'E1'), latest('4.9.0', 'E2')]).sentences.at(-1)?.text).toContain('4.9.0');
  });
});

describe('passage extraction', () => {
  test('a snippet break ends the passage and the heading that governed it', () => {
    const [source] = selectSources([found('## Older Acme Team pricing [...] # Acme Team pricing\n\nAcme Team pricing is $18 per month. [...] Acme Team pricing excludes tax.')], ['Acme'], 'Acme Team pricing');
    expect(source.sentences).toEqual(['## Older Acme Team pricing', '# Acme Team pricing', 'Acme Team pricing is $18 per month.']);
  });
  test('checksum fragments are dropped wherever the snippet was cut', () => {
    const hash = 'a1'.repeat(32);
    const file = 'orion-v4.8.1-linux-x64.tar.gz';
    expect(selectSources([found([hash + file, file + ' ' + hash, 'x64.msi ' + hash + file].join(' [...] '))], ['Acme'])).toEqual([]);
  });
  test('a sentence wrapped across lines stays whole', () => {
    const [source] = selectSources([found('The default Acme pricing\nof the Team plan is $18.')], ['Acme']);
    expect(source.sentences).toEqual(['The default Acme pricing of the Team plan is $18.']);
  });
  test('a pricing card keeps its plan, starting price and period together', () => {
    const [source] = selectSources([found('### Free\n\n$0\n\n/ month\n\n### Pro\n\nMost Popular\n\nFrom\n\n$25\n\n/ month\n\nGet started')],
      ['Acme'], 'What does the Acme Pro plan cost per month?');
    expect(source.sentences).toContain('Pro From $25 / month');
    const ref = '[E1.' + (source.sentences.indexOf('Pro From $25 / month') + 1) + '].';
    expect(releaseAnswer('The Acme Pro plan costs from $25 per month ' + ref, [source]).withheld).toBe(0);
    expect(releaseAnswer('The Acme Pro plan costs $25 per month ' + ref, [source]).withheld).toBe(1);
    expect(releaseAnswer('The Acme Free plan costs from $25 per month ' + ref, [source]).withheld).toBe(1);
  });
  test('the model sees the publishing domain and date, and neither can be cited', () => {
    const sources = selectSources([found('Acme Team costs $18.', { publishedAt: '2025-05-06T00:00:00.000Z' }),
      found('Acme Team costs $20.', { url: 'https://reseller.example/acme' })], ['Acme']);
    const prompt = sourceContext(sources);
    expect(prompt).toContain('site: acme.com; published: 2025-05-06');
    expect(prompt).toContain('site: reseller.example; published: unknown');
    expect(releaseAnswer('Acme was published in 2025 [E1.1].', sources).withheld).toBe(1);
  });
  test('a matching site name does not outrank a more relevant source', () => {
    const sources = selectSources([found('Acme Team costs $18.', { url: 'https://acme.com/', score: 0.2 }),
      found('Acme Team costs $18.', { url: 'https://docs.example.org/', score: 0.9 })], ['Acme']);
    expect(sources.map(({ domainMatch }) => domainMatch)).toEqual(['none', 'exact']);
  });
});
