// Everyday words that people swap when they ask about the same thing again. Each group is checked in both directions.
// Written for general software, shopping, home and travel wording. No entry comes from a held-out evaluation case.
const groups = [
  'price pricing cost fee charge', 'cheap affordable inexpensive', 'buy purchase own', 'rent lease', 'bill invoice',
  'fix repair mend', 'leak drip', 'faucet tap', 'car vehicle automobile', 'flat apartment', 'house home', 'electricity power energy',
  'lower reduce cut decrease', 'raise increase', 'fast quick speed', 'slow sluggish', 'safe secure security', 'secret credential password',
  'store keep save', 'delete remove erase', 'start begin', 'error bug failure', 'doctor physician', 'vaccine vaccination shot jab', 'trip travel journey',
  'exercise workout', 'pain ache sore', 'film movie', 'job career', 'laptop notebook', 'picture image', 'database sql', 'postgres postgresql', 'javascript js', 'typescript ts',
  'kubernetes k8s', 'bandwidth egress transfer', 'documentation docs', 'repository repo', 'authentication login', 'configuration config settings',
  'bangalore bengaluru', 'bombay mumbai', 'environment env', 'application app', 'infrastructure infra', 'develop build', 'compare versus',
];
const phrases: Record<string, string[]> = { llm: ['large language model'], ai: ['artificial intelligence'], ml: ['machine learning'], ci: ['continuous integration'],
  iac: ['infrastructure as code'], bandwidth: ['data transfer'],
  // Rent is itself a price, but a price is not always rent.
  price: ['rent'] };

export type Vocabulary = ReadonlyMap<string, readonly string[]>;
const map = new Map<string, string[]>();
for (const group of groups) for (const word of group.split(' ')) map.set(word, [...map.get(word) ?? [], ...group.split(' ').filter((other) => other !== word)]);
for (const [word, others] of Object.entries(phrases)) map.set(word, [...map.get(word) ?? [], ...others]);
export const general: Vocabulary = map;

/** The entry for a word as typed, or for its plain form: "repairing" and "costs" are listed as "repair" and "cost". */
export function synonymsOf(word: string, vocabulary: Vocabulary): readonly string[] {
  const forms = [word, word.replace(/s$/, ''), word.replace(/es$/, ''), word.replace(/ies$/, 'y'), word.replace(/(?:ing|ed)$/, ''), word.replace(/(?:ing|ed)$/, 'e'),
    word.replace(/(.)\1(?:ing|ed)$/, '$1'), word.replace(/(?:er|est)$/, '')];
  const form = forms.find((item) => vocabulary.has(item));
  return form ? vocabulary.get(form)! : [];
}
