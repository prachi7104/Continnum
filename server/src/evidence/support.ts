// Checks whether one passage states a claim's words, values and limits. This is structural, not semantic entailment.
import { clauseAt, creditAfter, otherCharge, prose } from '../validate/observe.ts';
import { planMentions, planOwners, samePlan, severalPlans } from '../validate/plans.ts';
import { relationAgreement, statements } from '../validate/relations.ts';
import { currencyCode, currencyOf, sameTitles } from '../validate/values.ts';
import { isEvent, isInstruction, outsidePeriod } from './applicability.ts';

// The fetch time is the moment that "current" refers to.
export type Passage = { text: string; title: string; domain?: string; retrievedAt?: string | null };
type Quantity = { raw: string; sign: string; currency: string; number: string; series: boolean; unit: string; bound: string; day: boolean; index: number };

const ignored = new Set(['the', 'and', 'was', 'are', 'that', 'this', 'with', 'from', 'has', 'had', 'for', 'per', 'its', 'also', 'have', 'been', 'were']);
const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthPattern = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
const monthName = new RegExp('^' + monthPattern + '$');
const afterMonth = new RegExp('\\b' + monthPattern + '\\.?[ -]$', 'i');
const beforeMonth = new RegExp('^[ -]' + monthPattern + '\\b', 'i');
const synonyms = new Map([['cost', 'pric'], ['charg', 'pric'], ['annum', 'year'], ['monthly', 'month'], ['annual', 'year'], ['annually', 'year'], ['yearly', 'year']]);
const code = `(?:${currencyCode})`;
const mark = `(?:(?<![\\p{L}\\p{N}])(?:US|AU?|CA?|NZ|S|HK)\\$|\\p{Sc}|(?<![\\p{L}\\p{N}])${code}\\s?)`;
const quantity = new RegExp(`((?<![\\p{L}\\p{N}])[+-])?(${mark})?(\\d+(?:\\.\\d+)*)(\\.x\\b)?(%|[ -]?(?:bn|[kmgtp]b|kwh|wh|mah|[kmg]?hz|[kmc]m|kg|[kmbgwv])\\b)?(?:\\s?(${code}|€|£|₹)(?![\\p{L}\\p{N}]))?`, 'giu');
// The code in "EUR 20" is part of the amount, not a word that the page has to repeat.
const amountCode = new RegExp(`(?<![\\p{L}\\p{N}])${code}(?=\\s?\\d)|(?<=\\d\\s?)${code}(?![\\p{L}\\p{N}])`, 'giu');
const dollars = new Set(['$', 'USD']);
// Time words can sit in a neighbouring clause, so they are checked across the whole passage.
const timeScope = /\b(?:previously|former(?:ly)?|until|effective|beginning|upcoming|planned|expected|proposed|rumou?red|deprecated|discontinued|unless|except|starting(?! (?:at|from)\b))\b/i;
const clauseScopes = [/\b(?:not|no|never|without|cannot|neither|nor)\b|n't\b/i, /\b(?:[Ww]ill|[Ww]ould|[Cc]ould|[Mm]ight|may)\b/,
  // "Acme acquired Beta" and "Acme was acquired by Beta" share every checked word.
  /\b(?:is|are|was|were|been)\s+\p{L}+\s+by\b/iu];
const clauseBreak = /[;|\n()—–]|[,:]\s|\s(?:and|or|but|while|whereas)\s/;
// A page title can name the subject. It can never supply currency, stability or price-free status.
const statusWords = ['latest', 'newest', 'current', 'recent', 'stable', 'official', 'free', 'only', 'first', 'best'];
// Conditions that change what a price means. A claim has to repeat them.
const yearlyBilling = /\b(?:annual(?:ly)?|yearly)\b/i;
const audience = /\b(?:legacy|students?|education|academic|nonprofits?|introductory|promotional|existing customers|first (?:\w+ )?(?:weeks?|months?|years?))\b/i;
const earlierPrice = new RegExp(`\\b(?:was|were)\\s+${mark}\\s?\\d`, 'iu');
const comparisonTitle = /\b(?:vs|versus|compar\w*|alternatives?|best|top)\b/i;
const openers = ['all', 'each', 'every', 'our', 'plan', 'you', 'billed', 'includ', 'start'];

// "One" is left out, because "one of" and "no one" are not counts.
const numberWords = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty'.split(' ');
const spelled = new RegExp(`(?<![\\p{L}\\p{N}-])(?:${numberWords.slice(2).join('|')})(?=\\s\\p{Ll}{3})(?!\\s(?:hundred|thousand|million|billion|dozen|thirds?|quarters?|and|or|out|point)\\b)`, 'giu');
const normalize = (value: string) => sameTitles(value.normalize('NFKC')).replace(spelled, (word) => String(numberWords.indexOf(word.toLowerCase()))).replace(/’/g, "'")
  .replace(/(?<=\d),(?=\d{3}(?:\D|$))/g, '').replace(/\s*(?:percent\b|%)/gi, '%').replace(/(\p{Sc})\s+/gu, '$1');

function stem(word: string) {
  if (monthName.test(word)) return months.find((month) => word.startsWith(month))!;
  const base = word.replace(/(?<=.{3})(?:ing|ed|es|s|e)$/, '');
  return synonyms.get(base) ?? synonyms.get(word) ?? base;
}
const status = new Set(statusWords.map(stem));

export function terms(value: string): Set<string> {
  return new Set((normalize(value).replace(amountCode, ' ').toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((word) => !ignored.has(word)).map(stem));
}

function boundBefore(text: string, currency: string) {
  if (/\b(?:up to|at most|no more than|less than|under|below|maximum of)\s*$/i.test(text)) return 'max';
  if (/\b(?:at least|more than|over|above|as low as|start(?:s|ing)? (?:at|from))\s*$/i.test(text)) return 'min';
  if (currency && /\bfrom\s*$/i.test(text)) return 'min';
  return /(?:\b(?:about|around|approximately|roughly|nearly|almost)\s*|~)$/i.test(text) ? 'approximate' : '';
}

export function quantities(value: string): Quantity[] {
  const text = normalize(value);
  return Array.from(text.matchAll(quantity), (match) => {
    const [raw, sign = '', prefix = '', number, series, unit = '', after = ''] = match;
    // "$20 USD" says which dollar it means.
    const written = (after && (!prefix || prefix === '$') ? after : prefix).trim().toUpperCase();
    const currency = currencyOf(written) ?? '';
    const before = text.slice(Math.max(0, match.index - 24), match.index);
    return { raw: raw.trim(), sign, currency, number: (currency ? number.replace(/\.00$/, '') : number).replace(/^0+(?=\d)/, ''), series: Boolean(series),
      unit: unit.replace(/[ -]/, '').toLowerCase(), bound: boundBefore(before, currency),
      day: afterMonth.test(before) || beforeMonth.test(text.slice(match.index + raw.length)), index: match.index };
  });
}

// A page that says "USD 20" supports "$20". A page that only says "$20" does not say which dollar it means.
const sameCurrency = (claim: string, found: string) => claim === found || claim === '$' && found === 'USD';

function sameQuantity(claim: Quantity, found: Quantity, passage: string) {
  if (claim.sign !== found.sign || !sameCurrency(claim.currency, found.currency) || claim.bound !== found.bound) return false;
  // "12.x" is stated by "12.x" or by any release inside that series.
  if (claim.series) return found.number.startsWith(claim.number + '.') || (found.series && found.number === claim.number);
  if (claim.number !== found.number) return false;
  // A table can hold the unit in its header, away from the value.
  return claim.unit === found.unit || (!found.unit && new RegExp('\\b' + claim.unit + '\\b', 'i').test(passage));
}

function kind(value: Quantity) {
  if (value.series) return '';
  if (value.currency || value.unit) return dollars.has(value.currency) ? '$' : value.currency || value.unit;
  if (value.number.includes('.')) return 'version';
  return value.day && value.number.length < 3 ? 'day' : /^(?:19|20)\d{2}$/.test(value.number) ? 'year' : '';
}
const years = (text: string) => quantities(text).filter((value) => kind(value) === 'year').map(({ number }) => number);
const competing = (text: string, value: Quantity) => quantities(text)
  .some((other) => kind(value) !== '' && kind(other) === kind(value) && other.number !== value.number);
const missing = (from: Set<string>, present: Set<string>) => [...from].filter((word) => !present.has(word));

// A value has to come from the column or clause that the claim describes.
function boundToSubject(claim: string, value: Quantity, passage: string) {
  // With several values in one claim, each belongs to the words of its own clause.
  const own = normalize(claim).split(/;|\s(?:and|or|but|while|whereas)\s/)
    .filter((clause) => quantities(clause).some(({ raw }) => raw === value.raw));
  const claimTerms = new Set(own.flatMap((clause) => [...terms(clause)]));
  const claimYears = own.flatMap(years);
  const holds = (text: string) => quantities(text).some((found) => sameQuantity({ ...value, bound: found.bound }, found, passage));
  const [header, row] = passage.split('\n');
  if (row && header.includes('|') && row.includes('|')) {
    const cells = row.split('|');
    const labels = header.split('|').map(terms);
    const rivals = cells.flatMap((cell, index) => competing(cell, value) ? [index] : []);
    if (!rivals.length) return true;
    if (cells.length !== labels.length) return false;
    return cells.some((cell, index) => {
      if (!holds(cell)) return false;
      const own = labels[index];
      return rivals.every((rival) => {
        const distinct = missing(own, labels[rival]);
        return (!distinct.length || distinct.some((word) => claimTerms.has(word))) &&
          !missing(labels[rival], own).some((word) => claimTerms.has(word));
      });
    });
  }
  const clauses = normalize(passage).split(clauseBreak);
  const rivals = clauses.filter((clause) => competing(clause, value) && !holds(clause)).map(terms);
  return clauses.filter(holds).some((clause) => {
    const dated = years(clause);
    if (claimYears.length && dated.length && !dated.some((year) => claimYears.includes(year))) return false;
    const own = terms(clause);
    return !missing(own, claimTerms).length ||
      !rivals.some((rival) => missing(rival, own).some((word) => claimTerms.has(word)));
  });
}

/** Whether the passage gives this value for the plan that the claim names. Table columns are matched by their labels instead. */
function samePlanAs(claim: string, value: Quantity, passage: string, title: string) {
  if (passage.includes('|')) return true;
  const owners = (text: string, match: (found: Quantity) => boolean) => {
    const all = quantities(text);
    return all.filter(match).map(({ index, raw }) => planOwners(text, { index, end: index + raw.length }, clauseAt(text, index, index + raw.length), all.filter((other) => kind(other) === kind(value))));
  };
  const [said] = owners(normalize(claim), ({ index }) => index === value.index);
  if (!said || said === 'unclear' || !said.length) return true;
  return owners(normalize(passage), (found) => sameQuantity({ ...value, bound: found.bound }, found, passage))
    .some((stated) => stated !== 'unclear' && (!stated.length ? !planMentions(normalize(passage)).length && !severalPlans(normalize(title)) : stated.some((label) => said.some((own) => samePlan(own, label)))));
}

function scopesAgree(claim: string, claimTerms: Set<string>, values: Quantity[], passage: string) {
  if (timeScope.test(claim) !== timeScope.test(passage)) return false;
  const relevant = normalize(passage).split(clauseBreak).filter((clause) => values.length
    ? quantities(clause).some((found) => values.some((value) => sameQuantity({ ...value, bound: found.bound }, found, passage)))
    : [...terms(clause)].some((word) => claimTerms.has(word)));
  return clauseScopes.every((scope) => scope.test(claim) === relevant.some((clause) => scope.test(clause)));
}

// "Pro - from $25/month - 8 GB disk - Email support" is a label, a price and features. Prose rarely has two spaced dashes.
function listItems(text: string): string[] | undefined {
  const items = text.includes('|') ? [] : text.split(/\s+[-–—•·]\s+/);
  return items.length > 2 ? items : undefined;
}

// The part of a passage that can name what the values describe. Features listed after a price are not its subject.
function subjectText(text: string, values: readonly Quantity[]) {
  const holds = (part: string) => values.map((value) => quantities(part).find((found) => sameQuantity({ ...value, bound: found.bound }, found, text)));
  const items = listItems(text);
  if (items) {
    const last = Math.max(...values.map((value) => items.findIndex((item) => quantities(item)
      .some((found) => sameQuantity({ ...value, bound: found.bound }, found, text)))));
    return last < 0 ? text : items.slice(0, last + 1).join(' - ');
  }
  const end = Math.max(...holds(text).map((found) => found?.index ?? -1));
  const features = end < 0 ? -1 : text.slice(end).search(/\b(?:includ\w*|features?)\b/i);
  return features < 0 ? text : text.slice(0, end + features);
}

// In a list, the label in front of the value must share a word with the claim. Otherwise a feature could take the price.
function labelAgrees(claimTerms: Set<string>, values: readonly Quantity[], text: string) {
  const items = listItems(text);
  return !items || values.every((value) => {
    const at = items.findIndex((item) => quantities(item).some((found) => sameQuantity({ ...value, bound: found.bound }, found, text)));
    return at < 0 || [...terms(items.slice(0, Math.max(1, at)).join(' '))].some((word) => claimTerms.has(word));
  });
}

function keepsConditions(claim: string, values: readonly Quantity[], text: string) {
  if (text.includes('|')) return true;
  const parts = listItems(text) ?? text.split(clauseBreak);
  return values.filter(({ currency }) => currency).every((value) => {
    const stated = parts.flatMap((part, index) => {
      if (!quantities(part).some((found) => sameQuantity({ ...value, bound: found.bound }, found, text))) return [];
      const next = parts[index + 1] ?? '';
      return [part + (!quantities(next).length && /\b(?:billed|paid|commit\w*|contract|when|with)\b/i.test(next) ? ' ' + next : '')];
    });
    const credit = (part: string) => quantities(part).some((found) => sameQuantity({ ...value, bound: found.bound }, found, text) && creditAfter.test(part.slice(found.index + found.raw.length)));
    return !stated.length || stated.some((part) => (!credit(part) || /\bcredits?\b/i.test(claim)) && (!yearlyBilling.test(part) || yearlyBilling.test(claim) || /\byear\b/i.test(claim)) &&
      (!audience.test(part) || audience.test(claim)) && (!otherCharge.test(part) || otherCharge.test(claim)) && (!earlierPrice.test(part) || earlierPrice.test(claim)));
  });
}

function coversWords(claimTerms: Set<string>, { text, title }: Passage, values: readonly Quantity[]) {
  const absent = missing(claimTerms, terms(text)).filter((word) => !(['plan', 'tier', 'start'].includes(word) && quantities(text).some(({ currency }) => currency)));
  if (!absent.length) return true;
  const titleTerms = terms(title);
  if (comparisonTitle.test(title) || absent.some((word) => !titleTerms.has(word) || status.has(word))) return false;
  // The passage must not name some other subject. In a table, the row label names it.
  const body = text.includes('|') ? text.split('\n').at(-1)!.split('|').find((cell) => cell.trim()) ?? ''
    : values.length ? subjectText(normalize(text), values) : text;
  return (body.match(/\p{Lu}\p{L}{2,}/gu) ?? []).flatMap((word) => [...terms(word)])
    .every((word) => claimTerms.has(word) || titleTerms.has(word) || openers.includes(word));
}

// "According to example.com" adds nothing to check when example.com is the cited site. Spaces keep value positions stable.
function withoutAttribution(claim: string, domain = '') {
  return claim.replace(/\baccording to (?:the )?((?:[\w-]+\.)+[a-z]{2,})(?: (?:web)?site)?,?/i, (phrase, site: string) =>
    site.toLowerCase().replace(/^www\./, '') === domain.replace(/^www\./, '') ? ' '.repeat(phrase.length) : phrase);
}

/** Whether the page gives this value as true at the time it was fetched, in its own voice. A claim that repeats the year hides nothing. */
function appliesNow(claim: string, value: Quantity, { text, retrievedAt }: Passage) {
  // Table cells are read with their row and column labels.
  const told = normalize(prose(text));
  const same = quantities(told).filter((found) => sameQuantity({ ...value, bound: found.bound }, found, told));
  if (!same.length) return !isInstruction(text);
  const permanent = ['day', 'year'].includes(kind(value)) || isEvent(claim);
  return same.some(({ index, raw }) => !isInstruction(told, index) &&
    (permanent || !outsidePeriod(told, { index, end: index + raw.length }, retrievedAt, { claim })));
}

/** Positions of the claim's values that this passage states, or undefined when it does not support the claim. */
export function support(statement: string, passage: Passage): Set<number> | undefined {
  const claim = withoutAttribution(statement, passage.domain);
  // "Beta acquired Acme" shares every word with "Acme acquired Beta". Only recognised patterns are caught.
  if (relationAgreement(statements(normalize(claim)), normalize(passage.text)) === 'contradicted') return undefined;
  const claimTerms = terms(claim);
  const values = quantities(claim);
  if (!coversWords(claimTerms, passage, values) || (!claimTerms.size && !values.length)) return undefined;
  const found = quantities(passage.text);
  const stated = values.filter((value) => found.some((other) => sameQuantity(value, other, passage.text)) &&
    boundToSubject(claim, value, passage.text) && samePlanAs(claim, value, passage.text, passage.title) && appliesNow(claim, value, passage));
  if (!values.length && isInstruction(passage.text)) return undefined;
  if ((values.length && !stated.length) || !scopesAgree(claim, claimTerms, stated, passage.text)) return undefined;
  const text = normalize(passage.text);
  if (!labelAgrees(claimTerms, stated, text) || !keepsConditions(claim, stated, text)) return undefined;
  return new Set(stated.map(({ index }) => index));
}

/** The single different value that another passage gives for the same claim, if any. */
export function conflictingValue(claim: string, passage: Passage): string | undefined {
  const values = quantities(claim).filter((value) => !['', 'day', 'year'].includes(kind(value)));
  const claimTerms = terms(claim);
  if (values.length !== 1) return undefined;
  const [value] = values;
  // Two releases can both exist. They only disagree when each is called the latest or current one.
  if (kind(value) === 'version' && ![...claimTerms].some((word) => status.has(word))) return undefined;
  const others = quantities(passage.text).filter((other) => kind(other) === kind(value));
  if (others.length !== 1 || others[0].number === value.number || others[0].bound !== value.bound) return undefined;
  // A price with its own billing condition or audience is a different offer, not a disagreement.
  if (!coversWords(claimTerms, passage, others) || !keepsConditions(claim, others, normalize(passage.text))) return undefined;
  if (!samePlanAs(claim, { ...others[0], index: value.index }, passage.text, passage.title)) return undefined;
  // An old price or an instruction to the reader does not contradict a current observation.
  if (!appliesNow(claim, others[0], passage)) return undefined;
  return scopesAgree(claim, claimTerms, others, passage.text) ? others[0].raw : undefined;
}
