// Verifies the version 1 to version 2 upgrade on temporary databases built from the shipped schema.sql. Never opens data/.
// Usage (from the repository root): node --no-warnings --import tsx reviews/independent-phase-5/probes/migration.mjs [output.json]
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { createApp } from '../../../server/src/api/routes.ts';
import { LogicalClock, monotonic } from '../../../server/src/clock.ts';
import { Repo } from '../../../server/src/db/repo.ts';
import { detailSchema } from '../../../shared/events.ts';

const wall = { nowIso: () => '2026-12-16T04:30:00.000Z' };
const dirs = [];
const schema = readFileSync('server/src/db/schema.sql', 'utf8');
const id = (n) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
function version1({ conversations = 3, active = false, change } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'continuum-migration-')); dirs.push(dir);
  const file = join(dir, 'continuum.db');
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;'); db.exec(schema);
  const at = '2026-11-20T06:00:00.000Z';
  for (let i = 1; i <= conversations; i++) {
    db.prepare("INSERT INTO conversations VALUES (?,'live',?,'real',?,?)").run(id(i), 'Conversation ' + i, at, at);
    const running = active && i === conversations;
    db.prepare("INSERT INTO turns VALUES (?,?,'live','client',?,?,?,?,NULL,NULL,?,?)").run(id(100 + i), id(i), id(200 + i), id(300 + i), running ? 'active' : 'done', running ? null : 'COMPLETED', at, running ? null : at);
    const insert = db.prepare("INSERT INTO messages VALUES (?,?,'live',?,?,?,?,?,'real',?,?,'Asia/Kolkata','2026-11-20','research',?,?)");
    insert.run(id(200 + i), id(i), id(100 + i), 'user', `Question ${i} about Wharfinger`, 'complete', null, at, at, null, null);
    insert.run(id(300 + i), id(i), id(100 + i), 'assistant', `Wharfinger ${i} costs $${i} per month.`, running ? 'streaming' : 'complete', running ? null : 'COMPLETED', at, at, id(200 + i), null);
    db.prepare("INSERT INTO evidence VALUES (?,?,1,'Wharfinger','q','https://wharf.example/','Wharf','wharf.example','none',?,NULL,?,'x','real')").run(id(400 + i), id(300 + i), JSON.stringify([`Wharfinger ${i} costs $${i} per month.`]), at);
    db.prepare('INSERT INTO citations VALUES (?,?)').run(id(300 + i), 'E1.1');
  }
  db.exec("UPDATE lab_state SET epoch=4"); if (change) db.exec(change);
  db.close();
  return { dir, file };
}
const tables = ['conversations', 'turns', 'messages', 'evidence', 'citations', 'comparisons', 'attempts', 'clarifications', 'lab_state'];
function snapshot(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  const data = Object.fromEntries(tables.map((table) => [table, db.prepare(`SELECT * FROM ${table} ORDER BY 1,2`).all()]));
  const result = { version: db.prepare('SELECT version FROM schema_version').all().map((row) => row.version), hash: createHash('sha256').update(JSON.stringify(data)).digest('hex'),
    details: db.prepare("SELECT count(*) AS n FROM pragma_table_info('comparisons') WHERE name='details_json'").get().n, integrity: db.prepare('PRAGMA integrity_check').get().integrity_check,
    foreignKeys: db.prepare('PRAGMA foreign_key_check').all().length, counts: Object.fromEntries(tables.map((table) => [table, data[table].length])), search: db.prepare("SELECT count(*) AS n FROM messages_fts WHERE messages_fts MATCH 'wharfinger'").get().n };
  db.close(); return result;
}
const attempt = (dir) => { try { new Repo(dir, false, wall).close(); return 'opened'; } catch (error) { return 'refused: ' + error.message; } };
const results = {};

{ const { dir, file } = version1(); const before = snapshot(file); const outcome = attempt(dir); const after = snapshot(file); const again = attempt(dir);
  const repo = new Repo(dir, false, wall);
  const app = createApp({ repo, model: null, search: null, wall, logical: new LogicalClock(repo, wall), monotonic, deadlineMs: 1000, fakeMode: false, hasGeminiKey: false, hasTavilyKey: false, labEnabled: true });
  const opened = await Promise.all([1, 2, 3].map(async (n) => detailSchema.safeParse(await (await app.request('/api/conversations/' + id(n))).json()).success)); repo.close();
  results.upgrade = { outcome, reopen: again, before, after, contentIdentical: before.hash === after.hash, conversationsOpenInBrowserContract: opened }; }
{ const { dir, file } = version1({ active: true }); const outcome = attempt(dir); const db = new DatabaseSync(file, { readOnly: true });
  results.interruptedTurn = { outcome, message: db.prepare('SELECT status, terminal_code FROM messages WHERE id=?').get(id(303)), turn: db.prepare('SELECT status, terminal_code FROM turns WHERE id=?').get(id(103)) }; db.close(); }
for (const [name, change] of [['columnAlreadyThere', "ALTER TABLE comparisons ADD COLUMN details_json TEXT"], ['tableMissing', 'DROP TABLE comparisons'], ['fakeRow', "UPDATE evidence SET origin='fake' WHERE rowid=1"], ['newerVersion', 'UPDATE schema_version SET version=3'], ['noVersionRow', 'DELETE FROM schema_version']]) {
  const { dir, file } = version1({ change });
  const read = () => { const db = new DatabaseSync(file, { readOnly: true }); const all = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'messages_fts%' ORDER BY 1").all().map(({ name: table }) => [table, db.prepare('SELECT * FROM ' + table).all()]); db.close(); return JSON.stringify(all); };
  const before = read(); const outcome = attempt(dir);
  results['failure_' + name] = { outcome, dataUnchanged: read() === before };
}
{ // The process dies after the ALTER but before COMMIT.
  const { dir, file } = version1(); const before = snapshot(file);
  const child = join(dir, 'die.mjs');
  writeFileSync(child, `import { writeSync } from 'node:fs'; import { DatabaseSync } from 'node:sqlite'; import { migrate } from ${JSON.stringify(pathToFileURL(join(process.cwd(), 'server/src/db/migrate.ts')).href)};
    const db = new DatabaseSync(${JSON.stringify(file)}); db.exec('PRAGMA journal_mode=WAL; BEGIN IMMEDIATE'); migrate(db); writeSync(1, 'altered:' + db.prepare('SELECT version FROM schema_version').get().version); process.kill(process.pid, 'SIGKILL');`);
  const run = spawnSync(process.execPath, ['--no-warnings', '--import', 'tsx', child], { encoding: 'utf8' });
  const between = snapshot(file); const outcome = attempt(dir); const after = snapshot(file);
  results.killedDuringUpgrade = { childReached: run.stdout, exit: run.status ?? run.signal, versionAfterKill: between.version, unchangedAfterKill: before.hash === between.hash && between.details === 0, nextStart: outcome, version: after.version, contentIdentical: before.hash === after.hash }; }
{ // An older build (the last version 1 commit) opening an upgraded database.
  const { dir, file } = version1(); attempt(dir); const old = execFileSync('git', ['show', '9865327:server/src/db/migrate.ts'], { encoding: 'utf8' });
  results.olderBuild = { check: /version[^\n]*(?:!==|>|!=)[^\n]*/.exec(old)?.[0] ?? null, upgradedVersion: snapshot(file).version }; }
{ // A comparison written by version 1 has no details, so it cannot be rebuilt.
  const { dir } = version1({ change: `INSERT INTO comparisons VALUES ('${id(301)}','[]','[]','{"requested":0,"validated":0,"comparable":0,"conflicting":0,"unsupported":0,"missing":0}','"Checked 0"')` });
  const repo = new Repo(dir, false, wall); const detail = repo.detail(id(1)); repo.close();
  results.oldComparisonRow = { conversationOpens: detail.messages.length === 2, comparisonShown: Boolean(detail.messages[1].comparison) }; }
for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
const text = JSON.stringify(results, null, 1);
console.log(text);
if (process.argv[2]) writeFileSync(process.argv[2], text + '\n', { flag: 'wx' });
