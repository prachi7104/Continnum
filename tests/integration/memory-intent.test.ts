// Checks which questions reach memory, and that no equally good match is hidden.
import { expect, test } from 'vitest';
import { migrate } from '../../server/src/db/migrate.ts';
import { DiagnosticDatabase } from '../../server/src/db/repo.ts';
import { recheckIntent, topicWords } from '../../server/src/memory/recheck.ts';
import { recallText, memoryView } from '../../server/src/memory/render.ts';
import { retrieve } from '../../server/src/memory/retrieve.ts';

const now = new Date('2026-12-16T04:30:00.000Z');
function world(entries: [conversation: string, question: string, answer: string][]) {
  const db = new DiagnosticDatabase(':memory:');
  migrate(db);
  entries.forEach(([conversation, question, answer], index) => {
    const at = new Date(now.getTime() - (entries.length - index) * 86_400_000).toISOString();
    db.prepare('INSERT OR IGNORE INTO conversations VALUES (?,?,?,?,?,?)').run(conversation, 'live', question, 'real', at, at);
    const add = db.prepare(`INSERT INTO messages (id,conversation_id,workspace,role,content,status,origin,logical_at,recorded_at,tz,local_date,reply_to) VALUES (?,?,'live',?,?,'complete','real',?,?,'UTC','',?)`);
    add.run('q' + index, conversation, 'user', question, at, at, null);
    add.run('a' + index, conversation, 'assistant', answer, at, at, 'q' + index);
  });
  return (text: string, conversationId = 'none') => retrieve(db, { text, now, tz: 'UTC', workspace: 'live', conversationId, turnId: 'none', fakeMode: false });
}
const boats = world([['boats', 'How do I varnish a rowing boat?', 'Sand it and apply 3 thin coats.'], ['bread', 'How long should sourdough prove?', 'About 12 hours in the fridge.']]);

test.each(['When did we last talk about varnish?', 'Have we talked about varnish?', 'Have I asked about varnish before?', 'What have you told me about varnish?', 'Show me our chats about varnish', 'Find my earlier varnish conversation.'])('%s searches memory', (text) => {
  expect(boats(text).episodes.map(({ messageId }) => messageId)).toEqual(['q0']);
});
test.each(['What time does the exchange close on Friday?', 'What happened on 9 November 1989?', 'What should I cook on Sunday?', 'How do I schedule a job every Monday?', 'What is on at the cinema today?', 'Who won in March 2018?',
  'How has inflation moved since 2020?', 'When was the last time the volcano erupted?', 'What will the weather be tomorrow and on Friday?', 'What is the previous iPhone called?', 'How do we talk about grief?'])('%s stays an ordinary question', (text) => {
  expect(boats(text).state).toBe('NOT_REQUESTED');
});
test('a date still limits a request about earlier chats, and a bare date asks for that day', () => {
  expect(boats('What did I ask yesterday?').episodes.map(({ messageId }) => messageId)).toEqual(['q1']);
  expect(boats('Yesterday?').episodes.map(({ messageId }) => messageId)).toEqual(['q1']);
});

test('"this" means the subject of the open conversation, and never an unrelated one', () => {
  const ask = world([['old', 'How do I varnish a rowing boat?', 'Apply 3 coats.'], ['other', 'How long should sourdough prove?', 'About 12 hours.'], ['open', 'Which varnish suits a boat?', 'A marine varnish.']]);
  for (const text of ['When did we last talk about this?', 'Have we discussed this before?']) expect(ask(text, 'open').episodes.map(({ messageId }) => messageId)).toEqual(['q0']);
  expect(ask('Have we discussed this before?').state).toBe('NO_CONFIDENT_MATCH');
});

test('equally relevant conversations are named, and matches beyond the limit can be opened', () => {
  const memory = world([['one', 'Do I need a permit for a shed?', 'Under 10 square metres, no.'], ['two', 'How much is a parking permit?', 'It costs $40.']])('What did you say about a permit?');
  expect(memory.episodes).toHaveLength(1);
  expect(memory.others).toHaveLength(1);
  expect(recallText(memory, 'UTC')).toContain('match equally well');
  expect(memoryView(memory, 'UTC').episodes).toHaveLength(2);
  const many = world(Array.from({ length: 9 }, (_, index): [string, string, string] => ['c' + index, 'Question ' + index + ' on tides', 'Answer ' + index]))('Summarise everything');
  expect([many.episodes.length, many.truncated, many.more?.length]).toEqual([6, true, 3]);
});

test('a synonym completes a match but never makes an unrelated chat look relevant', () => {
  const ask = world([['tap', 'How do I fix a leaking kitchen tap?', 'Replace the washer.'], ['jab', 'What vaccines do I need for Kenya?', 'Ask a travel clinic.']]);
  expect(ask('What did you tell me about repairing a dripping faucet?').episodes.map(({ messageId }) => messageId)).toEqual(['q0']);
  expect(ask('What did you tell me about repairing a dripping gutter?').episodes).toEqual([]);
  expect(ask('What did you say about shots for travelling to Peru?').episodes).toEqual([]);
});

test.each(['Are the numbers you gave me still correct?', 'Re-verify what you told me.', 'Reverify the figures you mentioned.', 'Please recheck the stuff you told me.', 'Double-check what you said.'])('%s is a recheck without a topic', (text) => {
  expect(recheckIntent(text)?.explicit).toBe(true);
  expect(topicWords(text)).toEqual([]);
});

test('an identifier with underscores finds the chat that names it', () => {
  const ask = world([['pool', 'What does PG_POOL_SIZE default to?', 'The default is 10.'], ['other', 'How do I heat a pool?', 'With a heat pump.']]);
  expect(ask('What did you tell me about PG_POOL_SIZE?').episodes.map(({ messageId }) => messageId)).toEqual(['q0']);
});
