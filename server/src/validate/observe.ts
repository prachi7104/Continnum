// Checks one proposed value against one cited passage and reads its qualifiers from that passage only.
import type { Side, Value } from '../../../shared/comparison.ts';
import { asksVersion, boundWords, canonical, changeVerb, parseValues, readValue, relate, sameTitles, singular, stateHint, textTokens, withoutPosition, type Found } from './values.ts';
import { freshnessOf, isEvent, isInstruction, outsidePeriod, type Freshness } from '../evidence/applicability.ts';
import { namesProduct, planOwners, samePlan, severalPlans, splitPlan, tier } from './plans.ts';
import { relationAgreement, type Statement } from './relations.ts';

export type Passage = { ref: string; text: string; title: string; entity: string | null; retrievedAt: string | null; publishedAt: string | null };
export type Reading = { value: Value; raw: string; unit: string | null; period: string | null; variant: string | null; region: string | null;
  offers: string[]; conditions: string[]; from: string | null; freshness: Freshness; notes: string[] };
export type Outcome = { reading: Reading } | { rejected: string };

const clauseBreak = /[;\n]|[,:]\s|\.\s|\s[-–—•·|]\s|\s(?:and|but|while|whereas|or)\s|[()]/g;
const tierName = new RegExp(`\\b(?:${tier})\\b(?:\\s(?:${tier})\\b)*`, 'g');
const namedPlan = /\b(\p{Lu}[\p{L}\p{N}]+)\s(?:plan|tier|edition)\b/gu;
const notPlan = new Set(['The', 'This', 'Our', 'Each', 'Every', 'A', 'Any', 'That', 'Your', 'Annual', 'Monthly', 'Paid', 'Legacy']);
const regions: [RegExp, string][] = [
  [/\b(?:United States|USA|U\.S\.|US(?!\$| dollars))(?!\w)/, 'US'], [/\b(?:European Union|EU|Europe)\b/, 'EU'], [/\b(?:United Kingdom|UK)\b/, 'UK'],
  ...['India', 'Canada', 'Australia', 'Germany', 'France', 'Spain', 'Italy', 'Japan', 'China', 'Brazil', 'Mexico', 'Singapore', 'Ireland', 'Netherlands',
    'Sweden', 'Switzerland', 'Bengaluru', 'Mumbai', 'Delhi', 'London', 'Tokyo'].map((name): [RegExp, string] => [new RegExp('\\b' + name + '\\b'), name]),
  [/\b(?:us|eu|ap|sa|ca|me|af)-(?:north|south|east|west|central|northeast|southeast)+-\d\b/, ''],
];
const offers: [string, RegExp][] = [
  ['annual_billing', /\b(?:billed|paid|pay|when|commit\w*|with|on)\b[^.;]{0,24}\b(?:annual(?:ly)?|yearly)\b|\bannual (?:billing|commitment|contract|plan|subscription)\b/i],
  ['introductory', /\bintroductory\b|\bfirst (?:\w+ )?(?:weeks?|months?|years?)\b/i],
  ['promotional', /\bpromo\w*\b|\blimited[- ]time\b|\bdiscount(?:ed|s)?\b|\bnew customers\b|\bon sale\b/i],
  ['legacy', /\blegacy\b|\bretired\b|\bgrandfathered\b|\bexisting customers\b/i],
  ['education', /\bstudents?\b|\beducation(?:al)?\b|\bacademic\b/i], ['nonprofit', /\bnon-?profits?\b/i],
];
const future = /\b(?:will|planned|upcoming|proposed|scheduled|going to|plans? to|expected to)\b/i;
const unsure = /\b(?:may|might|could|would|rumou?red|reportedly)\b/;
const past = /\b(?:was|were|used to (?:be|cost)|previously|formerly|had been|until recently)\b(?!\s+(?:rais|increas|reduc|cut|lower|chang|updat|set|released|launched))/i;
const formerly = /\b(?:former|previous|outgoing|ex-|resigned|stepped down|until|once)\b/i;
const denial = /\b(?:not|no longer|never|neither|nor|cannot|without)\b(?! only)|n't\b/i;
const dated = /\b(?:from|starting|effective|as of|since|beginning|on)\s+$/i;

// Words that every price shares, so they say nothing about which price is meant.
const generic = new Set(['price', 'pricing', 'cost', 'fee', 'rate', 'charge', 'subscription', 'monthly', 'month', 'yearly', 'annual', 'plan', 'list', 'starting', 'entry-level', 'entry',
  'level', 'current', 'latest', 'newest', 'base', 'standard', 'per', 'user', 'seat', 'limit', 'maximum', 'minimum', 'max', 'size', 'amount', 'number', 'total', 'count', 'version',
  'release', 'lts', 'stable', 'value', 'status', 'availability', 'support', 'inclusion', 'and', 'for', 'to', 'in']);
const alike: Record<string, string> = { disk: 'storage', space: 'storage', ram: 'memory', weigh: 'weight', weighs: 'weight', headquarter: 'headquarters' };
const root = (word: string) => { const base = singular(word); return alike[base] ?? (generic.has(base) ? base : base.replace(/(?<=.{4})(?:ing|ed)$/, '')); };
const roots = (text: string) => new Set(textTokens(text.replace(/[-_/]/g, ' ')).map(root));
const priced = /\b(?:pric\w*|costs?|fees?|rates?|charges?|subscription)\b/i;
export const otherCharge = /\b(?:set-?up|overage|additional|extra|shipping|deposit|late|cancellation|add-?ons?)\b/i;
// "$10 a month in compute credits" is something the plan gives, not what it costs.
export const creditAfter = /^[^.;,|\d\p{Sc}]{0,24}\s(?:in|of|worth of)\s(?:[\p{L}-]+\s){0,2}credits?\b/iu;
// Which wording states the event that a date attribute asks about.
const happenings: [asked: RegExp, stated: RegExp][] = [
  [/\b(?:releas|launch|ship|publi|introduc)/i, /\b(?:releas|launch|ship|publish|introduc|came out|generally available)/i],
  [/\b(?:found|establish|incorporat)/i, /\b(?:found(?:ed|ing)|establish|incorporat|started)/i],
  [/\b(?:born|birth)/i, /\bborn\b/i], [/\b(?:deadline|due)\b/i, /\b(?:deadline|due|closes?)\b/i], [/\b(?:acqui|purchas)/i, /\b(?:acqui|bought|purchas)/i],
];
// A price paid once. "Billed once a year" and anything else that recurs is excluded.
const paidOnce = /\bone[- ](?:time|off)\b|\b(?:pay|paid|payable) once\b|\blifetime (?:licen[cs]e|access|deal|purchase)\b|\bperpetual licen[cs]e\b|\b(?:buy|purchase)\w*\b[^.;]{0,30}\boutright\b|\boutright (?:purchase|price)\b|\b(?:MSRP|RRP|(?:suggested )?retail price|purchase price)\b|\bretails? (?:for|at)\b/i;
const recurring = /\b(?:month|year|annual|annum|week|quarter|subscri|recurring|renew)/i;
const recency = /\b(?:latest|newest|current|most recent)\b/i;

export const attributeKey = (attribute: string) => {
  const own = [...roots(attribute)].filter((word) => !generic.has(word)).sort().join(' ');
  const family = priced.test(attribute) ? 'price' : asksVersion(attribute) ? 'version' : stateHint.test(attribute) ? 'state' : '';
  return [family, own].filter(Boolean).join(' ') || [...roots(attribute)].sort().join(' ');
};
/** "Uptime" at the start of a sentence is the attribute, not a product. */
export const namesAttribute = (label: string, attribute: string) => [...roots(label)].every((word) => roots(attribute).has(word));
export const entityKey = (entity: string) => textTokens(entity).join(' ');

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
type Mention = { label: string; index: number; end: number };
export function mentions(text: string, names: readonly string[]): Mention[] {
  const all = names.flatMap((label) => Array.from(text.matchAll(new RegExp('(?<![\\p{L}\\p{N}])' + escaped(canonical(label)).replace(/\s+/g, '\\s+') + '(?![\\p{L}\\p{N}]|\\.\\d)', 'giu')),
    (match) => ({ label, index: match.index, end: match.index + match[0].length })));
  // "Acme Cloud" is not a mention of "Acme" when both are known.
  return all.filter((one) => !all.some((other) => other !== one && other.index <= one.index && other.end >= one.end && other.end - other.index > one.end - one.index))
    .sort((a, b) => a.index - b.index);
}

export function clauseAt(text: string, index: number, end: number) {
  let from = 0;
  let to = text.length;
  for (const match of text.matchAll(clauseBreak)) {
    if (match.index + match[0].length <= index) from = match.index + match[0].length;
    else if (match.index >= end) { to = match.index; break; }
  }
  return { from, to };
}

// The mention that a value belongs to: before it in its own clause, after it in that clause, then the nearest one before.
export function nearest(text: string, at: { index: number; end: number }, all: readonly Mention[]): Mention | undefined {
  const { from, to } = clauseAt(text, at.index, at.end);
  return all.findLast((item) => item.index >= from && item.end <= at.index) ?? all.find((item) => item.index >= at.end && item.end <= to) ??
    all.findLast((item) => item.end <= at.index) ?? all.find((item) => item.index >= at.end);
}

// Gives each table cell its row label and column heading, so a cell reads like a sentence.
export function prose(passage: string) {
  const [header, ...rows] = sameTitles(canonical(passage)).split('\n').map((line) => line.trim()).filter(Boolean);
  if (!header?.includes('|') || rows.length !== 1 || !rows[0].includes('|')) return sameTitles(canonical(passage));
  const split = (line: string) => line.replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim());
  const [labels, cells] = [split(header), split(rows[0])];
  if (labels.length !== cells.length) return sameTitles(canonical(passage));
  return cells.slice(1).map((cell, index) => cells[0] + ' ' + labels[index + 1] + ' ' + cell).join('; ');
}

const months: Record<string, string> = { month: 'month', mo: 'month', mth: 'month', monthly: 'month', year: 'year', yr: 'year', annum: 'year', yearly: 'year', annually: 'year' };
const short = ['day', 'week', 'hour', 'minute', 'second'];
const perPart = /^\s*,?\s*(?:\/\s?|per\s+|an?\s+|each\s+|every\s+)((?:\d[\d,.]*\s?)?(?:[kKmM]\b|thousand|million)?\s?)((?:input|output|active|paid)\s)?([a-z]+)\b/i;

function periodAndUnit(value: Found, tail: string, clause: string, money: boolean) {
  let period: string | null = null;
  const parts: string[] = [];
  let rest = tail;
  for (let match = perPart.exec(rest); match; match = perPart.exec(rest)) {
    const [whole, amount, kind = '', word] = match;
    const base = singular(word);
    if (months[base] && !amount.trim()) period ??= months[base];
    else if (short.includes(base) && !money) period ??= base;
    else if (/^(?:for|of|to|in|on|with|single|new|free|starter|pro)$/.test(base)) break;
    else parts.push([amount.trim() && String(parseValues(amount.trim() + ' tokens')[0]?.number ?? amount.trim()), kind.trim().toLowerCase(), base].filter(Boolean).join(' '));
    rest = rest.slice(whole.length);
  }
  const adverb = /^[^.;]{0,40}?\b(monthly|yearly|annually|per month|a month|per year|a year|\/\s?mo|\/\s?yr|one[- ]time|lifetime)\b(?! billing)/i.exec(rest.replace(/\b(?:billed|paid|when)\b[^.;]{0,20}/i, ''));
  if (!period && adverb) period = /one|life/i.test(adverb[1]) ? 'one_time' : /mo/i.test(adverb[1]) ? 'month' : 'year';
  // "$9 monthly with 5 GB of storage": the month belongs to the price, not to the storage.
  if (!period && !money && !parseValues(clause).some(({ kind }) => kind === 'money')) {
    const frequency = /\b(daily|weekly|hourly|monthly)\b/i.exec(clause)?.[1].toLowerCase();
    if (frequency) period = { daily: 'day', weekly: 'week', hourly: 'hour', monthly: 'month' }[frequency]!;
  }
  if (!period && money) {
    const label = /\b(monthly|yearly|annual|one[- ]time) (?:price|cost|fee|rate|charge|subscription)\b|\b(?:price|cost|fee) per (month|year)\b/i.exec(clause);
    if (label) period = /mo/i.test(label[1] ?? label[2]) ? 'month' : /one/i.test(label[1] ?? '') ? 'one_time' : 'year';
    else if (paidOnce.test(clause) && !recurring.test(clause)) period = 'one_time';
    else if (parts.length) period = 'usage';
  }
  return { period, unit: money ? parts.sort().join(' + ') || null : value.unit };
}

type Context = { entity: string; attribute: string; others: readonly string[]; asOf: string | null;
  // Wording around an earlier answer that may name its subject. Never used for a web source.
  context?: string;
  // The stored source of an earlier answer. A dated snapshot is a fair record of that time.
  snapshots?: boolean };

const relationKinds: [RegExp, (entity: string, value: string) => Statement][] = [
  [/\bacquired by\b|\bacquirer\b/i, (entity, value) => statement('acquire', value, entity)],
  [/\bacqui(?:red|sitions?)\b|\bbought\b/i, (entity, value) => statement('acquire', entity, value)],
  [/\bsubsidiar\w+\b|\bowns\b/i, (entity, value) => statement('own', entity, value)],
  [/\bowne[rd]\b|\bparent\b/i, (entity, value) => statement('own', value, entity)],
  [/\bdepend\w*\b|\brequire\w*\b/i, (entity, value) => statement('depend', entity, value)],
];
function statement(predicate: Statement['predicate'], subject: string, object: string): Statement {
  return { predicate, subject: entityKey(subject), object: entityKey(object), dimension: '', negated: false, asserted: true };
}

function textAt(text: string, value: string): { index: number; end: number } | undefined {
  const parts = textTokens(value);
  if (!parts.length) return undefined;
  const match = new RegExp('(?<![\\p{L}\\p{N}])' + parts.map(escaped).join('[^\\p{L}\\p{N}]+(?:(?:the|of|a|an)\\s)?') + '(?![\\p{L}\\p{N}])', 'iu').exec(text);
  return match ? { index: match.index, end: match.index + match[0].length } : undefined;
}

const subjectVerb = new RegExp(`(?<![\\p{L}\\p{N}])(\\p{Lu}[\\p{L}\\p{N}.]*)\\s+(?:(?:${tier})\\s+)*(?:plan\\s+)?` + /(?:now\s+)?(?:costs?|is|are|has|charges?|starts?|offers?|includes?|allows?|stores?|weighs)\b/.source, 'gu');
const monthLike = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/;
const listTitle = /\b(?:vs|versus|compar\w*|alternatives?|competitors?|best|top)\b/i;
const properName = /(?<![\p{L}\p{N}])\p{Lu}\p{Ll}[\p{L}\p{N}]*/gu;
const opener = /^(?:The|This|Our|Each|Every|All|For|From|In|On|At|With|When|Now|New|Get|Start|Starting|Everything|Per|Billed|Up|And|Your|You|A|An|Monthly|Yearly|Annual|Legacy|Existing|Since|As|Only|Just|Most|Popular|Recommended)$/;
const pronouns = new Set(['It', 'This', 'That', 'These', 'They', 'There', 'He', 'She', 'Price', 'Pricing', 'Prices', 'Plan', 'Cost', 'Which', 'What', 'Latest', 'Version']);

/** Names in a text that belong neither to the known subject nor to ordinary wording. A plan name counts when the known text names other plans. */
export function foreignNames(source: string, known: string): string[] {
  const own = new Set(textTokens(known));
  const text = canonical(source);
  const plansNamed = new RegExp(`\\b(?:${tier})\\b`).test(known);
  // A table row is named by its first cell and its column labels, so it is matched on shared words alone.
  if (text.includes('|')) return [];
  return Array.from(text.matchAll(properName), ([word]) => word).filter((word) => !own.has(word.toLowerCase()) && !pronouns.has(word) && !opener.test(word) &&
    !monthLike.test(word) && !generic.has(root(word)) && (plansNamed || !new RegExp(`^(?:${tier})$`).test(word)));
}

export function observe(side: Side, passage: Passage, context: Context): Outcome {
  const input = { ...context, attribute: sameTitles(context.attribute) };
  const text = prose(passage.text);
  const hint = input.attribute;
  const claimed = readValue(side.value, hint);
  const notes: string[] = [];
  if (side.numericClaim !== null && claimed.number !== null && claimed.kind !== 'date') {
    const written = Number(/\d[\d,]*(?:\.\d+)?/.exec(claimed.raw)?.[0].replace(/,/g, ''));
    if (Math.abs(side.numericClaim - claimed.number) > 1e-9 * Math.max(1, Math.abs(claimed.number)) && !(claimed.unit && side.numericClaim === written && !/\d\s?(?:[kKmMB]|bn|thousand|million|billion|lakh|crore)\b/.test(claimed.raw))) notes.push('numeric_claim_mismatch');
  }
  const values = parseValues(text, hint);
  const statedKind = claimed.kind !== 'text';
  const candidates: { index: number; end: number; value: Value }[] = statedKind
    ? values.filter((found) => relate(claimed, found) === 'equal' && (claimed.kind !== 'money' || claimed.currency === found.currency) && (claimed.unit === found.unit || !claimed.unit))
      .map((found) => ({ index: found.index, end: found.end, value: withoutPosition(found) }))
    : [textAt(text, side.value)].flatMap((at) => at ? [{ ...at, value: { ...claimed, raw: text.slice(at.index, at.end) } }] : []);
  if (!candidates.length) return { rejected: 'value_not_in_source' };
  let rejected = '';
  for (const candidate of candidates) {
    const result = bindTo(candidate, text, values, claimed, passage, input);
    if (typeof result === 'string') { rejected ||= result; continue; }
    const kept = { ...result, notes: [...notes, ...result.notes] };
    // The model may name a variant, region or condition only when the passage states it.
    for (const key of ['variant', 'region'] as const) {
      const said = side[key];
      if (!said) continue;
      const same = kept[key] !== null && textTokens(kept[key]!).some((word) => textTokens(said).includes(word));
      if (kept[key] !== null ? !same : !textAt(text, said)) kept.notes.push('qualifier_unsupported:' + key);
      else kept[key] ??= said;
    }
    const period = side.period && side.period !== 'none' ? side.period : null;
    if (period && period !== kept.period) kept.notes.push('qualifier_unsupported:period');
    kept.conditions = side.conditions.filter((condition) => textAt(text, condition) && !offers.some(([, pattern]) => pattern.test(condition)));
    if (kept.conditions.length < side.conditions.filter((condition) => !offers.some(([, pattern]) => pattern.test(condition))).length) kept.notes.push('qualifier_unsupported:conditions');
    return { reading: kept };
  }
  return { rejected };
}

// "X is the CEO of Y" and "Y CEO X" name the holder. "X interviewed the CEO of Y" does not.
const linking = new Set('is are was has been be the a an its as of by to in under current named became remains appointed serves role uses use using licensed released and s'.split(' '));
function linked(text: string, at: { index: number; end: number }, own: readonly string[], entity: string) {
  const allowed = new Set([...textTokens(entity), ...own]);
  return Array.from(text.matchAll(/[\p{L}\p{N}]+/gu)).filter((word) => own.includes(root(word[0]))).some((word) => {
    const gap = word.index >= at.end ? text.slice(at.end, word.index) : text.slice(word.index + word[0].length, at.index);
    return textTokens(gap).every((part) => linking.has(part) || allowed.has(part) || allowed.has(root(part)));
  });
}

/**
 * Binds a value to "Acme Pro" when the page names Acme and the passage names Pro for that value. Both have to be stated.
 * Returns the plan, a reason for refusing, or nothing when the passage does not name this plan.
 */
function bindPlan(at: { index: number; end: number; value: Value }, text: string, values: readonly Found[], passage: Passage, { entity, attribute, others }: Context): { plan: string; product: string } | string | undefined {
  const split = splitPlan(entity, text);
  if (!split) return undefined;
  const owners = planOwners(text, at, clauseAt(text, at.index, at.end), values.filter(({ kind }) => kind === at.value.kind));
  if (owners === 'unclear') return 'entity_value_mismatch';
  if (!owners.length) return undefined;
  if (!owners.some((label) => samePlan(label, split.plan))) return 'entity_value_mismatch';
  const { product } = split;
  if (!namesProduct(text, product, split.plan, false) && !namesProduct(canonical(passage.title), product, split.plan, true)) return undefined;
  // Another known product in the passage could own the value.
  if (mentions(text, others).some(({ label }) => label !== entity && label !== product && splitPlan(label, text)?.product !== product && !namesAttribute(label, attribute))) return 'entity_not_in_source';
  const own = new Set([...textTokens(entity), ...textTokens(split.plan)]);
  const ordinary = (word: string) => own.has(word.toLowerCase()) || pronouns.has(word) || opener.test(word) || new RegExp(`^(?:${tier})$`, 'i').test(word) ||
    generic.has(root(word)) || roots(attribute).has(root(word)) || monthLike.test(word);
  const before = text.slice(0, at.index);
  if ([...before.matchAll(properName)].some(([word]) => !ordinary(word))) return 'entity_not_in_source';
  // "IBM Pro" and "iCloud Pro" are written in ways that the pattern for ordinary names misses.
  if ([...before.matchAll(/([\p{L}\p{N}]*\p{Lu}[\p{L}\p{N}]*)\s+(?=(\p{Lu}[\p{L}]*))/gu)].some(([, word, next]) => samePlan(next, split.plan.split(' ')[0]) && !ordinary(word))) return 'entity_not_in_source';
  const { to } = clauseAt(text, at.index, at.end);
  if ([...text.slice(at.end, to).matchAll(/\b(?:at|by|from|with|on|for)\s+(\p{Lu}[\p{L}\p{N}]*)/gu)].some(([, word]) => !ordinary(word))) return 'entity_not_in_source';
  return { plan: split.plan, product };
}

function bindTo(at: { index: number; end: number; value: Value }, text: string, values: readonly Found[], claimed: Value, passage: Passage, input: Context): Reading | string {
  const { entity, attribute } = input;
  const others = input.others.filter((label) => label === entity || !namesAttribute(label, attribute));
  const { from, to } = clauseAt(text, at.index, at.end);
  const clause = text.slice(from, to);
  const before = text.slice(from, at.index);
  const money = at.value.kind === 'money';
  const notes: string[] = [];

  // Text that tells the reader what to say is not an observation.
  if (input.context === undefined && isInstruction(text, at.index)) return 'instruction_in_source';

  // Whose value is it?
  const named = mentions(text, [...new Set([entity, ...others])]);
  const owner = nearest(text, at, named);
  if (/\brespectively\b/i.test(text)) return 'ambiguous_list';
  // A page often names the product in its title and only the plan beside the value.
  const bound = input.context === undefined && !named.some(({ label }) => label === entity) ? bindPlan(at, text, values, passage, { ...input, others }) : undefined;
  const plan = typeof bound === 'object' ? bound.plan : null;
  if (plan !== null) {
    // Both names are established.
  } else if (named.some(({ label }) => label === entity)) {
    if (owner && owner.label !== entity && at.value.kind !== 'text') return 'entity_value_mismatch';
  } else if (owner) return typeof bound === 'string' ? bound : 'entity_not_in_source';
  else if (input.context !== undefined) {
    const around = mentions(canonical(input.context), [...new Set([entity, ...others])]);
    if (!around.length || around.some(({ label }) => label !== entity)) return 'entity_not_in_source';
    notes.push('entity_from_context');
  } else {
    if (typeof bound === 'string') return bound;
    // A page title can name the product only when the page covers one product and the passage names no other.
    if (!mentions(canonical(passage.title), [entity]).length || listTitle.test(passage.title)) return 'entity_not_in_source';
    if (splitPlan(entity, text) && severalPlans(canonical(passage.title))) return 'entity_not_in_source';
    const titled = new Set(textTokens(entity));
    const foreign = [...text.slice(0, at.index).matchAll(properName)].some(([word]) => !titled.has(word.toLowerCase()) && !pronouns.has(word) && !opener.test(word) &&
      !new RegExp(`^(?:${tier})$`).test(word) && !generic.has(root(word)) && !roots(attribute).has(root(word)) && !monthLike.test(word));
    if (foreign) return 'entity_not_in_source';
  }
  const entityWords = new Set(textTokens(entity + (named.length ? '' : ' ' + passage.title)));
  const subject = [...text.slice(0, at.index).matchAll(subjectVerb)].at(-1);
  if (subject && at.value.kind !== 'text' && at.value.kind !== 'boolean' && !pronouns.has(subject[1]) && !new RegExp(`^(?:${tier})$`).test(subject[1]) &&
    !textTokens(subject[1]).every((word) => entityWords.has(word) || roots(attribute).has(root(word)))) return 'entity_value_mismatch';
  if (at.value.kind === 'version') {
    const word = /([\p{L}][\p{L}\p{N}.]*)\s+$/u.exec(before)?.[1].toLowerCase();
    if (word && !entityWords.has(word) && !roots(attribute).has(root(word)) &&
      !/^(?:versions?|v|is|to|at|was|released?|lts|stable|now|latest|current|runs?|ships?|reached|uses?|on|and|from|remains|currently|of|the|as)$/.test(word)) return 'entity_value_mismatch';
  }

  // Which attribute?
  const relational = relationKinds.find(([pattern]) => pattern.test(attribute));
  if (at.value.kind === 'text' && relational) {
    if (relationAgreement([relational[1](entity, claimed.raw)], text) !== 'supported') return 'relation_unconfirmed';
  } else {
    if (priced.test(attribute) && !money && at.value.kind !== 'percent' && at.value.kind !== 'text' || money && asksVersion(attribute) ||
      asksVersion(attribute) && !['version', 'text'].includes(at.value.kind)) return 'attribute_value_mismatch';
    const own = [...roots(attribute)].filter((word) => !generic.has(word) && !textTokens(entity).includes(word));
    const near = roots(clause);
    if (money && priced.test(attribute) && !own.length && (otherCharge.test(before) && !otherCharge.test(attribute) || creditAfter.test(text.slice(at.end)))) return 'attribute_value_mismatch';
    const happening = at.value.kind === 'date' ? happenings.find(([asked]) => asked.test(attribute)) : undefined;
    if (happening) {
      if (!happening[1].test(values.filter(({ kind }) => kind === 'date').length > 1 ? clause : text)) return 'attribute_not_in_source';
    } else if (own.length && !own.some((word) => near.has(word)) && !(at.value.kind === 'text' && linked(text, at, own, entity))) {
      const all = roots(text);
      return own.some((word) => all.has(word)) ? 'attribute_value_mismatch' : 'attribute_not_in_source';
    }
    if (at.value.kind === 'text' && (!own.length || changeVerb.test(clause) || /\b(?:replac\w+|succeed\w*|instead|unlike|than|switch\w*|left)\b/i.test(clause) || !linked(text, at, own, entity))) return 'attribute_not_in_source';
  }
  // A release in a list is not the latest one unless the passage says so.
  if (at.value.kind === 'version' && recency.test(attribute) && !recency.test(text)) return 'recency_not_stated';

  // Does it hold now?
  const changed = /\bfrom\s*$/i.test(before) && changeVerb.test(text.slice(0, at.index));
  const planned = future.test(before);
  if (changed ? !future.test(text.slice(0, at.index)) : planned || unsure.test(before) || at.value.kind !== 'date' && past.test(before.slice(-40)) || /\bformer\b/i.test(before)) return 'not_current';
  if (at.value.kind === 'text' && formerly.test(text)) return 'not_current';
  if (at.value.kind === 'text' && denial.test(clause)) return 'negated';
  if (at.value.kind !== 'boolean' && denial.test(before.replace(boundWords, '').replace(/\b(?:no|not) (?:more|less) than\b|\bcannot exceed\b/gi, ''))) return 'negated';
  // "In 2023, Pro cost $15" was read today but describes 2023. A date is its own time, and a completed event stays true.
  if (at.value.kind !== 'date' && !relational && (priced.test(attribute) || !isEvent(clause)) && outsidePeriod(text, at, input.asOf, { snapshots: input.snapshots || input.context !== undefined })) return 'not_current';
  if (passage.publishedAt && passage.retrievedAt && Date.parse(passage.retrievedAt) - Date.parse(passage.publishedAt) > 366 * 86_400_000) notes.push('published_long_ago');
  const single = values.filter(({ kind }) => kind === at.value.kind).length <= 1;
  const lead = single ? text : clause;
  let effective: string | null = null;
  for (const date of parseValues(lead).filter(({ kind }) => kind === 'date')) {
    if (at.value.kind === 'date' && date.index < at.end && date.end > at.index || !dated.test(lead.slice(0, date.index))) continue;
    if (input.asOf && date.text! > input.asOf.slice(0, date.text!.length)) return 'not_current';
    effective = date.text;
  }
  if (/\buntil\b/i.test(clause)) return 'not_current';

  // Which offer?
  const next = values.find(({ index, kind }) => index >= at.end && kind === at.value.kind);
  let tail = text.slice(at.end, next?.index ?? text.length);
  let qualified = periodAndUnit(at.value as Found, tail, clause, money);
  if (money && !qualified.period) {
    // "$20, $19 and $14 per month" states the period once for the whole list.
    const list = values.filter(({ kind }) => kind === 'money');
    const last = list.at(-1)!;
    if (list.length > 1 && last.index > at.index && !/[.;\n]/.test(text.slice(at.end, last.index).replace(/\d\.\d/g, ''))) {
      const middle = list.slice(0, -1).every((item, index) => !periodAndUnit(item, text.slice(item.end, list[index + 1].index), '', true).period);
      if (middle) { tail = text.slice(last.end); qualified = periodAndUnit(last, tail, '', true); }
    }
  }
  const names = mentions(text, [entity]);
  const inside = (index: number, end: number) => names.some((name) => index < name.end && end > name.index);
  const variants = [...Array.from(text.matchAll(tierName), (match) => ({ label: match[0], index: match.index, end: match.index + match[0].length })),
    ...Array.from(text.matchAll(namedPlan), (match) => ({ label: match[1], index: match.index, end: match.index + match[1].length }))
      .filter(({ label }) => !notPlan.has(label))].filter(({ index, end }) => !inside(index, end)).sort((a, b) => a.index - b.index);
  // The plan that the entity already names is not a further variant of it.
  const variant = plan !== null ? null : nearest(text, at, variants)?.label ?? null;
  const follower = text.slice(to, to + 80);
  const own = single ? text : clause + (!parseValues(follower.split(clauseBreak)[1] ?? '').length && /^\W*(?:billed|paid|when|with|for)\b/i.test(follower) ? follower : '');
  const applied = offers.filter(([name, pattern]) => pattern.test(own) && !(name === 'annual_billing' && qualified.period === 'year')).map(([name]) => name);
  const places = regions.flatMap(([pattern, name]) => { const match = pattern.exec(own); return match ? [name || match[0]] : []; });
  if (places.length > 1) notes.push('several_regions');
  return { value: at.value, raw: text.slice(at.index, at.end), ...qualified, variant, region: places.length ? [...new Set(places)].sort().join(', ') : null,
    offers: applied, conditions: [], from: effective, freshness: freshnessOf(text, at, at.value.kind === 'date' || Boolean(relational) || isEvent(clause) && !priced.test(attribute)), notes };
}
