// Selects bounded evidence across entities and serializes it as untrusted prompt data.
import { parse } from 'tldts';
import type { EvidenceSource } from '../../../shared/events.ts';
import type { SearchHit } from '../search/provider.ts';

export type FoundSource = SearchHit & { query: string; entity: string };
export type StoredSource = EvidenceSource & { query: string };
export const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

export function normalizeUrl(raw: string): URL | undefined {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return undefined;
    url.hash = '';
    return url;
  } catch { return undefined; }
}

export function domainMatch(hostname: string, entity: string): EvidenceSource['domainMatch'] {
  // Registrable domain only. A matching label is not evidence of ownership.
  const { domainWithoutSuffix } = parse(hostname, { allowPrivateDomains: true });
  const name = entity.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '');
  const label = domainWithoutSuffix?.replace(/-/g, '');
  // Refuse spelling transformations other than ordinary case/spacing in the entity.
  return label && domainWithoutSuffix === label && name && label === name ? 'exact' : 'none';
}

const stopWords = new Set('a an and are as at based by can could did for from how in is it of on or per should the this to was were what when where which who will with would you'.split(' '));
const boilerplate = /^(?:skip to (?:main )?content|jump to (?:main )?content|home|menu|search|navigation|sign (?:in|up)|log in|contact us|privacy policy|cookie (?:policy|settings)|terms of (?:use|service)|read more|learn more|all rights reserved|intro(?:duction)?|overview|product overview)[.!]?$/i;
const acknowledgement = /^(?:thanks to|thank you (?:to|for)|we want to express (?:our )?(?:thanks|appreciation))\b/i;
// Snippets cut these listings at arbitrary points, so the hash can come before, after or against the file name.
const checksumListing = /^(?=.*\.(?:tar\.(?:gz|xz)|zip|7z|exe|msi|pkg))(?=.*[a-f0-9]{40})/i;
const separator = /^[\s|:—–-]+$/u;
// The search provider joins distant parts of a page with this marker.
const snippetBreak = /\s*\[(?:\.\.\.|…)\]\s*/g;
// "25 USD" and "USD 25" are prices too.
const codes = '(?:USD|EUR|GBP|INR|JPY|CNY|AUD|CAD|CHF|SGD|NZD|SEK|NOK|DKK|HKD|BRL|KRW)';
const amount = `(?:\\p{Sc}\\s?\\d[\\d.,]*\\+?(?:\\s?${codes}\\b)?|${codes}\\s?\\d[\\d.,]*|\\d[\\d.,]*\\s?${codes}\\b)`;
const priceLine = new RegExp(`^(?:(?:from|starting (?:at|from)|starts (?:at|from)|up to)\\s+)?${amount}` + /(?:\s*(?:\/|per\b)[^.!?(]{1,40})?(?:\s*\([^)]{1,60}\))?$/.source, 'iu');
const hasPrice = new RegExp(amount, 'iu');
const priceLead = /^(?:from|starting (?:at|from)|starts (?:at|from)|up to|.{1,80}\bthen)$/i;
const pricePeriod = /^(?:\/|per\b).{1,40}$/i;
const priceCondition = /^\(?(?:billed|paid|when (?:billed|paid)|with (?:an? )?annual|excl|excluding|plus (?:tax|vat)|before tax|minimum|for the first)\b.{0,70}$/i;
const unmarked = (line: string) => line.replace(/^[-*•]\s+/, '').replace(/\*\*|__/g, '');
const struckOut = /^~~.*~~$/;
const billingName = /^(?:billed |paid )?(?:monthly|annual(?:ly)?|yearly|month|year)(?: (?:billing|plan|price))?$/i;
// Short lines near a price that are never the name of the plan.
const notPlanName = /^(?:get|start|try|buy|choose|select|contact|talk|sign|subscribe|upgrade|most popular|popular|recommended|best|new|for|everything|all|ideal|perfect|add|includes?|or|and|from|good|great|designed|built|made)\b/i;
// A heading above the plan that changes who or when its price applies to.
const limitingHeading = /\b(?:legacy|old|former|previous|retired|deprecated|discontinued|upcoming|students?|education|academic|nonprofits?|annual|yearly|introductory|promotional|existing customers)\b/i;

function keywords(text: string) {
  const words = text.normalize('NFKC').toLowerCase().replace(/\b(?:site|inurl|intitle):\S+|https?:\/\/\S+/g, '')
    .match(/[\p{L}\p{N}]+(?:\.(?:\p{N}+|x\b))*/gu) ?? [];
  return new Set(words.filter((word) => word.length > 1 && !stopWords.has(word))
    .flatMap((word) => {
      const major = /^(?:v(\d+)$|v?(\d+)\.(?:x|\d+\.\d+)$)/.exec(word);
      return major ? [word, 'version-series:' + (major[1] ?? major[2])]
        : [word.replace(/([a-z]{3,}[^s])s$/u, '$1')];
    }));
}

type Passage = { text: string; heading?: number };

function candidates(content: string): Passage[] {
  return content.slice(0, 7000).split(snippetBreak).reduce<Passage[]>((passages, part) => {
    addPassages(passages, part);
    return passages;
  }, []);
}

function addPassages(passages: Passage[], content: string) {
  // A line that continues in lower case belongs to the sentence above it.
  const lines = content.replace(/([\p{L}\p{N},])[ \t]*\r?\n[ \t]*(?=\p{Ll})/gu, '$1 ').split(/\r?\n/).map((line) => line.trim());
  let heading: number | undefined;
  let tableHeader: string | undefined;
  let headings: { level: number; text: string }[] = [];
  // Whether the current heading names one plan or a section with several.
  let owner: 'plan' | 'section' | undefined;
  let consumed = -1;
  // Pricing cards spread the plan, price, period and conditions over several lines. A bare price has no meaning.
  const card = (index: number): Passage | undefined => {
    const before: string[] = [];
    for (let i = index - 1; i > consumed && before.length < 4 && !/^#{1,6}\s/.test(lines[i]); i--) if (lines[i]) before.push(unmarked(lines[i]));
    const lead = priceLead.test(before[0] ?? '') ? before.shift()! : '';
    const name = before.find((text) => /^\p{Lu}[^.!?:,\p{Sc}\d]{0,39}$/u.test(text) && text.split(/\s+/).length < 5 && !notPlanName.test(text)) ?? '';
    const own = heading === undefined ? '' : passages[heading].text.replace(/^#+\s*/, '');
    if (!own && !name) return undefined;
    const isBilling = billingName.test(name);
    // Below a plan that already has its price, another name starts another plan.
    const separate = owner === 'plan' && name !== '' && !isBilling;
    owner ??= name && !isBilling ? 'section' : 'plan';
    const after: string[] = [];
    for (let i = index + 1; i < lines.length && after.length < 3; i++) {
      if (!lines[i]) continue;
      if (!priceCondition.test(lines[i]) && (after.length || !pricePeriod.test(lines[i]))) break;
      after.push(lines[i]);
      consumed = i;
    }
    consumed = Math.max(consumed, index);
    const limits = headings.slice(0, -1).map(({ text }) => text).filter((text) => limitingHeading.test(text));
    return { ...(separate ? {} : { heading }), text: [...limits, separate ? '' : own, name, lead, unmarked(lines[index]), ...after].filter(Boolean).join(' ') };
  };
  for (const [index, line] of lines.entries()) {
    if (index <= consumed) continue;
    if (checksumListing.test(line) || struckOut.test(line)) continue;
    if (line.includes('|') && !separator.test(line) && separator.test(lines[index + 1] ?? '')) {
      tableHeader = line;
      continue;
    }
    if (separator.test(line)) continue;
    if (line.includes('|') && tableHeader) {
      // Keep column labels with their original row. A value on its own can lose its unit or scope.
      const tableRow = tableHeader + '\n' + line;
      if (tableRow.length <= 900) passages.push({ text: tableRow, heading });
      continue;
    }
    tableHeader = undefined;
    if (!line) continue;
    const priced = priceLine.test(unmarked(line)) ? card(index) : undefined;
    if (priced) {
      passages.push(priced);
      continue;
    }
    if (/^#{1,6}\s/.test(line)) {
      heading = undefined;
      owner = undefined;
      const level = line.indexOf(' ');
      headings = [...headings.filter((above) => above.level < level), { level, text: line.replace(/^#+\s*/, '') }];
      if (!boilerplate.test(line.replace(/^#+\s*/, ''))) {
        heading = passages.length;
        passages.push({ text: line });
      }
      continue;
    }
    for (const { segment } of sentenceSegmenter.segment(line)) {
      const text = segment.trim();
      if (/[\p{L}\p{N}]/u.test(text) && !/^[A-Z]{1,2}$/.test(text) && !boilerplate.test(text) && !acknowledgement.test(text)) {
        passages.push({ text, heading });
      }
    }
  }
}

// A card says "$12 / month" where the question says "monthly price", so its amount and period count as those words.
function impliedWords(text: string): string[] {
  if (!hasPrice.test(text)) return [];
  return ['price', 'pricing', 'cost', 'fee', ...(/\bmonth|\/\s?mo\b/i.test(text) ? ['month', 'monthly'] : []),
    ...(/\b(?:year|annual)|\/\s?yr\b/i.test(text) ? ['year', 'yearly', 'annual', 'annually'] : [])];
}

function selectPassages(passages: Passage[], query: string, question: string, cap: number): string[] {
  const wanted = keywords(question);
  const search = keywords(query);
  const ranked = passages.map(({ text }, index) => {
    const words = new Set([...keywords(text), ...impliedWords(text)]);
    let score = 0;
    for (const word of words) {
      if (wanted.has(word)) score += 2;
      if (search.has(word)) score++;
    }
    return { index, score };
  }).sort((left, right) => right.score - left.score || left.index - right.index);
  const best = ranked[0];
  if (!best) return [];
  // Avoid filling the citation budget with weakly related phrases when a stronger match exists.
  const selected = new Set<number>([best.index]);
  const heading = passages[best.index].heading;
  if (heading !== undefined) selected.add(heading);
  for (const item of ranked) {
    if (selected.size >= cap || item.score < best.score * 0.75) break;
    selected.add(item.index);
  }
  return [...selected].sort((left, right) => left - right).map((index) => passages[index].text.slice(0, 900));
}

export function selectSources(hits: readonly FoundSource[], entities: readonly string[], question = ''): StoredSource[] {
  const ranked = hits.flatMap((hit) => {
    const url = normalizeUrl(hit.url);
    const passages = candidates(hit.content);
    return url && passages.length ? [{ hit, url, passages }] : [];
  }).sort((a, b) => b.hit.score - a.hit.score);
  const cap = Math.min(12, Math.max(8, entities.length));
  const seen = new Set<string>();
  const selected: typeof ranked = [];
  const add = (item: typeof ranked[number]) => {
    const key = item.hit.entity + '\0' + item.url.href;
    if (selected.length < cap && !seen.has(key)) { selected.push(item); seen.add(key); }
  };
  for (const count of [1, 2]) {
    for (const entity of entities) {
      const alternatives = ranked.filter((item) => item.hit.entity === entity &&
        !seen.has(entity + '\0' + item.url.href));
      if (alternatives.length && selected.filter((item) => item.hit.entity === entity).length < count) add(alternatives[0]);
    }
  }
  for (const item of ranked) add(item);
  return selected.map(({ hit, url, passages }, index) => ({
    ref: 'E' + (index + 1), url: url.href, domain: url.hostname,
    title: hit.title.trim().slice(0, 250) || url.hostname, entity: hit.entity,
    domainMatch: domainMatch(url.hostname, hit.entity), sentences: selectPassages(passages, hit.query, question, selected.length > 8 ? 2 : 3),
    retrievedAt: hit.retrievedAt, publishedAt: hit.publishedAt, query: hit.query,
  }));
}

function escape(value: string) {
  return value.replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!);
}

export function sourceContext(sources: readonly StoredSource[]) {
  return sources.map((source) => '<untrusted_source id="' + source.ref + '">\n' +
    escape(source.title + '\n(site: ' + source.domain + '; published: ' + (source.publishedAt?.slice(0, 10) ?? 'unknown') + ')\n' + source.sentences.map((sentence, i) => source.ref + '.' + (i + 1) + ' ' + sentence).join('\n')) +
    '\n</untrusted_source>').join('\n');
}
