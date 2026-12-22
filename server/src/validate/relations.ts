// Reads direction and polarity from a few sentence patterns. It is not general semantic entailment: anything else stays unknown.
import { canonical, textTokens } from './values.ts';

export type Predicate = 'acquire' | 'own' | 'depend' | 'greater' | 'precede' | 'include' | 'available';
export type Statement = { predicate: Predicate; subject: string; object: string; dimension: string; negated: boolean; asserted: boolean };

const uncertain = /\b(?:will|would|may|might|could|plans? to|planned|intends?|expected|proposed|considering|rumou?red|reportedly|agreed|talks|denie[sd]|if|unless|former(?:ly)?|previously)\b/;
const scaleWords: Record<string, [string, boolean]> = {
  faster: ['speed', true], slower: ['speed', false], cheaper: ['price', false], pricier: ['price', true], 'more expensive': ['price', true], 'less expensive': ['price', false],
  larger: ['size', true], bigger: ['size', true], smaller: ['size', false], greater: ['amount', true], higher: ['amount', true], more: ['amount', true],
  lower: ['amount', false], less: ['amount', false], fewer: ['amount', false], newer: ['age', false], older: ['age', true],
  heavier: ['weight', true], lighter: ['weight', false], longer: ['length', true], shorter: ['length', false] };
const scale = Object.keys(scaleWords).sort((a, b) => b.length - a.length).join('|');
const NOT = '(?:(NOT) )?';
const be = '(?:is|are|was|were|has been|have been|had been)';
type Shape = [RegExp, Predicate, 'forward' | 'reverse', negative?: boolean];
const shapes: Shape[] = [
  [new RegExp(`^(.+?) ${be} ${NOT}(?:acquired|bought|purchased|taken over) by (.+)$`), 'acquire', 'reverse'],
  [new RegExp(`^(.+?)'s? (?:acquisition|purchase) of (.+)$`), 'acquire', 'forward'],
  [new RegExp(`^(?:[Tt]he )?(?:acquisition|purchase) of (.+?) by (.+)$`), 'acquire', 'reverse'],
  [new RegExp(`^(.+?) (?:has |have |had )?${NOT}(?:acquired?|acquires|bought|buys?|purchased?|took over) (.+)$`), 'acquire', 'forward'],
  [new RegExp(`^(.+?) ${be} ${NOT}(?:owned by|an? (?:\\w+[- ])?subsidiary of) (.+)$`), 'own', 'reverse'],
  [new RegExp(`^(?:[Tt]he )?(?:parent company|parent|owner) of (.+?) ${be} ${NOT}(.+)$`), 'own', 'reverse'],
  [new RegExp(`^(.+?) ${be} ${NOT}(?:the |a )?(?:parent company|parent|owner) of (.+)$`), 'own', 'forward'],
  [new RegExp(`^(.+?) ${NOT}owns? (.+)$`), 'own', 'forward'],
  [new RegExp(`^(.+?) ${be} ${NOT}(?:required|needed) by (.+)$`), 'depend', 'reverse'],
  [new RegExp(`^(.+?) ${NOT}(?:depends? on|relies on|rely on|requires?|needs?) (.+)$`), 'depend', 'forward'],
  [new RegExp(`^(.+?) ${be} ${NOT}included (?:in|with) (.+)$`), 'include', 'reverse'],
  [new RegExp(`^(.+?) ${be} ${NOT}excluded from (.+)$`), 'include', 'reverse', true],
  [new RegExp(`^(.+?) ${NOT}(?:excludes?|lacks?) (.+)$`), 'include', 'forward', true],
  [new RegExp(`^(.+?) ${NOT}includes? (.+)$`), 'include', 'forward'],
  [new RegExp(`^(.+?) ${be} ${NOT}available (?:in|on|for|with) (.+)$`), 'available', 'forward'],
  [new RegExp(`^(.+?) ${be} ${NOT}unavailable (?:in|on|for|with) (.+)$`), 'available', 'forward', true],
  [new RegExp(`^(.+?) (?:${be} )?${NOT}(?:released |launched |published |founded |came |shipped )?before (.+)$`), 'precede', 'forward'],
  [new RegExp(`^(.+?) (?:${be} )?${NOT}(?:released |launched |published |founded |came |shipped )?after (.+)$`), 'precede', 'reverse'],
];

// Marks every supported form of negation the same way.
const mark = (text: string) => canonical(text).replace(/\b(?:did|does|do)(?: not|n't)\b|\bnever\b/gi, 'NOT')
  .replace(/\b(is|are|was|were|has|have|had)(?:n't| not| no longer)\b/gi, '$1 NOT').replace(/\bno longer\b/gi, 'NOT')
  .replace(/\b(has|have|had) NOT been\b/gi, '$1 been NOT');
const party = (text: string) => textTokens(text.replace(/\s(?:in|on|for|from|during|last|this|closed|was|is|since|by|at|as|to|with|because)\b.*$/i, ''))
  .filter((word) => !['plan', 'tier', 'version', 'company'].includes(word)).join(' ');
const versionParty = (text: string) => /\bversion\b/i.test(text) ? 'version ' + party(text) : party(text);

export function statements(source: string): Statement[] {
  return mark(source).split(/[.!?](?:\s|$)|;|\n|, (?:and|but|while|whereas) |\s(?:but|while|whereas)\s/).flatMap((part): Statement[] => {
    const text = part.trim().replace(/^(?:In|On|Since|As of|During) [^,]{1,30}, /, '');
    if (!text) return [];
    const asserted = !uncertain.test(text);
    const order = new RegExp(`^(.+?) (?:${be}|costs?|has|have|runs?)? ?${NOT}(${scale})(?: \\w+)? than (.+)$`).exec(text);
    if (order) {
      const [dimension, up] = scaleWords[order[3]];
      const [subject, object] = [party(order[1]), party(order[4])];
      return [{ predicate: 'greater', subject: up ? subject : object, object: up ? object : subject, dimension, negated: Boolean(order[2]), asserted }];
    }
    for (const [pattern, predicate, direction, negative] of shapes) {
      const match = pattern.exec(text);
      if (!match) continue;
      const parts = match.slice(1).filter((value) => value !== undefined && value !== 'NOT');
      const negated = match.includes('NOT') !== Boolean(negative);
      // "Pro includes SSO, backups and logs" states one relation for each part.
      const objects = predicate === 'include' && direction === 'forward' ? parts[1].split(/, (?:and )?| and /) : [parts[1]];
      return objects.map((object) => {
        const [left, right] = predicate === 'precede' ? [versionParty(parts[0]), versionParty(object)] : [party(parts[0]), party(object)];
        return { predicate, subject: direction === 'forward' ? left : right, object: direction === 'forward' ? right : left, dimension: '', negated, asserted };
      });
    }
    return [];
  }).filter(({ subject, object }) => subject && object);
}

const reversible = new Set<Predicate>(['acquire', 'own', 'depend', 'greater', 'precede']);
export type Agreement = 'supported' | 'contradicted' | 'unknown';

export function relationAgreement(claims: readonly Statement[], evidence: string): Agreement {
  const known = statements(evidence);
  const results = claims.map((claim): Agreement => {
    let result: Agreement = 'unknown';
    for (const other of known) {
      if (!claim.asserted || !other.asserted || other.predicate !== claim.predicate || other.dimension !== claim.dimension) continue;
      if (other.subject === claim.subject && other.object === claim.object) {
        if (other.negated === claim.negated) return 'supported';
        result = 'contradicted';
      } else if (reversible.has(claim.predicate) && other.subject === claim.object && other.object === claim.subject && !other.negated && !claim.negated) {
        result = 'contradicted';
      }
    }
    return result;
  });
  if (results.includes('contradicted')) return 'contradicted';
  return results.length && results.every((result) => result === 'supported') ? 'supported' : 'unknown';
}
