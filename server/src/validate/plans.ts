// Finds which plan or edition a value belongs to, and whether a page is about one product. Shared by comparisons and research.
export const tier = 'Free|Hobby|Starter|Basic|Standard|Plus|Pro|Professional|Premium|Growth|Launch|Scale|Teams?|Business|Enterprise|Developer|Personal|Individual|Ultimate|Max|Mini|Lite|Ultra|Essentials?|Advanced|LTS|Nightly';
const planWord = '(?:plan|tier|edition)';
const run = (names: string) => `(?:${names})(?:\\s(?:${names}))*`;
const edge = '(?<![\\p{L}\\p{N}]|\\p{L}-)';
// "Pro" and "PRO" are names. "pro" is one only in "pro plan". "Pro+", "Pro-rated" and "Max 5x" are other things.
const end = `(?![\\p{L}\\p{N}+]|-(?!${planWord})\\p{L}|\\s?\\d+x\\b|\\s\\d{1,2}\\s(?:costs?|is|has|includes?|${planWord})\\b)`;
const upper = tier.toUpperCase();
const patterns = [new RegExp(edge + `(?:${run(tier)}|${run(upper)})` + end, 'gu'), new RegExp(edge + run(tier) + `(?=[\\s-]${planWord}s?\\b)`, 'giu'),
  new RegExp(`${edge}\\p{Lu}[\\p{L}\\p{N}]+(?=\\s${planWord}\\b)`, 'gu')];
const notPlan = new Set(['the', 'this', 'our', 'each', 'every', 'a', 'any', 'that', 'your', 'annual', 'monthly', 'yearly', 'paid', 'legacy', 'which', 'one', 'other', 'another', 'first', 'pricing', 'current', 'new']);
// "Everything in Pro", "cheaper than Pro" and "all Pro features" describe a plan by naming another one.
const comparedBefore = /\b(?:everything (?:in|from)|all of|than|unlike|compared (?:to|with)|vs\.?|versus|beyond|above|below|upgrad\w+ from|same as|as in|replaces|instead of|includes|all)\s+(?:the\s+)?$/i;
const comparedAfter = /^\s+(?:features|users|customers|benefits)\b/i;

export type PlanMention = { label: string; index: number; end: number };
const key = (label: string) => label.toLowerCase().split(/\s+/).map((word) => word.replace(/^(team|essential)s$/, '$1')).join(' ');
export const samePlan = (a: string, b: string) => key(a) === key(b);

/** Every plan that a text names as the subject of what it says. */
export function planMentions(text: string): PlanMention[] {
  const found = patterns.flatMap((pattern) => Array.from(text.matchAll(pattern), (match) => ({ label: match[0], index: match.index, end: match.index + match[0].length })))
    .filter(({ label, index, end: stop }) => !notPlan.has(label.toLowerCase()) && !comparedBefore.test(text.slice(0, index)) && !comparedAfter.test(text.slice(stop)))
    .sort((a, b) => a.index - b.index || b.end - a.end);
  return found.filter((one, index) => !found.slice(0, index).some((other) => other.end > one.index));
}

const joint = /^\s*(?:,\s*(?:and|or)?|and|or|&|\/)\s*(?:the\s+)?$/i;
/**
 * The plans that a value belongs to. Empty when the text names no plan for it, and "unclear" when the layout does not say
 * which plan is meant, such as prices written above the plan names. `same` holds the positions of all values of that kind.
 */
export function planOwners(text: string, at: { index: number; end: number }, clause: { from: number; to: number }, same: readonly { index: number; raw: string }[]): string[] | 'unclear' {
  const all = planMentions(text);
  const local = all.filter(({ index, end: stop }) => index >= clause.from && stop <= clause.to);
  const owner = local.findLast(({ end: stop }) => stop <= at.index) ?? local.find(({ index }) => index >= at.end) ?? all.findLast(({ end: stop }) => stop <= at.index);
  if (!owner) return [];
  const scope = local.includes(owner) ? { from: clause.from, to: clause.to, plans: local } : { from: 0, to: text.length, plans: all };
  const several = scope.plans.some(({ label }) => !samePlan(label, owner.label));
  const values = same.filter(({ index }) => index >= scope.from && index < scope.to);
  if (several && values.some(({ index }) => index < scope.plans[0].index)) return 'unclear';
  const owners = [owner.label];
  for (let i = all.indexOf(owner); i > 0 && joint.test(text.slice(all[i - 1].end, all[i].index)); i--) owners.push(all[i - 1].label);
  // "Pro and Team cost $25 and $99" does not say which is which.
  if (owners.length > 1 && new Set(same.map(({ raw }) => raw)).size > 1) return 'unclear';
  return owners;
}

const isPlan = new RegExp(`^(?:${tier})$`, 'i');
/** "Acme Pro" is the Pro plan of Acme. A name that is no common plan word counts only if either text calls it a plan. */
export function splitPlan(entity: string, text: string): { product: string; plan: string } | undefined {
  const words = entity.trim().split(/\s+/);
  const called = words.length > 2 && new RegExp(`^${planWord}$`, 'i').test(words.at(-1)!);
  if (called) words.pop();
  let first = words.length;
  while (first > 1 && isPlan.test(words[first - 1])) first--;
  if (first === words.length && words.length > 1 && /^\p{Lu}/u.test(words.at(-1)!) &&
    (called || planMentions(text).some(({ label }) => samePlan(label, words.at(-1)!)))) first--;
  return first < words.length ? { product: words.slice(0, first).join(' '), plan: words.slice(first).join(' ') } : undefined;
}

// Words that may follow a product name in a title without making it another product.
const siteWord = /^(?:pricing|prices?|plans?|costs?|fees?|billing|subscriptions?|docs|documentation|blog|help|support|center|knowledge|faqs?|website|official|limits?|quotas?|features?|reviews?|explained|guide|overview|storage|specs?|specifications?|releases?|changelog|homepage|home|and|for|is|in|on|to|now|how|what|per)$/i;
const otherProduct = /\b(?:vs|versus|compar\w*|alternatives?|competitors?|best|top)\b/i;
const joiner = '(?:for|with|and|&|\\+|on|via|by|or|to|from|into|,)';

/** Whether a text names this product itself, not a longer name, another product for it, or a list of products. */
export function namesProduct(text: string, product: string, plan: string, title: boolean): boolean {
  if (title && otherProduct.test(text)) return false;
  const name = product.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
  const address = title && /^(?:https?:\/\/)?(?:[\w-]+\.)+[a-z]{2,}(?:[/?#]\S*)?$/i.test(text.trim());
  // An address shows the product only through its site name. A path can mention anything.
  if (address) return new RegExp(`^(?:https?:\\/\\/)?(?:[\\w-]+\\.)*${name}\\.[a-z]{2,}(?:\\.[a-z]{2})?(?:[/?#]|$)`, 'i').test(text.trim());
  return Array.from(text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}]|\\p{L}-)${name}(?![\\p{L}\\p{N}]|\\.\\d|-\\p{L})`, 'giu'))).some((match) => {
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length);
    const next = /^\s+([\p{L}\p{N}]+)/u.exec(after)?.[1] ?? '';
    if (/^\d/.test(next) ? !/^(?:19|20)\d{2}$/.test(next) : /^\p{Lu}/u.test(next) && !siteWord.test(next) && !isPlan.test(next)) return false;
    if (!title) return true;
    // "Acme Team pricing" is not a page about Acme Pro.
    if (isPlan.test(next) && !planMentions(text).some(({ label }) => samePlan(label, plan))) return false;
    const partner = [new RegExp(`(\\p{Lu}[\\p{L}\\p{N}]*)\\s*${joiner}\\s+(?:the\\s+)?$`, 'u').exec(before)?.[1], new RegExp(`^\\s*(?:and|&|\\+|or|,)\\s+(\\p{Lu}[\\p{L}\\p{N}]*)`, 'u').exec(after)?.[1]];
    return partner.every((word) => !word || siteWord.test(word) || isPlan.test(word));
  });
}

/** "Acme Pro and Team pricing" does not say which plan a passage without a plan name is about. */
export const severalPlans = (title: string) => { const [first, ...rest] = planMentions(title); return rest.some(({ label }) => !samePlan(label, first.label)); };

/** A heading that names one plan, such as "Pro", "Acme Pro" or "Orbit plan". */
export const planHeading = new RegExp(`^(?:(?:\\p{Lu}[\\p{L}\\p{N}]*\\s){0,2}${run(tier)}(?:\\s${planWord})?|(?:\\p{Lu}[\\p{L}\\p{N}]*\\s){1,3}${planWord})$`, 'u');
