// Checks which requests ask for a new check of earlier facts.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { migrate } from '../../server/src/db/migrate.ts';
import { DiagnosticDatabase } from '../../server/src/db/repo.ts';
import { namedIn, recheckIntent, recheckMemory } from '../../server/src/memory/recheck.ts';
import { namesIn } from '../../server/src/validate/claims.ts';
import { readItems } from '../../server/src/engine/reverify.ts';

test('the frozen memory questions split into recall and recheck', () => {
  const queries = JSON.parse(readFileSync(new URL('../../eval/fixtures/retrieval-queries.json', import.meta.url), 'utf8')) as { id: string; text: string }[];
  expect(queries.filter(({ text }) => recheckIntent(text)).map(({ id }) => id)).toEqual(['Q05', 'Q06', 'Q12', 'Q14', 'Q17', 'Q21', 'Q24', 'Q29', 'P06', 'P10']);
});

test('recheck questions find the frozen gold answers', () => {
  const load = <T>(name: string) => JSON.parse(readFileSync(new URL('../../eval/fixtures/' + name + '.json', import.meta.url), 'utf8')) as T;
  const db = new DiagnosticDatabase(':memory:');
  migrate(db);
  const conversation = db.prepare('INSERT INTO conversations VALUES (?,?,?,?,?,?)');
  const message = db.prepare(`INSERT INTO messages (id,conversation_id,workspace,role,content,status,origin,logical_at,recorded_at,tz,local_date,reply_to) VALUES (?,?,?,?,?,'complete',?,?,?,?,'',?)`);
  for (const ep of load<Record<'id' | 'workspace' | 'topic' | 'question' | 'answer' | 'logicalAt' | 'tz', string>[]>('corpus')) {
    const origin = ep.workspace === 'lab' ? 'sample' : 'real';
    conversation.run(ep.id, ep.workspace, ep.topic, origin, ep.logicalAt, ep.logicalAt);
    message.run(ep.id, ep.id, ep.workspace, 'user', ep.question, origin, ep.logicalAt, ep.logicalAt, ep.tz, null);
    message.run(ep.id + '-answer', ep.id, ep.workspace, 'assistant', ep.answer, origin, ep.logicalAt, ep.logicalAt, ep.tz, ep.id);
  }
  const results = load<{ id: string; text: string; workspace: 'live'; tz: string; now: string }[]>('retrieval-queries').flatMap(({ id, text, workspace, tz, now }) => {
    const recheck = recheckIntent(text);
    if (!recheck) return [];
    const memory = recheckMemory(db, { recheck, text, workspace, tz, now: new Date(now), conversationId: 'none', turnId: 'none', fakeMode: false });
    return [[id, memory.state, memory.episodes.map(({ messageId }) => messageId).join()]];
  });
  db.close();
  expect(results).toEqual([
    ['Q05', 'FOUND_WITH_BASELINE', 'C01,C12'], ['Q06', 'FOUND_WITH_BASELINE', 'C02'], ['Q12', 'FOUND_WITH_BASELINE', 'C04'], ['Q14', 'AMBIGUOUS', expect.stringMatching(/^(?=.*C02)(?=.*C05)/)],
    ['Q17', 'FOUND_WITH_BASELINE', 'C12,C01'], ['Q21', 'FOUND_WITH_BASELINE', 'C11'], ['Q24', 'FOUND_NO_BASELINE', 'C03'], ['Q29', 'FOUND_WITH_BASELINE', 'C12,C01,C11,C06,C02'],
    ['P06', 'FOUND_WITH_BASELINE', 'C16'], ['P10', 'FOUND_WITH_BASELINE', 'C19']]);
});

test.each(['Has anything changed since our earlier comparison?', 'Is the recommendation you gave me last Tuesday still valid?', 'Have the prices changed?',
  'Is the software version you mentioned still current?', 'Recheck the facts from our earlier discussion.', 'Is there anything new since our last chat?', 'Is Postgres still the best choice you recommended?'])('%s is a recheck', (text) => {
  expect(recheckIntent(text)).toBeDefined();
});
test.each(['Hello', "What's new?", 'What is the latest Node version?', 'What did you say had changed?', 'Did we discuss whether prices changed?', 'Are you still there?', 'Is it still raining?', 'Is Postgres still the best database for analytics?',
  'Explain B-trees', 'Compare Hostly and Zedbox'])('%s is not a recheck', (text) => {
  expect(recheckIntent(text)).toBeUndefined();
});

test('names in a request exclude question words, dates and common acronyms', () => {
  expect(namedIn('Has Hostly or Node.js changed since Tuesday? Is the CRM API still current?', namesIn)).toEqual(['Hostly', 'Node.js']);
});

test('model items are read from fenced or bare JSON, and short IDs become stored IDs', () => {
  const full = new Map([['H1.1', 'Habc.1']]);
  const item = { baselineRefs: ['[H1.1]'], then: { cites: ['H1.1'] }, nowObservations: [{ cites: ['E1.1'] }] };
  for (const text of [JSON.stringify([item]), '```json\n' + JSON.stringify({ elements: [item] }) + '\n```']) {
    expect(readItems(text, full)).toEqual({ failure: undefined, items: [{ baselineRefs: ['Habc.1'], then: { cites: ['Habc.1'] }, nowObservations: [{ cites: ['E1.1'] }] }] });
  }
  expect(readItems('{"note":"none"}', full)).toEqual({ failure: 'output_invalid', items: [] });
});
