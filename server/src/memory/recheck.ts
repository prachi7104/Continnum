// Recognises requests to recheck earlier facts and finds the one earlier answer they mean.
import type { DatabaseSync } from 'node:sqlite';
import { localDate } from '../clock.ts';
import { resolve } from '../temporal/resolve.ts';
import { checkableBaseline, eligibleEpisodes, groups, lexical, moreLimit, nearestDays, retrieve, singleReferent, terms, type Episode, type Memory, type MemoryInput } from './retrieve.ts';

export type Recheck = { explicit: boolean; askedForNew: boolean; advice: boolean };
const cue = new RegExp([
  /\bre-?(?:check|verify|validate|confirm)\b|\bdouble[- ]check\b|\bcheck again\b/,
  /\b(?:has|have|had)\b[^?.!]*\bchanged\b|\bwhat(?:'s| has)? changed\b|\bchanged since\b|\bany changes\b/,
  /\bstill\b[^?.!]*\b(?:valid|correct|right|true|accurate|current|holds?|appl(?:y|ies)|the same|up[- ]to[- ]date|stands?)\b/,
  /\bno longer\b|\bout of date\b|\boutdated\b|\bup[- ]to[- ]date\b/,
].map(({ source }) => source).join('|'), 'i');
// "Is React still the best?" is an opinion about today unless it points back to an earlier answer.
const pointedCue = /\bstill\b[^?.!]*\b(?:recommend(?:ed)?|the latest|the best)\b/i;
const newCue = /\b(?:any(?:thing)?|something|what(?:'s| is)) (?:new|different)\b/i;
const reference = new RegExp([
  /\byou (?:have )?(?:said|told|gave|mentioned|recommended|suggested|found|looked up|compared|listed|quoted|cited)\b/,
  /\b(?:your|our) (?:[\w'-]+ ){0,4}(?:answers?|comparisons?|discussions?|conversations?|chats?|recommendations?|advice|suggestions?)\b/,
  /\b(?:earlier|previous|previously|last time|that answer|those)\b|\bwe (?:discussed|talked|shortlisted|compared|looked|spoke|chatted)\b|\bsince (?:our|we|you|then)\b|\bi asked\b/,
].map(({ source }) => source).join('|'), 'i');
// "What did you say had changed?" asks for the earlier answer, not for a new check.
const recallQuestion = /\b(?:did|have) (?:i|we|you)\b.*\b(?:ask(?:ed)?|discuss(?:ed)?|talk(?:ed)?|say|said|tell|told|mention(?:ed)?|conclude[d]?)\b|^\s*(?:remind me|summari[sz]e)\b/i;
const clauses = (text: string) => text.split(/[;,?!]|\.(?=\s|$)|\s(?:and|but)\s/i).filter((part) => part.trim());

export function recheckIntent(text: string): Recheck | undefined {
  const rest = clauses(text).filter((part) => !recallQuestion.test(part)).join(' ; ');
  const explicit = reference.test(text);
  const askedForNew = newCue.test(rest);
  if (!cue.test(rest) && !((askedForNew || pointedCue.test(rest)) && explicit)) return undefined;
  return { explicit, askedForNew, advice: /\b(?:recommend\w*|advice|suggest\w*|valid)\b/i.test(text) };
}

// Words that say what kind of fact to recheck, not which conversation it came from.
const kinds = new Set(('price prices pricing cost costs fee fees plan plans version versions software release releases current latest recommendation recommend recommended advice ' +
  'suggestion suggested gave given fact facts claim claims statement information info details recheck verify validate confirm check update updated updates accurate true hold holds stand stands ' +
  'apply applies new different outdated date product products limit limits spoke chat chats anything best yet no any ' +
  'number numbers figure figures value values stuff thing things data re reverify revalidate reconfirm double verified checked please kindly quick quickly sure').split(' '));
export const topicWords = (text: string) => terms(text).filter((word) => !kinds.has(word));
const attribute: [RegExp, RegExp][] = [
  [/\b(?:pric\w*|costs?|fees?)\b/i, /[$€£₹¥]\s?\d|\b(?:USD|EUR|GBP|INR)\b/], [/\bversions?\b|\breleases?\b/i, /\bversions?\b|\bv?\d+\.\d+/i],
];

/** Answers that restate or compare earlier ones. Using them as a baseline would count one observation twice. */
export const derivedAnswer = `(EXISTS (SELECT 1 FROM comparisons c WHERE c.message_id=a.id)
  OR (json_extract(a.stats_json, '$.memory') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM evidence e WHERE e.message_id=a.id)))`;

export function recheckMemory(db: DatabaseSync, input: MemoryInput & { recheck: Recheck }): Memory {
  const output: Memory = { state: 'NOT_REQUESTED', episodes: [], intervals: [], usedAlternate: false, nearest: [], topics: [], searched: 0, truncated: false, synthesize: false };
  const found = (episodes: Episode[]) => {
    output.truncated = episodes.length > 6;
    output.episodes = episodes.slice(0, 6);
    output.more = episodes.slice(6, 6 + moreLimit);
    output.state = output.episodes.some(checkableBaseline) ? 'FOUND_WITH_BASELINE' : 'FOUND_NO_BASELINE';
    return output;
  };
  // One option per conversation, newest first.
  const choose = (episodes: Episode[]) => {
    const options = episodes.filter((ep, index) => episodes.findIndex((other) => other.conversationId === ep.conversationId) === index);
    if (options.length < 2) return found(episodes);
    output.episodes = options.slice(0, 4);
    output.more = options.slice(4, 4 + moreLimit);
    output.state = 'AMBIGUOUS';
    return output;
  };
  try {
    if (input.pinnedEpisodeId) return retrieve(db, input);
    const date = resolve(input.text, input.now, input.tz);
    const words = topicWords(date.rest);
    const explicit = input.recheck.explicit || !words.length;
    const derived = new Set(db.prepare(`SELECT a.id FROM messages a WHERE a.workspace=? AND a.role='assistant' AND ` + derivedAnswer).all(input.workspace).map((row) => String(row.id)));
    const original = (episodes: Episode[]) => episodes.filter((ep) => !ep.answerId || !derived.has(ep.answerId));
    const everything = eligibleEpisodes(db, input);
    let raw = everything;
    let scoped = date.intervals.length > 0;
    if (scoped || date.flags.includes('future')) {
      output.intervals = date.intervals;
      raw = scoped ? eligibleEpisodes(db, input, date.intervals) : [];
      if (!raw.length && date.alternates.length) {
        output.usedAlternate = true;
        output.intervals = date.alternates;
        raw = eligibleEpisodes(db, input, date.alternates);
      }
      if (!raw.length && explicit) {
        output.nearest = nearestDays(db, input, output.intervals[0]?.localStart);
        return { ...output, state: 'EMPTY_RANGE' };
      }
    }
    const missing = () => {
      if (!explicit) return { ...output, state: 'NOT_REQUESTED' as const, intervals: [], usedAlternate: false };
      output.topics = [...new Set(original(raw).map((ep) => ep.title))].slice(0, 4);
      return { ...output, state: 'NO_CONFIDENT_MATCH' as const };
    };
    const kind = attribute.find(([asked]) => asked.test(input.text))?.[1];
    // Prefer answers that state the kind of fact in question, then any checkable answer, then whatever exists.
    const narrow = (episodes: Episode[]) => {
      const facts = episodes.filter(checkableBaseline);
      const matching = kind ? facts.filter((ep) => kind.test(ep.answer!)) : [];
      return matching.length ? matching : facts.length ? facts : episodes;
    };
    let pool = original(raw);
    if (scoped && /\bsince\b/i.test(input.text)) {
      // "Changed since 3 November" means the conversation from that day, not every later one.
      const sameDay = pool.filter((ep) => localDate(new Date(ep.logicalAt), input.tz) === output.intervals[0].localStart);
      if (sameDay.length) pool = sameDay;
    }
    output.searched = pool.length;

    if (words.length) {
      const search = (wanted: string[]) => {
        // A chat without facts still counts here, because leaving it out would hide a real choice from the user.
        const ofKind = kind ? pool.filter((ep) => checkableBaseline(ep) && kind.test(ep.answer!)) : [];
        const ranked = lexical(db, ofKind, wanted, scoped);
        return ranked.length ? ranked : lexical(db, pool, wanted, scoped);
      };
      let ranked = search(words);
      if (!ranked.length && scoped && !explicit) {
        // "Has Hostly changed since March?" may name a date without meaning a conversation from it.
        pool = original(everything);
        scoped = false;
        output.intervals = [];
        ranked = search(words);
      }
      if (!ranked.length && explicit) {
        // A second clause can name something new, so the clause that points back decides which conversation is meant.
        const pointing = topicWords(clauses(date.rest).filter((part) => reference.test(part)).join(' '));
        if (pointing.length && pointing.length < words.length) ranked = search(pointing);
      }
      if (!ranked.length) return missing();
      const arranged = groups(ranked, scoped);
      const here = !scoped && arranged.find((group) => group[0].episode.conversationId === input.conversationId);
      if (here) return found(narrow(here.map(({ episode }) => episode)));
      if (arranged[0][0].terms.size === arranged[1]?.[0].terms.size) return choose(arranged.map((group) => group[0].episode));
      return found(narrow(arranged[0].map(({ episode }) => episode)));
    }

    if (!pool.length && !everything.length) return missing();
    if (scoped) return !pool.length ? missing() : singleReferent.test(input.text) ? choose(narrow(pool)) : found(narrow(pool));
    const here = pool.filter((ep) => ep.conversationId === input.conversationId && ep.status === 'complete');
    if (here.some(checkableBaseline)) return found(/\b(?:everything|all|facts|discussion|conversation|chat)\b/i.test(input.text) ? narrow(here) : narrow(here).slice(0, 1));
    // Rechecking a comparison again returns to the answers it was made from.
    const last = everything.find((ep) => ep.conversationId === input.conversationId && ep.answerId && derived.has(ep.answerId));
    const saved = last && db.prepare('SELECT baseline_message_ids AS ids FROM comparisons WHERE message_id=?').get(last.answerId);
    if (saved) {
      const ids = JSON.parse(String(saved.ids)) as string[];
      const again = pool.filter((ep) => ids.includes(ep.answerId!));
      if (again.length) return found(again);
    }
    if (/\b(?:previous|earlier|past) (?:recommendations|answers|suggestions)\b/i.test(input.text)) {
      output.scanLimit = 5;
      const recent = pool.filter((ep) => checkableBaseline(ep) && input.now.getTime() - Date.parse(ep.logicalAt) <= 30 * 86_400_000);
      return recent.length ? found(recent.slice(0, output.scanLimit)) : missing();
    }
    if (date.flags.includes('sinceLast')) {
      const completed = pool.filter((ep) => ep.status === 'complete');
      const newest = completed[0];
      if (!newest) return missing();
      const subject = new Set(terms(newest.question));
      const related = (ep: Episode) => terms(ep.question).some((word) => subject.has(word));
      const nearby = completed.filter((ep) => ep.conversationId !== newest.conversationId && Date.parse(newest.logicalAt) - Date.parse(ep.logicalAt) <= 86_400_000);
      const unrelated = nearby.find((ep) => !related(ep));
      return unrelated ? choose([newest, unrelated])
        : found([newest, ...nearby.filter((ep) => localDate(new Date(ep.logicalAt), input.tz) === localDate(new Date(newest.logicalAt), input.tz))]);
    }
    let options = narrow(pool);
    if (/\bcompar/i.test(input.text)) {
      const compared = options.filter((ep) => /\bcompar|\bvs\b|\bversus\b/i.test(ep.question + ' ' + ep.title));
      if (compared.length) options = compared;
    }
    return options.length ? choose(options) : missing();
  } catch {
    return { ...output, state: 'ERROR', episodes: [] };
  }
}

const asked = new Set(('Has Have Had Is Are Was Were Did Does Do Can Could Would Should Please Recheck Re-check Reverify Verify Check Double What Which Who How Why When Where I My Your You We Our ' +
  'Tell Also Anything Everything Compare Selected Any Now Yes No Ok Okay Thanks Hi Hello Hey January February March April May June July August September October November December ' +
  'Monday Tuesday Wednesday Thursday Friday Saturday Sunday').split(' '));
const notNames = /^(?:CRM|API|AI|LLM|SaaS|SSO|USD|EUR|GBP|INR|GB|TB|MB|US|USA|UK|EU|CEO|CTO|LTS|OK|PDF|SQL|URL|FAQ|GPU|CPU|RAM|SSD|VM|OS|PC|TV|Q[1-4])$/;
/** Product and company names in the request. Lower-case names are not recognised. */
export function namedIn(text: string, find: (text: string) => string[]) {
  const plain = text.replace(/(?<![\p{L}\p{N}-])\p{Lu}[\p{L}-]*(?![\p{L}\p{N}-])/gu, (word) => asked.has(word) ? word.toLowerCase() : word);
  return [...new Set(find(plain))].filter((name) => !name.split(' ').every((word) => notNames.test(word)));
}
