// Runs the authored comparison cases and compares them with the committed record. Pass --write to regenerate it.
import { readFileSync, writeFileSync } from 'node:fs';
import { evaluate } from './comparison-cases.ts';

const path = 'eval/results/phase-5b-comparison.json';
const actual = JSON.stringify({
  note: 'Authored offline cases with a scripted stand-in for model output. No provider was called. The held-out cases have the same author as the engine, so they are not independent.',
  firstHeldOutRun: { note: 'Measured once, before any change made in response to it. Both misses were then fixed, so the current held-out score no longer measures unseen cases.',
    comparisons: { passed: 25, total: 26 }, relations: { passed: 11, total: 12 }, values: { passed: 12, total: 12 }, failed: ['H24', 'HR09'] },
  development: evaluate('development'), heldOut: evaluate('held-out'),
}, null, 1) + '\n';
if (process.argv.includes('--write')) writeFileSync(path, actual);
const { development, heldOut } = JSON.parse(actual) as { development: ReturnType<typeof evaluate>; heldOut: ReturnType<typeof evaluate> };
console.log(JSON.stringify({ development: development.summary, heldOut: heldOut.summary }));
const failed = [development, heldOut].flatMap((set) => [...set.comparisons, ...set.relations, ...set.values]).filter(({ problems }) => problems.length);
for (const { id, problems } of failed) console.error('FAIL ' + id + ' ' + problems.join('; '));
if (failed.length || readFileSync(path, 'utf8').replace(/\r\n/g, '\n') !== actual) {
  console.error('FAIL comparison results differ from the expectations or the committed record');
  process.exitCode = 1;
} else console.log('PASS comparison results match the committed record');
