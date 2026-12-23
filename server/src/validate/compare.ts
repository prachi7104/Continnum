// Assigns the six verdicts from checked observations (ARCHITECTURE §8). The model's own verdict is only recorded.
import { comparisonItemSchema, comparisonReportSchema, type ComparisonItem, type ComparisonReport, type ComparisonRow, type Observation, type Side, type Value, type Verdict } from '../../../shared/comparison.ts';
import { copies } from '../../../shared/copies.ts';
import type { EvidenceSource } from '../../../shared/events.ts';
import { asSide, attributeOf, extractClaims, type BaselineClaim, type HistoricalAnswer } from './claims.ts';
import { attributeKey, clauseAt, entityKey, namesAttribute, observe, prose, type Passage, type Reading } from './observe.ts';
import { parseValues, readValue, relate, sameTitles, textTokens } from './values.ts';

export type ComparisonInput = {
  answers: readonly HistoricalAnswer[];
  // Raw model output. Items that do not match the contract are dropped and counted.
  items: readonly unknown[];
  // Authored sample observations have origin 'sample' and no retrieval time, because nothing was retrieved.
  evidence: readonly (Pick<EvidenceSource, 'ref' | 'title' | 'entity' | 'sentences' | 'publishedAt'> & { retrievedAt: string | null; origin?: 'sample'; url?: string })[];
  requested?: readonly { entity: string; attribute?: string }[];
  failedEntities?: readonly string[];
  askedForNew?: boolean;
  // Why the check stopped early. It explains every row that the model never got to.
  unavailable?: string;
  // Real time. A simulated Lab date must never be passed here.
  realNow: string;
};

type Slot = { claim: BaselineClaim; entity: string | null; value: Value | null; used: boolean };
type Draft = { entity: string; attribute: string; items: ComparisonItem[]; slot: Slot | null;
  // The item could belong to more than one earlier value, and nothing says which.
  unclear?: boolean };
const sameEntity = (a: string, b: string) => entityKey(a) === entityKey(b);
const sameAttribute = (a: string | null | undefined, b: string | null | undefined) => !a || !b || attributeKey(a) === attributeKey(b);
const unique = <T>(values: readonly T[]) => [...new Set(values)];

/** Reasons that two observations cannot be compared, and notes that do not prevent it (§8.3). */
export function comparability(then: Observation, now: Observation) {
  const blocking: string[] = [];
  const notes: string[] = [];
  const [a, b] = [then.value, now.value];
  if (a.kind !== b.kind && !(a.number !== null && b.number !== null && a.currency === null && b.currency === null)) blocking.push('value_kind_mismatch');
  const essential = (key: string, left: string | null, right: string | null) => {
    if (left !== null && right !== null) { if (left.toLowerCase() !== right.toLowerCase()) blocking.push('qualifier_mismatch:' + key); }
    else blocking.push('qualifier_unknown:' + key);
  };
  // Two different prices are no price change while one of them may be for another region or under other conditions.
  const differentPrice = a.kind === 'money' && b.kind === 'money' && relate(a, b) === 'different';
  const material = (key: string, left: string | null, right: string | null) => {
    if (left !== null && right !== null) { if (left.toLowerCase() !== right.toLowerCase()) blocking.push('qualifier_mismatch:' + key); }
    else if (left !== right && differentPrice && key !== 'unit') blocking.push('qualifier_unknown:' + key);
    else if (left !== right) notes.push('qualifier_unconfirmed:' + key);
  };
  if (a.kind === 'money' || b.kind === 'money') {
    const [left, right] = [a.currency, b.currency];
    // A "$" next to a country that has its own dollar is probably not a US dollar.
    const local = [then, now].some(({ value, region }) => value.currency === '$' && /Canada|Australia|Singapore/.test(region ?? ''));
    if ((left === '$' && right === 'USD' || left === 'USD' && right === '$') && !local) notes.push('currency_symbol_assumed');
    // A bare "$" could be any dollar, and "¥" could be yen or yuan.
    else if ([left, right].some((mark) => mark === '$' || mark === '¥') && left !== right) blocking.push(/^(?:\$|[A-Z]*D)$/.test(left ?? '') && /^(?:\$|[A-Z]*D)$/.test(right ?? '') || [left, right].includes('¥') && [left, right].some((mark) => mark === 'JPY' || mark === 'CNY') ? 'qualifier_unknown:currency' : 'qualifier_mismatch:currency');
    else essential('currency', left, right);
    essential('period', then.period, now.period);
    material('unit', then.unit, now.unit);
  } else {
    if (then.period !== null || now.period !== null) essential('period', then.period, now.period);
    if (a.unit !== null || b.unit !== null) essential('unit', a.unit, b.unit);
  }
  if (then.variant !== null || now.variant !== null) essential('variant', then.variant, now.variant);
  // An offer defines a different price, so it is treated like a variant.
  if (then.offers.join() !== now.offers.join()) blocking.push((then.offers.length && now.offers.length ? 'qualifier_mismatch' : 'qualifier_unknown') + ':offer');
  material('region', then.region, now.region);
  material('conditions', then.conditions.length ? unique(then.conditions.map((text) => text.toLowerCase())).sort().join('; ') : null,
    now.conditions.length ? unique(now.conditions.map((text) => text.toLowerCase())).sort().join('; ') : null);
  if (a.bound !== b.bound) {
    if (a.bound && b.bound) blocking.push('qualifier_mismatch:bound');
    else {
      const [limit, exact] = a.bound ? [a, b] : [b, a];
      const equal = relate(a, b) === 'equal';
      const within = limit.number !== null && exact.number !== null && (limit.bound === 'approximate' || (limit.bound === 'min' ? exact.number > limit.number : exact.number < limit.number));
      if (!equal && within) blocking.push('bound_not_exact');
      else notes.push('qualifier_unconfirmed:bound');
    }
  }
  if (!blocking.length && relate(a, b) === 'unclear') blocking.push(a.kind === 'text' ? 'text_not_equivalent' : 'precision_mismatch');
  return { blocking, notes };
}

function observation(entity: string, attribute: string, reading: Reading, passage: Passage, provenance: Observation['provenance']): Observation {
  const { value, unit, period, variant, region, offers, conditions, from, freshness } = reading;
  const unknown = value.kind === 'money' ? [...(value.currency ? [] : ['currency']), ...(period ? [] : ['period']), ...(variant ? [] : ['variant']), ...(region ? [] : ['region'])] : variant ? [] : ['variant'];
  return { entity, attribute, value, unit, period, variant, region, offers, conditions, applicable: { scope: 'current', from, freshness }, refs: [passage.ref],
    sourceText: passage.text, retrievedAt: passage.retrievedAt, publishedAt: passage.publishedAt, provenance, unknown };
}

const sameObservation = (a: Observation, b: Observation) => relate(a.value, b.value) === 'equal' && a.value.kind === b.value.kind && !comparability(a, b).blocking.length &&
  a.period === b.period && a.variant === b.variant && a.region === b.region;

// "Acme add-ons cost $5" and "Support for Acme costs $5" price something other than Acme. "100 GB of file storage" is not the disk size.
const plain = new Set('the a an is are was at for from of to in on by with now today currently new our its this just only starts start starting priced pricing price costs cost charges charge plan tier edition subscription monthly yearly annual per month year up and includes include offers provides gives has have comes each every you get can latest version release'.split(' '));
function namesOtherThing(text: string, { value }: Observation, { entity, attribute }: { entity: string; attribute: string }, accepted: readonly (Observation | null)[]) {
  const at = text.indexOf(value.raw);
  const { from, to } = clauseAt(text, at, at + value.raw.length);
  const amount = value.kind === 'money';
  // The words of accepted observations describe the same fact, so they are not a difference.
  const known = new Set([entity, attribute, value.raw, ...(amount ? [] : accepted.map((item) => item?.sourceText ?? ''))].flatMap(textTokens));
  // A price is described before the amount. A quantity is often described after it.
  return (text.slice(from, amount ? at : to).match(/(?<![\p{L}\p{N}])\p{Ll}[\p{L}-]{2,}/gu) ?? []).some((word) => !known.has(word.toLowerCase()) && !plain.has(word));
}

const role = /\b(?:CEO|CTO|CFO|COO)\b/;
const person = '(\\p{Lu}[\\p{L}\'-]+(?: \\p{Lu}[\\p{L}.\'-]*){1,3})';
/** The person that a sentence names for a role, in three fixed patterns. Anything else is left alone. */
function holders(text: string, { entity, attribute }: { entity: string; attribute: string }): Value[] {
  const title = role.exec(sameTitles(attribute))?.[0];
  if (!title || new RegExp('\\b(?:co-?|interim |acting |deputy )' + title + '\\b', 'i').test(text)) return [];
  const company = entity.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // "Acme Bank" is another company than "Acme".
  const end = '(?![\\p{L}\\p{N}]| \\p{Lu})';
  const patterns = [`${person} (?:is|serves as|has been|became) (?:the )?(?:current |new )?${title} (?:of|at) ${company}${end}`, `${person}, (?:the )?(?:current )?${title} (?:of|at) ${company}${end}`,
    `(?<![\\p{L}\\p{N}])${company}(?:'s)? (?:current )?${title}(?: is|,)? ${person}`];
  return patterns.flatMap((pattern) => Array.from(text.matchAll(new RegExp(pattern, 'gu')), ([, name]) => readValue(name)));
}

function slotsOf(claims: readonly BaselineClaim[]): Slot[] {
  return claims.flatMap((claim): Slot[] => claim.values.length ? claim.values.map(({ entity, value }) => ({ claim, entity, value, used: false }))
    : [{ claim, entity: null, value: null, used: false }]);
}

export const compareClaims = (input: ComparisonInput): ComparisonReport => compareWithClaims(input).report;

export function compareWithClaims(input: ComparisonInput): { report: ComparisonReport; claims: BaselineClaim[] } {
  const parsed = input.items.map((item) => comparisonItemSchema.safeParse(item));
  const items = parsed.flatMap((result) => result.success ? [result.data] : []);
  const requested = input.requested ?? [];
  const known = unique([...requested.map(({ entity }) => entity), ...items.map(({ entity }) => entity)]);
  const { claims, excluded, unchecked } = extractClaims(input.answers, known);
  const byId = new Map(claims.map((claim) => [claim.id, claim]));
  const others = unique([...known, ...claims.flatMap(({ values }) => values.flatMap(({ entity }) => entity ?? []))]);
  const current = new Map(input.evidence.flatMap((source) => source.sentences.map((text, index): [string, Passage] => {
    const ref = source.ref + '.' + (index + 1);
    return [ref, { ref, text, title: source.title, entity: source.entity, retrievedAt: source.retrievedAt, publishedAt: source.publishedAt }];
  })));
  const repeated = copies(input.evidence);
  const authored = new Set(input.evidence.filter(({ origin }) => origin === 'sample').map(({ ref }) => ref));
  const slots = slotsOf(claims);
  const earlier = new Map(claims.map((claim): [string, Passage] => [claim.id, { ref: claim.id, text: claim.text, title: '', entity: null, retrievedAt: null, publishedAt: null }]));

  // An earlier statement is read as of the time it was recorded, and a source as of the time it was fetched.
  const check = (item: { entity: string; attribute: string }, side: Side, passages: ReadonlyMap<string, Passage>, reasons: string[]) => side.cites.flatMap((ref) => {
    const passage = passages.get(ref);
    if (!passage) { reasons.push('citation_not_allowed'); return []; }
    const claim = byId.get(ref);
    const result = observe(side, passage, { ...item, others, asOf: passage.retrievedAt ?? claim?.recordedAt ?? input.realNow, context: claim?.context });
    if ('rejected' in result) { reasons.push(result.rejected); return []; }
    reasons.push(...result.reading.notes);
    return [{ reading: result.reading, passage }];
  });
  const observed = (item: { entity: string; attribute: string }, side: Side, passages: ReadonlyMap<string, Passage>, reasons: string[]) => check(item, side, passages, reasons).map(({ reading, passage }) =>
    observation(item.entity, item.attribute, reading, passage, byId.has(passage.ref) ? byId.get(passage.ref)!.origin === 'sample' ? 'sample' : 'earlier_answer' : authored.has(passage.ref.split('.')[0]) ? 'sample' : 'source'));

  // Match items to what the earlier answer said. Several items for one earlier value are one row.
  const drafts: Draft[] = [];
  const loose: ComparisonItem[] = [];
  const place = (item: ComparisonItem, exact: boolean) => {
    const refs = unique([...item.baselineRefs, ...(item.then?.cites ?? [])]).filter((ref) => byId.has(ref));
    const value = item.then ? readValue(item.then.value, item.attribute) : null;
    const mine = slots.filter((slot) => refs.includes(slot.claim.id) && (!slot.entity || sameEntity(slot.entity, item.entity) || namesAttribute(slot.entity, item.attribute)));
    const open = exact ? [] : mine.filter((candidate) => !candidate.used && (!candidate.value || sameAttribute(attributeOf(candidate.value), item.attribute)));
    // Without a usable echo, the current value shows which earlier value the item is about: same plan, period and unit.
    const fitting = open.length > 1 ? open.filter(({ claim, value: said }) => said && observed(item, asSide(said, [claim.id]), earlier, []).some((then) =>
      item.nowObservations.some((side) => observed(item, side, current, []).some((now) => !comparability(then, now).blocking.length)))) : open;
    const slot = exact ? mine.find((candidate) => value && candidate.value && relate(value, candidate.value) === 'equal' && value.currency === candidate.value.currency)
      : fitting[0] ?? open[0] ?? mine.find((candidate) => candidate.used && sameAttribute(drafts.find((draft) => draft.slot === candidate)?.attribute, item.attribute));
    if (!slot) return false;
    const unclear = open.length > 1 && fitting.length !== 1;
    const existing = drafts.find((draft) => draft.slot === slot);
    if (existing) existing.items.push(item);
    else drafts.push({ entity: item.entity, attribute: item.attribute, items: [item], slot, unclear });
    slot.used = true;
    // An answer often repeats a value. An item that cites both sentences covers both.
    if (exact) for (const repeat of mine) {
      if (!repeat.used && repeat.claim !== slot.claim && repeat.value && relate(value!, repeat.value) === 'equal' && value!.currency === repeat.value.currency &&
        !slots.some((other) => other !== slot && other.used && other.claim === repeat.claim && other.value === repeat.value)) { repeat.used = true; repeat.claim = slot.claim; }
    }
    return true;
  };
  const second = items.filter((item) => !place(item, true));
  for (const item of second) if (!place(item, false)) loose.push(item);

  /** Reads every other retrieved passage for the same fact, so a disagreement cannot disappear because the model did not cite it. */
  const lookFurther = (item: { entity: string; attribute: string }, then: Observation | null, now: Observation[]) => {
    const seen = new Set(now.flatMap(({ refs }) => refs));
    const kinds = new Set(now.map(({ value }) => value.kind));
    // Wording that states a different plan, region, offer or thing is not about the same fact, however similar it looks.
    const matches = (left: Observation, right: Observation) => { const { blocking, notes } = comparability(left, right); 
      // "From $25" contradicts an exact $20. That limit is a disagreement, not another offer.
      return !blocking.length && !notes.some((note) => note.startsWith('qualifier_unconfirmed') && note !== 'qualifier_unconfirmed:bound'); };
    let found = false;
    for (const [ref, passage] of current) {
      if (seen.has(ref)) continue;
      const text = prose(passage.text);
      const read: Observation[] = [];
      // A text value is compared only where a sentence names the holder of a role that one person holds.
      const written = kinds.has('text') ? [...now.filter(({ value }) => value.kind === 'text').map(({ value }) => value), ...holders(text, item)] : [];
      for (const value of [...written, ...parseValues(text, item.attribute).filter(({ kind }) => kinds.has(kind))]) {
        const [next] = observed(item, asSide(value, [ref]), current, []);
        if (next && matches(then ?? now[0], next)) read.push(next);
      }
      const agreeing = read.flatMap((next) => now.find((other) => sameObservation(other, next)) ?? []);
      for (const same of agreeing) same.refs = unique([...same.refs, ref]);
      // A passage that gives the known value and another one is listing two things, such as disk and file storage.
      const differing = agreeing.length ? [] : read.filter((next) => next.value.kind === 'text' || !namesOtherThing(text, next, item, [then, ...now]));
      // Two different new values in one passage do not say which of them is meant.
      if (differing.length === 1) now.push(differing[0]);
      found ||= agreeing.length + (differing.length === 1 ? 1 : 0) > 0;
    }
    return found;
  };

  const evaluate = ({ entity, attribute, items: own, slot, unclear }: Draft): ComparisonRow => {
    const reasons: string[] = [];
    const now: Observation[] = [];
    for (const item of own) for (const side of item.nowObservations) for (const next of observed({ entity, attribute }, side, current, reasons)) {
      const same = now.find((other) => sameObservation(other, next));
      if (same) same.refs = unique([...same.refs, ...next.refs]);
      else now.push(next);
    }
    // Code read the earlier value itself, so the model does not have to repeat it. Only a fact without a parsed value needs
    // the model's wording, or failing that the current wording, and either has to stand in the earlier sentence.
    const said = own.flatMap((item) => item.then ?? []);
    // A missing echo costs nothing. One that states another value means that the model had some other fact in mind.
    const misquoted = Boolean(slot?.value) && said.some((side) => relate(readValue(side.value, attribute), slot!.value!) === 'different');
    if (slot?.value) for (const side of said) observed({ entity, attribute }, side, earlier, reasons);
    const earlierSides = !own.length || unclear || misquoted ? [] : slot?.value ? [asSide(slot.value, [slot.claim.id])]
      : [...said, ...(slot && !said.length ? now.map(({ value }) => asSide(value, [slot.claim.id])) : [])];
    let then: Observation | null = null;
    for (const side of earlierSides) then ??= observed({ entity, attribute }, side, earlier, said.length || slot?.value ? reasons : [])[0] ?? null;
    const claim = then ? byId.get(then.refs[0]) : undefined;
    if (unclear) reasons.push('ambiguous_earlier_value');
    if (now.length && lookFurther({ entity, attribute }, then, now)) reasons.push('more_sources_read');
    // Every reference stays visible, but copies of one text do not support a value twice.
    if (now.some(({ refs }) => { const pages = unique(refs.map((ref) => ref.split('.')[0])); return pages.length > unique(pages.map((ref) => repeated.get(ref) ?? ref)).length; })) reasons.push('copied_sources');
    if (claim?.origin === 'sample') reasons.push('sample_baseline');
    let verdict: Verdict;
    let relevant: Observation[] = [];
    if (!now.length) {
      verdict = 'unverified';
      reasons.unshift(!own.length ? missingReason(entity) : input.failedEntities?.some((name) => sameEntity(name, entity)) ? 'search_failed' : 'no_current_source');
    } else if (!then) {
      verdict = input.askedForNew && !slot ? 'new' : 'unverified';
      if (verdict === 'unverified' && !unclear) reasons.unshift('no_earlier_value');
      relevant = now;
    } else {
      const checked = now.map((item) => ({ item, ...comparability(then!, item) }));
      const usable = checked.filter(({ blocking }) => !blocking.length);
      relevant = usable.map(({ item }) => item);
      if (!usable.length) {
        verdict = 'incomparable';
        reasons.push(...checked.flatMap(({ blocking }) => blocking));
      } else {
        reasons.push(...usable.flatMap(({ notes }) => notes));
        if (checked.length > usable.length) reasons.push('other_offers_ignored');
        // Sources that differ from each other are reported, whichever of them matches the earlier value.
        const clash = relevant.some((left, index) => relevant.slice(index + 1).some((right) => relate(left.value, right.value) !== 'equal'));
        verdict = clash ? 'conflicting' : relate(then.value, relevant[0].value) === 'equal' ? 'unchanged' : 'changed';
      }
    }
    const row: ComparisonRow = { entity, attribute, claimId: slot?.claim.id ?? null, verdict, basis: null, then, now, reasons: unique(reasons), intervalMinutes: null,
      changeDate: null, statement: '', modelVerdict: own[0]?.modelVerdict ?? null };
    if (then && claim && (verdict === 'changed' || verdict === 'unchanged')) addBasis(row, then, claim, relevant, others, input.realNow);
    row.statement = describe(row, relevant.length ? relevant : now);
    return row;
  };
  const missingReason = (entity: string) => input.failedEntities?.some((name) => sameEntity(name, entity)) ? 'search_failed' : input.unavailable ? input.unavailable
    : [...current.values()].length ? 'not_returned_by_model' : 'no_current_source';

  // Every earlier value and every requested pair gets a row, whether or not the model returned it.
  for (const slot of slots) if (!slot.used) {
    const only = known.length === 1 ? known[0] : undefined;
    drafts.push({ entity: slot.entity ?? only ?? '', attribute: attributeOf(slot.value ?? undefined) ?? '', items: [], slot });
  }
  const extra = [...loose];
  for (const { entity, attribute } of requested) {
    if (drafts.some((draft) => sameEntity(draft.entity, entity) && sameAttribute(draft.attribute, attribute))) continue;
    const matching = extra.filter((item) => sameEntity(item.entity, entity) && sameAttribute(item.attribute, attribute));
    matching.forEach((item) => extra.splice(extra.indexOf(item), 1));
    drafts.push({ entity, attribute: matching[0]?.attribute ?? attribute ?? '', items: matching, slot: null });
  }
  const rows = drafts.map(evaluate).map((row) => {
    if (!row.then && !row.claimId && !row.reasons.includes('no_earlier_value') && row.verdict === 'unverified') row.reasons.push('no_earlier_value');
    return { ...row, attribute: row.attribute || null };
  });
  const count = (verdict: Verdict) => rows.filter((row) => row.verdict === verdict).length;
  const unverified = rows.filter((row) => row.verdict === 'unverified');
  // Facts that the model never returned. An item without a verdict of its own was still returned.
  const missing = rows.filter((row, index) => row.verdict === 'unverified' && !drafts[index].items.length).length;
  const coverage = { requested: rows.length, validated: rows.filter(({ now }) => now.length).length, comparable: count('changed') + count('unchanged') + count('conflicting'),
    conflicting: count('conflicting'), unsupported: unverified.length - missing, missing, extracted: slots.length, unchecked: unchecked.length };
  const report = comparisonReportSchema.parse({
    rows, coverage, headline: headline(rows, unchecked.length), unrequested: extra.map((item) => evaluate({ entity: item.entity, attribute: item.attribute, items: [item], slot: null })),
    excluded, unchecked, invalidItems: parsed.length - items.length,
    verdictDisagreements: rows.filter((row) => row.modelVerdict !== null && row.modelVerdict !== row.verdict).length,
  });
  return { report, claims };
}

function headline(rows: readonly ComparisonRow[], unchecked: number) {
  const labels: [Verdict, string][] = [['changed', 'differs'], ['unchanged', 'unchanged'], ['conflicting', 'with conflicting sources'], ['incomparable', 'not comparable'], ['new', 'new'], ['unverified', "couldn't confirm"]];
  const parts = labels.flatMap(([verdict, label]) => {
    const matching = rows.filter((row) => row.verdict === verdict);
    const word = (total: number) => verdict === 'changed' && total > 1 ? 'differ' : label;
    // Without a stored earlier source, only the earlier answer is known to differ or match.
    const answerOnly = matching.filter(({ basis }) => basis === 'claim_only').length;
    const sourced = matching.length - answerOnly;
    return [...(sourced ? [sourced + ' ' + word(sourced)] : []),
      ...(answerOnly ? [answerOnly + ' ' + (verdict === 'changed' ? word(answerOnly) + ' from' : answerOnly > 1 ? 'match' : 'matches') + ' the earlier answer'] : [])];
  });
  const left = unchecked ? [unchecked + ' earlier statement' + (unchecked > 1 ? 's' : '') + ' not fully checked'] : [];
  return ['Checked ' + rows.length, ...parts, ...left].join(' · ') + (rows.some(({ reasons }) => reasons.includes('sample_baseline')) ? ' · includes sample data' : '');
}

// Decides whether the earlier value rests on stored sources or only on the earlier answer (§8.6). Uses real times only.
function addBasis(row: ComparisonRow, then: Observation, claim: BaselineClaim, relevant: readonly Observation[], others: readonly string[], realNow: string) {
  row.basis = 'claim_only';
  if (claim.origin !== 'real') return;
  const sources = claim.evidence.flatMap((passage) => {
    const side: Side = { value: then.value.raw, numericClaim: null, currency: null, unit: null, period: null, variant: null, region: null, conditions: [], cites: [passage.ref] };
    const result = observe(side, passage, { entity: then.entity, attribute: then.attribute, others, asOf: passage.retrievedAt, snapshots: true });
    if ('rejected' in result) return [];
    const source = observation(then.entity, then.attribute, result.reading, passage, 'source');
    // The stored source has to describe the same offer that the earlier answer stated.
    return comparability(then, source).blocking.some((reason) => !reason.startsWith('qualifier_unknown')) || source.offers.join() !== then.offers.join() ? [] : [source];
  });
  if (!sources.length) return;
  row.basis = 'evidence';
  const oldest = sources.map(({ retrievedAt }) => retrievedAt!).sort().at(-1)!;
  const newest = relevant.map(({ retrievedAt }) => retrievedAt!).sort().at(-1)!;
  const minutes = Math.round((Date.parse(newest) - Date.parse(oldest)) / 60_000);
  if (minutes >= 0) row.intervalMinutes = minutes;
  else row.reasons.push('retrieval_times_out_of_order');
  if (row.verdict !== 'changed') return;
  const dated = relevant.find(({ applicable, publishedAt }) => applicable.from && publishedAt && publishedAt >= oldest && publishedAt <= realNow &&
    applicable.from >= oldest.slice(0, applicable.from.length) && applicable.from <= realNow.slice(0, applicable.from.length));
  row.changeDate = dated?.applicable.from ?? null;
}

const phrase = ({ value, unit, period, variant, offers }: Observation) => [variant, value.bound === 'min' ? 'from' : value.bound === 'max' ? 'up to' : value.bound === 'approximate' ? 'about' : '',
  value.raw, unit && value.kind === 'money' ? 'per ' + unit : '', period && !['usage', 'one_time'].includes(period) ? 'per ' + period : period === 'one_time' ? 'one time' : '',
  offers.length ? '(' + offers.map((offer) => offer.replace('_', ' ')).join(', ') + ')' : ''].filter(Boolean).join(' ');

function describe(row: ComparisonRow, shown: readonly Observation[]): string {
  const now = unique(shown.map(phrase)).join(' and ');
  const then = row.then ? phrase(row.then) : '';
  const authored = shown.length > 0 && shown.every(({ provenance }) => provenance === 'sample');
  const current = authored ? 'the authored current observations' : 'the current sources I read';
  const opening = current[0].toUpperCase() + current.slice(1);
  const day = (iso: string | null | undefined) => iso?.slice(0, 10);
  switch (row.verdict) {
    case 'changed': {
      if (row.basis === 'claim_only') return `Differs from ${row.then!.provenance === 'sample' ? 'the sample answer' : 'my earlier answer'}: it said ${then}; ${current} say ${now}. ` + (authored ? 'Both are fictional.' : 'The earlier answer may have been wrong.');
      const gap = row.intervalMinutes !== null && row.intervalMinutes < 1440
        ? ` They were fetched ${row.intervalMinutes < 60 ? row.intervalMinutes + ' minutes' : Math.round(row.intervalMinutes / 60) + ' hours'} apart; this shows a difference between retrievals, not a dated change.` : '';
      return `Earlier sources said ${then}; sources fetched ${day(shown[0].retrievedAt)} say ${now}.` + gap + (row.changeDate ? ` A current source dates the change to ${row.changeDate}.` : '');
    }
    case 'unchanged': return row.basis === 'evidence' ? `The earlier sources and the current sources I read both say ${then}.` : `${opening} agree with ${row.then!.provenance === 'sample' ? 'the sample answer' : 'my earlier answer'}: ${then}.` + (authored ? '' : ' That does not show whether the earlier answer was right when I gave it.');
    case 'conflicting': return `${opening} disagree: ${now}. ${authored ? 'The sample answer' : 'I'} said ${then}.`;
    case 'incomparable': return `Not comparable: ${then} earlier, ${now} now.`;
    case 'new': return `No earlier record. ${opening} say ${now}.`;
    default: return row.now.length ? "I have no supported earlier value to compare with." : "I couldn't confirm this from current sources.";
  }
}
