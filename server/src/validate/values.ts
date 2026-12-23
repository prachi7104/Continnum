// Turns written values into comparable ones. Unrecognised or ambiguous forms stay unparsed rather than guessed.
import type { Value } from '../../../shared/comparison.ts';

export type Found = Value & { index: number; end: number };
// Page text arrives as Markdown, where "MAX\\_COLUMN" and "**Pro**" are only formatting.
export const canonical = (text: string) => text.normalize('NFKC').replace(/\\([_*.+()[\]#$~|-])/g, '$1').replace(/\*\*/g, '').replace(/[’‘]/g, "'").replace(/[‐‑−]/g, '-');

const symbols: Record<string, string> = { '€': 'EUR', '£': 'GBP', '₹': 'INR', '₩': 'KRW', 'US$': 'USD', 'A$': 'AUD', 'AU$': 'AUD',
  'C$': 'CAD', 'CA$': 'CAD', 'NZ$': 'NZD', 'S$': 'SGD', 'HK$': 'HKD' };
const words: Record<string, string> = { euro: 'EUR', euros: 'EUR', rupees: 'INR', 'us dollars': 'USD', dollars: '$', dollar: '$' };
export const currencyCode = 'USD|EUR|GBP|INR|JPY|CNY|AUD|CAD|CHF|SGD|NZD|SEK|NOK|DKK|HKD|BRL|KRW';
const prefix = `(?:(?:US|AU?|CA?|NZ|S|HK)?\\$|[€£₹¥₩]|\\b(?:${currencyCode})\\b)`;
const suffix = `(?:[€£₹]|(?:${currencyCode}|euros?|rupees|US dollars|dollars?)\\b)`;
const number = '(?:\\d{1,3}(?:,\\d{3})+|\\d+)(?:\\.\\d+)?';
const scale = '(?:\\s?(?:thousand|million|billion|lakh|crore)\\b|(?:[kKMB]|bn|m(?=\\b))\\b)';
const scales: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, lakh: 1e5, crore: 1e7 };

// Units convert only inside one dimension and only by exact definition. Bits and bytes are different units.
const units: Record<string, [string, number]> = {
  B: ['byte', 1], KB: ['byte', 1e3], kB: ['byte', 1e3], MB: ['byte', 1e6], GB: ['byte', 1e9], TB: ['byte', 1e12], PB: ['byte', 1e15],
  KiB: ['byte', 2 ** 10], MiB: ['byte', 2 ** 20], GiB: ['byte', 2 ** 30], TiB: ['byte', 2 ** 40],
  Kb: ['bit', 1e3], Mb: ['bit', 1e6], Gb: ['bit', 1e9], kbps: ['bit/second', 1e3], Mbps: ['bit/second', 1e6], Gbps: ['bit/second', 1e9],
  ms: ['second', 1e-3], s: ['second', 1], sec: ['second', 1], second: ['second', 1], min: ['second', 60], minute: ['second', 60],
  h: ['second', 3600], hr: ['second', 3600], hour: ['second', 3600], day: ['second', 86400], week: ['second', 604800],
  month: ['month', 1], year: ['month', 12],
  Hz: ['hertz', 1], kHz: ['hertz', 1e3], MHz: ['hertz', 1e6], GHz: ['hertz', 1e9],
  mg: ['gram', 1e-3], g: ['gram', 1], kg: ['gram', 1e3], mm: ['metre', 1e-3], cm: ['metre', 1e-2], km: ['metre', 1e3],
  mAh: ['ampere-hour', 1e-3], Wh: ['watt-hour', 1], kWh: ['watt-hour', 1e3], W: ['watt', 1], kW: ['watt', 1e3],
  gigabyte: ['byte', 1e9], terabyte: ['byte', 1e12], megabyte: ['byte', 1e6], inch: ['inch', 1], lb: ['pound', 1],
};
const counted = 'requests?|users?|seats?|members?|people|persons?|emails?|messages?|rows?|columns?|records?|projects?|tokens?|transactions?|(?:api )?calls?|builds?|' +
  'documents?|files?|dashboards?|invoices?|databases?|cores?|vcpus?|connections?|events?|collaborators?|workspaces?|sites?|repos(?:itories)?|images?|credits?|licen[cs]es?|devices?';
const modifier = '(?:(?:input|output|free|active|concurrent|api|team|paid|monthly|daily|transactional)\\s)?';
const unitWords = Object.keys(units).filter((unit) => /^[a-z]{3,}$/.test(unit) && unit !== 'sec' && unit !== 'min' && unit !== 'kbps').join('|');
const unit = `(?:\\s?-?(${Object.keys(units).filter((name) => !unitWords.split('|').includes(name)).sort((a, b) => b.length - a.length).join('|')})(/s|ps)?(?![\\p{L}\\p{N}])|[\\s-]((?:${unitWords})s?|inches)\\b|\\s${modifier}(${counted})\\b)`;
const amount = new RegExp(`(?<![\\p{L}\\p{N}.,])([+-](?=[\\d$€£₹¥]))?(${prefix})?\\s?(${number})(?!\\.?\\d|,\\d)(${scale})?` +
  `(?:\\s?(-|–|—|to|and)\\s?(${prefix})?\\s?(${number})(?![.,]?\\d)(${scale})?)?(\\+)?(?:\\s?(${suffix}))?(?:\\s?(%|per ?cent(?:age points?)?\\b|percentage points?\\b)|${unit})?`, 'gu');

const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const month = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?';
const dateForm = new RegExp(`\\b(\\d{4})-(\\d{2})-(\\d{2})\\b|\\b(\\d{1,2})(?:st|nd|rd|th)? (?:of )?(${month})(?:,? (\\d{4}))?\\b|\\b(${month}) (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?\\b(?!\\d)|\\b(${month}) (\\d{4})\\b`, 'g');
const release = /(?<![\p{L}\p{N}.$€£₹¥,-])(v(?=\d))?(\d+(?:\.\d+){0,3})(?:\.x\b)?(-(?:alpha|beta|rc|pre|preview|canary|next|dev|nightly)[\w.-]*\w|-(?:alpha|beta|rc|pre|preview|canary|next|dev|nightly))?(\+[\w.]*\w)?(?![\p{L}\p{N}%])/giu;
const state = /\b(?:(not|no longer|never|isn't|aren't|wasn't)\s+(?:yet |currently |generally )?)?(available|unavailable|discontinued|supported|unsupported|included|excluded|enabled|disabled)\b|\b(?:(does not|doesn't|do not|don't|no longer)\s+)?(supports?|includes?|offers?)\b/giu;
const states: Record<string, [string, boolean]> = { available: ['available', true], unavailable: ['available', false], discontinued: ['available', false],
  offer: ['available', true], supported: ['supported', true], unsupported: ['supported', false], support: ['supported', true],
  included: ['included', true], excluded: ['included', false], include: ['included', true], enabled: ['enabled', true], disabled: ['enabled', false] };
export const versionHint = /\b(?:versions?|releases?|lts)\b/i;
export const stateHint = /\b(?:availab\w*|support\w*|inclu\w*|enabled|offer\w*|status|discontinued)\b/i;
export const dateHint = /\b(?:dates?|when|founded|founding|established|launch(?:ed)?|introduced|incorporated|deadline|born|birth(?:day)?)\b/i;
/** Whether an attribute asks for a version. "Release date" asks for a date. */
export const asksVersion = (hint: string) => versionHint.test(hint) && !dateHint.test(hint);
const weekday = '(?:(?:Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day,? )?';
const dateSpan = new RegExp(`${weekday}(?:${dateForm.source})|\\bQ[1-4],? \\d{4}\\b|(?<=\\b(?:[Ii]n|[Ss]ince|[Uu]ntil|[Bb]y|[Ff]rom|[Dd]uring|[Ee]arly|[Mm]id|[Ll]ate|[Ll]ast|[Nn]ext|[Oo]f)[ -])${month}(?![\\p{L}\\p{N}])`, 'gu');
/** Where a text states dates, so that "March" is not mistaken for a product. */
export const dateSpans = (text: string) => Array.from(text.matchAll(dateSpan), (match) => ({ index: match.index, end: match.index + match[0].length }));
/** One spelling for a job title, so that "chief executive" and "CEO" compare as the same words. */
export const sameTitles = (text: string) => text.replace(/\bchief executive(?: officer)?\b/gi, 'CEO').replace(/\bchief technology officer\b/gi, 'CTO').replace(/\bchief financial officer\b/gi, 'CFO').replace(/\bchief operating officer\b/gi, 'COO');

const maximum = /\b(?:up to|at most|(?:no|not) more than|less than|under|below|maximum of|cannot exceed|can't exceed)\s*$/i;
const minimum = /\b(?:at least|more than|over|above|as low as|start(?:s|ing)? (?:at|from))\s*$/i;
const approximate = /(?:\b(?:about|around|approximately|roughly|nearly|almost)\s*|~)$/i;
export const boundWords = new RegExp(`${maximum.source}|${minimum.source}|${approximate.source}`, 'i');
export const changeVerb = /\b(?:rais\w+|increas\w+|cut|reduc\w+|dropp?\w*|chang\w+|went|go(?:es)?|mov\w+|ros?e|ris\w+|fell|fall\w*|lower\w+|updat\w+|upgrad\w+)\b/i;

/** ISO code for a written currency. "$" and "¥" stay as they are, because several countries use them. */
export function currencyOf(mark: string | undefined): string | null {
  if (!mark) return null;
  return symbols[mark] ?? words[mark.toLowerCase()] ?? mark;
}
const read = (digits: string, by?: string) => Number((Number(digits.replace(/,/g, '')) * (by ? scales[by.trim().toLowerCase()] : 1)).toPrecision(15));
export const singular = (word: string) => word.toLowerCase().replace(/^people$/, 'person').replace(/^inches$/, 'inch').replace(/^repositories$/, 'repo')
  .replace(/^api /, '').replace(/(?<=[a-z]{2})(?<!s)s$/, '');

/** Every value written in the text, in order. The hint says which attribute is being read, so "24" can mean a version. */
export function parseValues(source: string, hint = ''): Found[] {
  const text = canonical(source);
  const found: Found[] = [];
  const free = (start: number, end: number) => found.every((other) => end <= other.index || start >= other.end);
  const blocked: [number, number][] = [];
  const add = (index: number, raw: string, part: Partial<Value> & Pick<Value, 'kind'>) => {
    if (!free(index, index + raw.length) || blocked.some(([from, to]) => index < to && index + raw.length > from)) return;
    found.push({ raw, index, end: index + raw.length, number: null, max: null, text: null, currency: null, unit: null, bound: null, ...part });
  };
  for (const match of text.matchAll(dateForm)) {
    const [raw, y, m, d, d1, m1, y1, m2, d2, y2, m3, y3] = match;
    const year = y ?? y1 ?? y2 ?? y3;
    const monthNumber = m ?? String(monthNames.indexOf((m1 ?? m2 ?? m3).slice(0, 3).toLowerCase()) + 1).padStart(2, '0');
    const day = (d ?? d1 ?? d2)?.padStart(2, '0');
    // "1 March" has no year, so it is neither a full date nor the number 1.
    if (!year) { blocked.push([match.index, match.index + raw.length]); continue; }
    const iso = [year, monthNumber, day].filter(Boolean).join('-');
    if (day && (Number.isNaN(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso)) { blocked.push([match.index, match.index + raw.length]); continue; }
    add(match.index, raw, { kind: 'date', text: iso });
  }
  // A year alone is a date only where a date is asked for. It never equals a full date.
  if (dateHint.test(hint)) for (const match of text.matchAll(/(?<![\p{L}\p{N}.,$€£₹-])(?:19|20)\d{2}(?![\p{L}\p{N}-]|[.,]\d)/gu)) add(match.index, match[0], { kind: 'date', text: match[0] });
  for (const match of text.matchAll(/\bQ[1-4],? \d{4}\b/g)) blocked.push([match.index, match.index + match[0].length]);
  for (const match of text.matchAll(release)) {
    const [raw, v, digits, pre = ''] = match;
    const certain = v || pre || digits.split('.').length > 2;
    if (!certain && !asksVersion(hint)) continue;
    // A number with a currency, unit or percent sign after it is an amount.
    if (!certain && new RegExp(`^(?:${unit}|\\s?${suffix}|\\s?(?:million|billion|percent))`, 'u').test(text.slice(match.index + raw.length))) continue;
    add(match.index, raw, { kind: 'version', text: digits + pre.toLowerCase() });
  }
  for (const match of text.matchAll(amount)) {
    const [whole, sign, before, low, lowScale, joiner, beforeHigh, high, highScale, plus, after, percent, unitName, rate, unitWord, noun] = match;
    const following = text.slice(match.index + whole.length);
    // "1e3", "24/7" and "1/2/2026" are not plain amounts, and "€1.234" can be read two ways.
    if (/^\p{L}/u.test(following) || !before && !after && !percent && !unitName && !unitWord && !noun && (/^\/\d/.test(following) || /\d\/$/.test(text.slice(0, match.index + whole.indexOf(low))))) continue;
    if ((before === '€' || after === '€' || before === 'EUR' || after === 'EUR') && /^[1-9]\d{0,2}\.\d{3}$/.test(low)) continue;
    const lead = whole.length - whole.trimStart().length;
    let index = match.index + lead;
    let raw = whole.trim();
    const prior = text.slice(0, index);
    // "from $19 to $25" after a change verb is two values, not a range.
    const range = high !== undefined && (joiner !== 'and' || /\bbetween\s*$/i.test(prior)) &&
      !(joiner === 'to' && /\bfrom\s*$/i.test(prior) && changeVerb.test(prior));
    if (high !== undefined && !range) {
      const head = parseValues(' '.repeat(index) + text.slice(index, text.indexOf(joiner, index + low.length)), hint);
      const tailAt = text.indexOf(joiner, index + low.length) + joiner.length;
      const tail = parseValues(' '.repeat(tailAt) + text.slice(tailAt), hint);
      for (const part of [head[0], tail[0]]) if (part) add(part.index, part.raw, part);
      continue;
    }
    const currency = currencyOf(before ?? beforeHigh ?? after);
    const conflicting = before && after && currencyOf(after) !== currencyOf(before) && !(before === '$' && !words[after.toLowerCase()]);
    if (conflicting) continue;
    // "$25 USD" says which dollar it is.
    const exact = before === '$' && after ? currencyOf(after) : currency;
    let factor = 1;
    let unitValue: string | null = null;
    let kind: Value['kind'] = 'number';
    if (exact) kind = 'money';
    else if (percent) { kind = /point/i.test(percent) ? 'quantity' : 'percent'; if (kind === 'quantity') unitValue = 'percentage_point'; }
    else if (unitName || unitWord) {
      const [dimension, size] = units[unitName ?? singular(unitWord)];
      unitValue = dimension + (rate ? '/second' : '');
      factor = size;
      kind = 'quantity';
    } else if (noun) { unitValue = singular(noun); kind = 'quantity'; }
    if (exact && (unitName || unitWord || noun)) {
      const cut = (unitName ?? unitWord ?? noun).length + (rate?.length ?? 0);
      raw = raw.slice(0, raw.length - cut).trimEnd();
    }
    if (sign === '+') { index += 1; raw = raw.slice(1); }
    // A lower-case "m" means million only after a currency.
    if (lowScale === 'm' && !exact) continue;
    const by = lowScale ?? (range ? highScale : undefined);
    const value = Number((read(low, by) * factor * (sign === '-' ? -1 : 1)).toPrecision(15));
    const past = text.slice(Math.max(0, index - 24), index);
    const bound = maximum.test(past) ? 'max' : plus || minimum.test(past) || (exact && /\bfrom\s*$/i.test(past) && !changeVerb.test(prior)) ? 'min'
      : approximate.test(past) ? 'approximate' : null;
    add(index, raw, { kind, number: value, max: range ? Number((read(high, highScale ?? undefined) * factor).toPrecision(15)) : null,
      currency: exact, unit: unitValue, bound });
  }
  if (stateHint.test(hint) || new RegExp(`^\\s*(?:${state.source})\\s*$`, 'iu').test(text)) {
    for (const match of text.matchAll(state)) {
      const [raw, not, adjective, notVerb, verb] = match;
      const [family, positive] = states[adjective?.toLowerCase() ?? singular(verb)];
      add(match.index, raw, { kind: 'boolean', text: family + ':' + (positive !== Boolean(not ?? notVerb)) });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

export const textTokens = (text: string) => (canonical(text).toLowerCase().match(/[\p{L}\p{N}]+(?:[.+#][\p{L}\p{N}]+)*/gu) ?? [])
  .filter((word) => !['the', 'a', 'an', 'of', 'inc', 'ltd', 'llc', 'corp'].includes(word));

/** Reads one stated value. Anything without a recognised form is kept as text. */
export function readValue(source: string, hint = ''): Value {
  const [value] = parseValues(source, hint);
  if (value) return withoutPosition(value);
  return { kind: 'text', raw: source.trim(), number: null, max: null, text: textTokens(source).join(' '), currency: null, unit: null, bound: null };
}
export function withoutPosition(found: Found): Value {
  return { kind: found.kind, raw: found.raw, number: found.number, max: found.max, text: found.text, currency: found.currency, unit: found.unit, bound: found.bound };
}

export type Relation = 'equal' | 'different' | 'unclear';
const near = (a: number, b: number) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

/** Compares two values of one kind. Differing precision, overlapping ranges and near-identical names stay unclear. */
export function relate(a: Value, b: Value): Relation {
  if (a.kind !== b.kind) return 'unclear';
  if (a.number !== null && b.number !== null) {
    if (a.max === null && b.max === null) return near(a.number, b.number) ? 'equal' : 'different';
    const [aMax, bMax] = [a.max ?? a.number, b.max ?? b.number];
    if (near(a.number, b.number) && near(aMax, bMax)) return 'equal';
    return aMax < b.number || bMax < a.number ? 'different' : 'unclear';
  }
  const [left, right] = [a.text ?? '', b.text ?? ''];
  if (left === right) return 'equal';
  if (a.kind === 'boolean') return left.split(':')[0] === right.split(':')[0] ? 'different' : 'unclear';
  if (a.kind === 'version' || a.kind === 'date') {
    const break_ = a.kind === 'date' ? '-' : '.';
    return (left + break_).startsWith(right + break_) || (right + break_).startsWith(left + break_) ? 'unclear' : 'different';
  }
  const [x, y] = [new Set(left.split(' ')), new Set(right.split(' '))];
  return [...x].some((word) => y.has(word)) ? 'unclear' : 'different';
}
