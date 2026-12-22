// Loads and validates the authored demonstration history for Timeline Lab.
import { readFile } from 'node:fs/promises';
import { z } from 'zod';

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).transform((value) => value + ':00');
const sampleSchema = z.object({
  notice: z.string().min(1),
  clock: z.object({ date: z.iso.date(), time }),
  episodes: z.array(z.object({
    date: z.iso.date(), time, title: z.string().min(1), question: z.string().min(1), answer: z.string().min(1),
  })).min(6),
}).refine(({ clock, episodes }) => episodes.every((episode) => episode.date < clock.date), 'Every sample must precede the sample clock');
export type LabSample = z.infer<typeof sampleSchema>;

export async function readLabSample(): Promise<LabSample> {
  return sampleSchema.parse(JSON.parse(await readFile(new URL('../../../fixtures/lab-sample.json', import.meta.url), 'utf8')));
}
