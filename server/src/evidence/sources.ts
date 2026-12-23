// Selects bounded evidence across entities and serializes it as untrusted prompt data.
import { parse } from 'tldts';
import type { EvidenceSource } from '../../../shared/events.ts';
import { copies } from '../../../shared/copies.ts';
import { webUrl } from '../../../shared/url.ts';
import type { SearchHit } from '../search/provider.ts';
import { foreignNames } from '../validate/observe.ts';
import { planHeading, planMentions } from '../validate/plans.ts';
import { currencyCode, parseValues, stateHint, versionHint } from '../validate/values.ts';
import { isInstruction } from './applicability.ts';

export type FoundSource = SearchHit & { query: string; entity: string };
export type StoredSource = EvidenceSource & { query: string };
export const sentenceSegmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

export function normalizeUrl(raw: string): URL | undefined {
  const url = webUrl(raw);
  if (url) url.hash = '';
  return url;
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
const codes = `(?:${currencyCode})`;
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

// A list entry that starts with its value, such as "8 GB of storage" or "Storage: 8 GB". A full sentence has its own subject.
const fragment = /^(?:up to\s+|\p{L}[\p{L} ]{0,30}:\s*)?\d/iu;
const planName = (line: string) => /^\p{Lu}[^.!?:,\p{Sc}\d]{0,39}$/u.test(line) && line.split(/\s+/).length < 5 && !notPlanName.test(line);

type Passage = { text: string; heading?: number;
  // The line without its plan heading. Ranking uses it, so a repeated heading word cannot push out another passage.
  line?: string };
type Ranked = { index: number; score: number };
const byScore = (left: Ranked, right: Ranked) => right.score - left.score || left.index - right.index;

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
  // The plan that the current heading names, with any limit above it, until another plan starts below the heading.
  let plan = '';
  let consumed = -1;
  // Pricing cards spread the plan, price, period and conditions over several lines. A bare price has no meaning.
  const card = (index: number): Passage | undefined => {
    const before: string[] = [];
    for (let i = index - 1; i > consumed && before.length < 4 && !/^#{1,6}\s/.test(lines[i]); i--) if (lines[i]) before.push(unmarked(lines[i]));
    const lead = priceLead.test(before[0] ?? '') ? before.shift()! : '';
    const name = before.find(planName) ?? '';
    const own = heading === undefined ? '' : passages[heading].text.replace(/^#+\s*/, '');
    if (!own && !name) return undefined;
    const isBilling = billingName.test(name);
    // Below a plan that already has its price, another name starts another plan.
    const separate = owner === 'plan' && name !== '' && !isBilling;
    if (separate) plan = '';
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
      plan = planHeading.test(unmarked(headings.at(-1)!.text)) ? [...headings.slice(0, -1).map(({ text }) => text).filter((text) => limitingHeading.test(text)), unmarked(headings.at(-1)!.text)].join(' ') : '';
      if (!boilerplate.test(line.replace(/^#+\s*/, ''))) {
        heading = passages.length;
        passages.push({ text: line });
      }
      continue;
    }
    if (plan && planName(line)) plan = '';
    for (const { segment } of sentenceSegmenter.segment(line)) {
      const text = segment.trim();
      if (/[\p{L}\p{N}]/u.test(text) && !/^[A-Z]{1,2}$/.test(text) && !boilerplate.test(text) && !acknowledgement.test(text)) {
        // "8 GB of storage" below "### Pro" says nothing on its own about whose storage it is.
        const bare = plan && fragment.test(unmarked(text)) && !text.includes('|') && !planMentions(text).length && parseValues(text).some(({ kind }) => kind === 'quantity' || kind === 'percent');
        passages.push(bare ? { text: plan + ': ' + unmarked(text), line: text, heading } : { text, heading });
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

type ValueKind = 'money' | 'version' | 'date' | 'quantity';
/** The kinds of value that would answer the question. A recheck passes the earlier statements, whose own values count. */
export function wantedKinds(question: string, query: string): Set<ValueKind> {
  const text = question + ' ' + query;
  const kinds = new Set<ValueKind>();
  if (/\b(?:pric\w*|costs?|fees?|how much|subscription)\b/i.test(text) || hasPrice.test(question)) kinds.add('money');
  if (versionHint.test(text)) kinds.add('version');
  if (/\b(?:when|what (?:date|day|year)|dates?|deadline|founded)\b/i.test(text)) kinds.add('date');
  if (/\b(?:how (?:many|much|big|large|long|fast)|limits?|max\w*|min\w*|size|storage|memory|ram|disk|capacity|bandwidth|quota|weight|battery|default)\b/i.test(text) ||
    parseValues(question).some(({ kind }) => kind === 'quantity' || kind === 'percent')) kinds.add('quantity');
  return kinds;
}
function statesKind(text: string, kinds: ReadonlySet<ValueKind>) {
  if (!kinds.size) return false;
  // A year in a heading or a version-like number does not answer a question about something else.
  return parseValues(text, versionHint.exec(text)?.[0] ?? stateHint.exec(text)?.[0]).some(({ kind }) => kinds.has(kind === 'percent' || kind === 'number' ? 'quantity' : kind as ValueKind));
}
const refersBack = /^(?:It|This|That|The (?:plan|tier|product|service|price|limit))\b/;

function selectPassages(passages: Passage[], query: string, question: string, cap: number, entity: string, title: string): string[] {
  const wanted = keywords(question);
  const search = keywords(query);
  const ranked = passages.map(({ text, line = text }, index) => {
    const words = new Set([...keywords(line), ...impliedWords(line)]);
    let score = 0;
    for (const word of words) {
      if (wanted.has(word)) score += 2;
      if (search.has(word)) score++;
    }
    return { index, score };
  }).sort(byScore);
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
  // A heading or introduction repeats the most words of a question without answering it. Passages that state the
  // requested kind of value take the free places, and one of them may replace the weakest passage without a value.
  const kinds = wantedKinds(question, query);
  const heads = (index: number) => /^#{1,6}\s/.test(passages[index].text);
  const valued = (index: number) => !heads(index) && statesKind(passages[index].text, kinds) && !isInstruction(passages[index].text);
  const known = [entity, title, question, query].join(' ');
  // Sharing only the product name is not enough: its shipping weight says nothing about its memory.
  const name = keywords([entity, ...(question.slice(1).match(/(?<![\p{L}\p{N}])\p{Lu}\p{Ll}[\p{L}\p{N}]*/gu) ?? [])].join(' '));
  const asked = [...wanted].filter((word) => !name.has(word));
  const answers = (text: string) => {
    const words = new Set([...keywords(text), ...impliedWords(text), ...(kinds.has('version') && statesKind(text, new Set(['version'])) ? ['version', 'release'] : [])]);
    return asked.some((word) => words.has(word));
  };
  const useful = ranked.filter(({ index, score }) => score > 0 && valued(index) && answers(passages[index].text) && !foreignNames(passages[index].text, known).length);
  // When the question names a plan, a passage about it is closer than a price for another plan.
  const floor = (useful[0]?.score ?? 0) * 0.75;
  for (const { index, score } of useful) {
    if (selected.has(index)) continue;
    if (score < floor) break;
    if (selected.size >= cap) {
      if ([...selected].some((chosen) => useful.some((item) => item.index === chosen))) break;
      const weakest = ranked.findLast((item) => selected.has(item.index));
      if (!weakest) break;
      selected.delete(weakest.index);
    }
    selected.add(index);
  }
  return [...selected].sort((left, right) => left - right).map((index) => {
    const { text, heading: above } = passages[index];
    // "It costs $25" keeps the sentence that says what "it" is.
    const before = passages[index - 1];
    const joined = valued(index) && refersBack.test(text) && before && before.heading === above && !heads(index - 1) &&
      !before.text.includes('|') && !statesKind(before.text, kinds) && !isInstruction(before.text) && before.text.length + text.length < 600;
    return (joined ? before.text + ' ' + text : text).slice(0, 900);
  });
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
    domainMatch: domainMatch(url.hostname, hit.entity), sentences: selectPassages(passages, hit.query, question, selected.length > 8 ? 2 : 3, hit.entity, hit.title),
    retrievedAt: hit.retrievedAt, publishedAt: hit.publishedAt, query: hit.query,
  }));
}

function escape(value: string) {
  return value.replace(/[&<>]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[char]!);
}

export function sourceContext(sources: readonly StoredSource[]) {
  const repeated = copies(sources);
  return sources.map((source) => '<untrusted_source id="' + source.ref + '"' + (repeated.has(source.ref) ? ' same_text_as="' + repeated.get(source.ref) + '"' : '') + '>\n' +
    escape(source.title + '\n(site: ' + source.domain + '; published: ' + (source.publishedAt?.slice(0, 10) ?? 'unknown') + ')\n' + source.sentences.map((sentence, i) => source.ref + '.' + (i + 1) + ' ' + sentence).join('\n')) +
    '\n</untrusted_source>').join('\n');
}
