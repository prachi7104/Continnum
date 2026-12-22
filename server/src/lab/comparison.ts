// Loads authored current observations for the sample history, so a sample recheck needs no key and no network.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { comparisonItemSchema, type Side } from '../../../shared/comparison.ts';
import type { HistoricalAnswer } from '../validate/claims.ts';

const observed = z.object({ value: z.string(), cites: z.array(z.string()).min(1) });
const topicSchema = z.object({
  notice: z.string().min(1),
  topics: z.array(z.object({
    question: z.string(),
    sources: z.array(z.object({ ref: z.string().regex(/^S[1-9]\d*$/), title: z.string(), entity: z.string(), sentences: z.array(z.string()).min(1) })),
    // Stand in for a model's proposals. The comparison engine checks them like any others.
    items: z.array(z.object({ entity: z.string(), attribute: z.string(), statement: z.number().int().positive(), then: z.string().nullable(), now: z.array(observed) })),
  })),
});
const side = ({ value, cites }: z.infer<typeof observed>): Side => ({ value, cites, numericClaim: null, currency: null, unit: null, period: null, variant: null, region: null, conditions: [] });

export async function sampleComparison(answers: readonly HistoricalAnswer[]) {
  const { topics } = topicSchema.parse(JSON.parse(await readFile(new URL('../../../fixtures/lab-comparison.json', import.meta.url), 'utf8')));
  const chosen = answers.flatMap((answer) => topics.filter(({ question }) => question === answer.question).map((topic) => ({ topic, answer })));
  return {
    found: chosen.length > 0,
    evidence: chosen.flatMap(({ topic }) => topic.sources.map((source) => ({ ...source, retrievedAt: null, publishedAt: null, origin: 'sample' as const }))),
    sampleSources: chosen.flatMap(({ topic }) => topic.sources.map(({ ref, title, sentences }) => ({ ref, title, sentences }))),
    items: chosen.flatMap(({ topic, answer }) => topic.items.map(({ entity, attribute, statement, then, now }) => {
      const ref = 'H' + answer.messageId + '.' + statement;
      return comparisonItemSchema.parse({ entity, attribute, baselineRefs: [ref], then: then === null ? null : side({ value: then, cites: [ref] }), nowObservations: now.map(side), modelVerdict: 'unverified', note: '' });
    })),
  };
}
