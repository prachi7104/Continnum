// Measures recall, precision, false memories and latency on the Phase 6B paraphrase set.
// Usage: evaluate-paraphrase.ts [new-output.json]. An existing file is never overwritten.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import { migrate } from '../server/src/db/migrate.ts';
import * as memory from '../server/src/memory/retrieve.ts';
import { general } from '../server/src/memory/synonyms.ts';

const path = 'eval/paraphrase/cases.json';
const bytes = readFileSync(path);
type Case = { id: string; set: string; text: string; required: string[] };
const data = JSON.parse(bytes.toString()) as { now: string; episodes: { id: string; question: string; answer: string }[]; cases: Case[] };
const db = new DatabaseSync(':memory:');
migrate(db);
data.episodes.forEach(({ id, question, answer }, index) => {
  const at = new Date(Date.parse(data.now) - (index + 2) * 86_400_000).toISOString();
  db.prepare('INSERT INTO conversations VALUES (?,?,?,?,?,?)').run(id, 'live', question, 'real', at, at);
  const add = db.prepare(`INSERT INTO messages (id,conversation_id,workspace,role,content,status,origin,logical_at,recorded_at,tz,local_date,reply_to)
    VALUES (?,?,'live',?,?,'complete','real',?,?,'UTC',?,?)`);
  add.run(id, id, 'user', question, at, at, at.slice(0, 10), null);
  add.run(id + '-answer', id, 'assistant', answer, at, at, at.slice(0, 10), id);
});

function measure(vocabulary: memory.MemoryInput['vocabulary']) {
  const cases = data.cases.map(({ id, set, text, required }) => {
    const times: number[] = [];
    let result!: memory.Memory;
    for (let i = 0; i < 21; i++) {
      const start = performance.now();
      result = memory.retrieve(db, { text, now: new Date(data.now), tz: 'UTC', workspace: 'live', conversationId: 'none', turnId: 'none', fakeMode: false, vocabulary });
      times.push(performance.now() - start);
    }
    const found = result.state.startsWith('FOUND') ? result.episodes.map(({ messageId }) => messageId) : [];
    return { id, set, state: result.state, required, found, ms: Number(times.sort((a, b) => a - b)[10].toFixed(2)) };
  });
  const score = (part: typeof cases) => {
    const wanted = part.filter(({ required }) => required.length);
    const hits = wanted.filter(({ required, found }) => required.every((id) => found.includes(id))).length;
    const shown = part.flatMap(({ required, found }) => found.map((id) => required.includes(id)));
    return { recalled: hits + '/' + wanted.length, precision: shown.length ? Number((shown.filter(Boolean).length / shown.length).toFixed(3)) : null,
      // Any unrelated episode is a false memory, whether or not the right one was found too.
      falseMemories: shown.filter((right) => !right).length, distractors: part.length - wanted.length };
  };
  return { development: score(cases.filter(({ set }) => set === 'development')), heldOut: score(cases.filter(({ set }) => set === 'held-out')), all: score(cases),
    medianMs: cases.map(({ ms }) => ms).sort((a, b) => a - b)[Math.floor(cases.length / 2)], cases };
}
// The aliases that shipped before Phase 6B were measured on the unchanged code, in eval/results/phase-6b-paraphrase-baseline.json.
const vocabularies = { withoutSynonyms: new Map<string, string[]>(), generalSynonyms: general };
const variants = Object.fromEntries(Object.entries(vocabularies).map(([name, words]) => [name, measure(words)]));
const report = { fixtureSha256: createHash('sha256').update(bytes).digest('hex'), variants };
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(report, null, 1) + '\n', { flag: 'wx' });
for (const [name, { cases, ...summary }] of Object.entries(variants)) {
  console.log(name, JSON.stringify(summary));
  console.log('  missed', cases.filter(({ required, found }) => required.some((id) => !found.includes(id))).map(({ id }) => id).join(' '), '| wrong', cases.filter(({ required, found }) => found.some((id) => !required.includes(id))).map(({ id, found }) => id + ':' + found).join(' '));
}
