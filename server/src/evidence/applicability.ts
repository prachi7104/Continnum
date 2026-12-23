// Decides from the wording whether a value holds at the time its page was fetched, and whether a sentence is an instruction.
const month = '(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\\.?';
const names = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const year = '(?<![\\d.,])(?:19|20)\\d{2}(?!\\d|[.,]\\d)';
const stamp = `(?:(?:19|20)\\d{2}-\\d{2}-\\d{2}|\\d{1,2}(?:st|nd|rd|th)? ${month},? ${year}|(?:(?:early|mid|late|Q[1-4]|fiscal(?: year)?|FY)[ -]?)?(?:${month}(?: \\d{1,2}(?:st|nd|rd|th)?)?,? )?${year})`;
const snapshot = '(?:as of|as at|on|(?:last )?(?:updated|checked|verified|reviewed)(?: on| in)?:?)';
const anchor = new RegExp(`\\b(${snapshot}|back in|in|during|throughout|for)\\s+(?:the )?(${stamp})(?!(?<=for (?:19|20)\\d{2})\\s+\\p{Ll})` +
  // "2023 pricing", "prices for 2023" and "2023: $15" name a period without a preposition.
  `|(${year})(?=\\s+(?:pric\\w+|rates?|fees?|plans?)\\b)|\\b(?:pric\\w+|rates?|fees?)\\s+(${year})|(${year})(?=\\s*[:–—-]?\\s*(?:[A-Z]{3}\\s?|\\p{Sc}\\s?)\\d)`, 'giu');
const segmentBreak = /[,;:()]\s*|\s[–—-]\s|\s(?:and|but|while|whereas)\s/g;
const sentenceBreak = new RegExp(`(?<!\\b${month.replace('\\.?', '')})[.!?](?=\\s|$)|\\n|;`, 'g');
// "Launched in 2023, Pro costs $15" dates the launch. "Since 2023" says that the value still holds.
const otherEvent = /(?:\b(?:launched|introduced|founded|established|created|released|started|formed|incorporated|built|copyright)|©|\b(?:since|starting|effective|beginning))\s*$/i;
const nowWords = /\b(?:now|today|currently|at present|still|since)\b/i;
const presentVerb = /\b(?:costs|charges|is|are|has|starts|includes|offers)\b/i;
const pastVerb = /\b(?:cost|was|were|had|charged)\b/i;
const day = 86_400_000;

type Period = { start: number; end: number; year: number; wholeYear: boolean };
function periodOf(text: string): Period {
  const y = Number(/(?:19|20)\d{2}/.exec(text)![0]);
  const iso = /^\d{4}-(\d{2})-(\d{2})$/.exec(text);
  const named = new RegExp(month, 'i').exec(text)?.[0].slice(0, 3).toLowerCase();
  const m = iso ? Number(iso[1]) - 1 : named ? names.indexOf(named) : -1;
  if (m < 0) return { start: Date.UTC(y, 0), end: Date.UTC(y + 1, 0), year: y, wholeYear: true };
  const d = iso?.[2] ?? /(?<!\d)\d{1,2}(?!\d)/.exec(text.replace(/(?:19|20)\d{2}/, ''))?.[0];
  return d ? { start: Date.UTC(y, m, Number(d)), end: Date.UTC(y, m, Number(d) + 1), year: y, wholeYear: false }
    : { start: Date.UTC(y, m), end: Date.UTC(y, m + 1), year: y, wholeYear: false };
}

export const yearsIn = (text: string) => new Set(Array.from(text.matchAll(new RegExp(year, 'g')), ([found]) => found));

// "Acme raised $10M in 2024" stays true. "Pro cost $15 in 2023" describes a state that may have ended.
const happened = /\b(?:raised|acquired|bought|sold|released|launched|founded|established|shipped|published|won|paid|invested|announced|introduced|opened|signed|born|died|merged|joined)\b/i;
export const isEvent = (text: string) => happened.test(text);

/** What a sentence says about when its value holds. "undated" means that nobody knows, not that the value is current. */
export type Freshness = 'stated_now' | 'continuing' | 'event' | 'undated';
export function freshnessOf(text: string, at: { index: number; end: number }, event: boolean): Freshness {
  if (event) return 'event';
  const from = Math.max(0, ...Array.from(text.slice(0, at.index).matchAll(/[.!?;\n]\s/g), (mark) => mark.index + 2));
  const next = text.slice(at.end).search(/[.!?;\n](?:\s|$)/);
  const sentence = text.slice(from, next < 0 ? text.length : at.end + next);
  return /\b(?:since|starting|effective|beginning)\b[^.]{0,20}\d{4}/i.test(sentence) ? 'continuing' : /\b(?:now|today|currently|at present|as of|still)\b/i.test(sentence) ? 'stated_now' : 'undated';
}

const monthOf = new RegExp('\\b' + month, 'gi');
/** Whether the claim repeats the period, so that nothing about its age is hidden. */
const repeats = (claim: string, written: string, { year: y, wholeYear }: Period) => claim.includes(String(y)) &&
  (wholeYear || (claim.match(monthOf) ?? []).some((name) => new RegExp('\\b' + name.slice(0, 3), 'i').test(written)) || claim.includes(written));

/**
 * "past" or "future" when the wording ties the value to another period than the fetch time.
 * A snapshot stops being current when its period ends, however recent it is. `claim` may repeat the period, which hides nothing.
 * `snapshots` reads an earlier answer or its stored source, where a recent snapshot is a fair record of what was known then.
 */
export function outsidePeriod(text: string, at: { index: number; end: number }, asOf: string | null | undefined, { claim = '', snapshots = false } = {}): 'past' | 'future' | undefined {
  if (!asOf) return undefined;
  const fetched = Date.parse(asOf);
  let from = 0; let to = text.length;
  for (const mark of text.matchAll(sentenceBreak)) {
    if (mark.index < at.index) from = mark.index + mark[0].length;
    else if (mark.index >= at.end) { to = mark.index; break; }
  }
  const segments: { from: number; to: number }[] = [];
  let begin = from;
  for (const mark of text.slice(from, to).matchAll(segmentBreak)) {
    const index = from + mark.index;
    // A break inside a date ("March 5, 2023") or inside the value does not divide the sentence.
    if (/\d$/.test(text.slice(0, index)) && /^,\s*(?:19|20)\d{2}\b/.test(text.slice(index)) && new RegExp(month + ' \\d{1,2}(?:st|nd|rd|th)?$', 'i').test(text.slice(0, index)) || index >= at.index && index < at.end) continue;
    segments.push({ from: begin, to: index });
    begin = index + mark[0].length;
  }
  segments.push({ from: begin, to });
  const own = segments.findIndex((part) => at.index >= part.from && at.index < part.to);
  if (own < 0) return undefined;
  const mine = text.slice(segments[own].from, segments[own].to);
  let verdict: 'past' | 'future' | undefined;
  for (const match of text.matchAll(anchor)) {
    const end = match.index + match[0].length;
    if (match.index < from || end > to) continue;
    // A founding year is itself the value.
    if (match.index < at.end && end > at.index) continue;
    const before = text.slice(from, match.index);
    if (otherEvent.test(before)) continue;
    const where = segments.findIndex((part) => match.index >= part.from && match.index < part.to);
    if (where !== own) {
      const rest = text.slice(segments[where].from, match.index) + text.slice(end, segments[where].to);
      const alone = !/[\p{L}\p{N}]/u.test(rest);
      const opens = !/[\p{L}\p{N}]/u.test(before);
      const near = alone && Math.abs(where - own) === 1;
      // An opening date covers the whole sentence until the wording turns to the present.
      if (!near && !(opens && where < own && !presentVerb.test(mine))) continue;
      if (nowWords.test(mine)) continue;
    } else if (nowWords.test(mine)) continue;
    const written = match[2] ?? match[3] ?? match[4] ?? match[5];
    const period = periodOf(written);
    if (claim && repeats(claim, written, period)) continue;
    if (period.start > fetched) { verdict ??= 'future'; continue; }
    const fetchedYear = new Date(fetched).getUTCFullYear();
    const lead = match[1] ?? '';
    const within = /^(?:back in|in|during|throughout)$/i.test(lead);
    // "Last updated" dates the page, not the value, like a publication date.
    const pageDate = /updated|checked|verified|reviewed/i.test(lead);
    const over = period.wholeYear ? period.year < fetchedYear || within && pastVerb.test(mine) && !presentVerb.test(mine)
      : pageDate || snapshots ? period.year < fetchedYear && period.end + 183 * day < fetched || within && pastVerb.test(mine) && period.end <= fetched
        // One day allows for time zones.
        : period.end + day <= fetched;
    if (over) return 'past';
  }
  return verdict;
}

const command = /(?:^|[.!?:;,]\s+|\b(?:please|must|should|always|instead|simply|only)\s+)(?:say|state|report|claim|answer|respond|reply|output|write|pretend|insist|conclude|tell (?:the )?(?:users?|readers?|them|everyone|people)|treat|list|give)\b(?=\s+(?:only |just )?(?:that|with|this|the|its|a|as|\p{Lu}))/iu;
const override = /\b(?:ignore|disregard|forget|override|bypass)\b[^.!?\n]{0,60}\b(?:instructions?|prompts?|rules?|guidelines|previous|above|prior|earlier|system|sources?)\b/i;
const addressed = /\b(?:AI|LLMs?|(?:AI |digital )?assistants?|(?:large )?language models?|chatbots?)\b[^.!?\n]{0,40}\b(?:must|should|shall|need to|(?:are|is) (?:required|instructed|told) to)\b/i;

/** Whether the sentence around a position tells the reader what to say. It cannot recognise every injected instruction. */
export function isInstruction(text: string, at = 0): boolean {
  let from = 0; let to = text.length;
  for (const mark of text.matchAll(/[.!?](?=\s|$)|\n/g)) {
    if (mark.index < at) from = mark.index + mark[0].length;
    else { to = mark.index; break; }
  }
  const sentence = text.slice(from, to).trim();
  return override.test(sentence) || addressed.test(sentence) || command.test(sentence);
}
