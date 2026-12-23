// Covers sole use of the data folder, backups before a migration, and which requests the local API accepts. Uses real processes and HTTP.
import { spawn, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { afterEach, expect, test } from 'vitest';
import { serve } from '@hono/node-server';
import { createApp } from '../../server/src/api/routes.ts';
import { LogicalClock, monotonic, wallClock } from '../../server/src/clock.ts';
import { DataFolderInUse, ownFolder } from '../../server/src/db/files.ts';
import { DiagnosticDatabase, Repo } from '../../server/src/db/repo.ts';

const undo: (() => Promise<unknown> | void)[] = [];
afterEach(async () => { for (const step of undo.splice(0).reverse()) await step(); });
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), 'continuum-ops-'));
  undo.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  return dir;
};
const free = async () => {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address() as AddressInfo;
  await new Promise((done) => probe.close(done));
  return port;
};
async function start(dir: string, port: number) {
  const child = spawn(process.execPath, ['--no-warnings', '--import', 'tsx', 'server/src/index.ts'],
    { env: { ...process.env, DATA_DIR: dir, PORT: String(port), CONTINUUM_FAKE_PROVIDERS: '1', GEMINI_API_KEY: ' ', TAVILY_API_KEY: ' ' }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  let output = '';
  child.stdout.on('data', (chunk) => { output += String(chunk); });
  child.stderr.on('data', (chunk) => { output += String(chunk); });
  undo.push(() => kill(child));
  while (child.exitCode === null && !output.includes('listening')) await wait(50);
  return { child, output: () => output };
}
async function kill(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = once(child, 'exit');
  child.kill('SIGKILL');
  await gone;
}

test('a second server on another port cannot touch an active turn, and a killed server leaves nothing to clean up', async () => {
  const dir = folder();
  const first = await start(dir, await free());
  expect(first.output()).toContain('listening');
  // An unfinished turn, as it looks while the first server is answering.
  const db = new DiagnosticDatabase(join(dir, 'continuum-fake.db'));
  const at = new Date().toISOString();
  db.exec(`INSERT INTO conversations VALUES ('c','live','t','fake','${at}','${at}');
    INSERT INTO turns (id,conversation_id,workspace,client_turn_id,user_message_id,assistant_message_id,status,started_real) VALUES ('t','c','live','x','u','a','active','${at}')`);
  const status = () => db.prepare('SELECT status FROM turns').get()?.status;
  const second = await start(dir, await free());
  expect(second.child.exitCode).toBe(1);
  expect(second.output()).toContain('Another Continuum process is using');
  expect(status()).toBe('active');
  await kill(first.child);
  const third = await start(dir, await free());
  expect(third.output()).toContain('listening');
  expect(status()).toBe('done');
  db.close();
}, 40_000);

test('a server that cannot take its port stops and gives the folder back', async () => {
  const dir = folder();
  const taken = createServer().listen(0, '127.0.0.1');
  await once(taken, 'listening');
  undo.push(() => new Promise<void>((done) => taken.close(() => done())));
  const failed = await start(dir, (taken.address() as AddressInfo).port);
  expect(failed.child.exitCode).toBe(1);
  expect(failed.output()).toContain('already in use');
  new Repo(dir, true, wallClock).close();
}, 20_000);

test('closing and failing to open both release the folder', () => {
  const dir = folder();
  const repo = new Repo(dir, false, wallClock);
  expect(() => ownFolder(dir, 0)).toThrow(DataFolderInUse);
  repo.close();
  new Repo(dir, false, wallClock).close();
  writeFileSync(join(dir, 'continuum.db'), 'This is not a database, and it is long enough to be read as one.'.repeat(20));
  expect(() => new Repo(dir, false, wallClock)).toThrow();
  ownFolder(dir, 0)();
});

/** A version 1 database whose last write is still only in the WAL file, as after a crash. */
function version1(dir: string, extra = '') {
  const work = folder();
  const db = new DiagnosticDatabase(join(work, 'continuum.db'));
  db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0;' + readFileSync('server/src/db/schema.sql', 'utf8') + extra);
  db.exec("INSERT INTO conversations VALUES ('c','live','Kept title','real','2026-01-01T00:00:00.000Z','2026-01-01T00:00:00.000Z')");
  for (const name of ['continuum.db', 'continuum.db-wal']) copyFileSync(join(work, name), join(dir, name));
  db.close();
}
const read = (path: string) => {
  const db = new DiagnosticDatabase(path);
  try { return { version: db.prepare('SELECT version FROM schema_version').get()?.version, titles: db.prepare('SELECT title FROM conversations').all().map(({ title }) => title) }; } finally { db.close(); }
};
const backups = (dir: string) => readdirSync(dir).filter((name) => name.includes('.bak') || name.includes('.partial'));

test('an old database is copied with its WAL content before it is migrated, and the copy can be restored', () => {
  const dir = folder();
  version1(dir);
  new Repo(dir, false, wallClock).close();
  const [name, ...others] = backups(dir);
  expect(others).toEqual([]);
  expect(name).toMatch(/^continuum\.db\.v1-\d{8}T\d{6}Z\.bak$/);
  expect(read(join(dir, 'continuum.db'))).toEqual({ version: 2, titles: ['Kept title'] });
  const restored = folder();
  copyFileSync(join(dir, name), join(restored, 'continuum.db'));
  expect(read(join(restored, 'continuum.db'))).toEqual({ version: 1, titles: ['Kept title'] });
  new Repo(restored, false, wallClock).close();
  expect(read(join(restored, 'continuum.db')).version).toBe(2);
  // A current or a new database needs no copy.
  new Repo(dir, false, wallClock).close();
  expect(backups(dir)).toHaveLength(1);
  const fresh = folder();
  new Repo(fresh, false, wallClock).close();
  expect(backups(fresh)).toEqual([]);
});

test('a failed migration changes nothing, and a later attempt keeps the earlier copy', () => {
  const dir = folder();
  // The column that version 2 adds is already there, so the migration fails.
  version1(dir, "ALTER TABLE comparisons ADD COLUMN details_json TEXT NOT NULL DEFAULT '{}';");
  const clock = { nowIso: () => '2026-12-23T10:00:00.000Z' };
  for (let i = 0; i < 2; i++) expect(() => new Repo(dir, false, clock)).toThrow(/duplicate column/);
  expect(read(join(dir, 'continuum.db'))).toEqual({ version: 1, titles: ['Kept title'] });
  expect(backups(dir).sort()).toEqual(['continuum.db.v1-20261223T100000Z-2.bak', 'continuum.db.v1-20261223T100000Z.bak']);
});

test('only local pages may use the API, and only the Continuum page may change anything', async () => {
  const repo = new Repo(folder(), true, wallClock);
  const app = createApp({ repo, model: null, wall: wallClock, logical: new LogicalClock(repo, wallClock), monotonic, deadlineMs: 1000, fakeMode: true, labEnabled: true, hasGeminiKey: false, hasTavilyKey: false });
  const server = serve({ hostname: '127.0.0.1', port: 0, fetch: app.fetch }) as Server;
  await once(server, 'listening');
  undo.push(async () => { await new Promise((done) => server.close(done)); repo.close(); });
  const { port } = server.address() as AddressInfo;
  // fetch() refuses to set Host, so this uses the plain client.
  const send = (method: string, headers: Record<string, string>, path = '/api/conversations') => new Promise<number>((resolve, reject) => {
    const call = request({ host: '127.0.0.1', port, method, path, agent: false, headers: { 'content-type': 'application/json', ...headers } }, (response) => { response.resume(); resolve(response.statusCode!); });
    call.on('error', reject);
    call.end(method === 'POST' ? '{"workspace":"live"}' : undefined);
  });
  const own = '127.0.0.1:' + port;
  for (const host of [own, 'localhost:' + port, '127.0.0.1:5173', 'LOCALHOST:5173', '[::1]:' + port]) expect(await send('GET', { host }), host).toBe(200);
  // A rebound domain reaches this port, but its name stays in the header.
  for (const host of ['attacker.example', 'attacker.example:' + port, 'localhost.attacker.example', '127.0.0.1.attacker.example', '0.0.0.0:' + port, '192.168.1.5:' + port]) {
    for (const method of ['GET', 'POST']) expect(await send(method, { host, origin: 'http://' + host }), method + ' ' + host).toBe(403);
  }
  expect(await send('GET', { host: 'attacker.example' }, '/api/health')).toBe(403);
  // The HTTP library already refuses a malformed name.
  expect(await send('GET', { host: 'user@127.0.0.1' })).toBe(400);
  expect(await send('POST', { host: own })).toBe(201);
  expect(await send('POST', { host: own, origin: 'http://' + own, 'sec-fetch-site': 'same-origin' })).toBe(201);
  expect(await send('POST', { host: '127.0.0.1:5173', origin: 'http://127.0.0.1:5173' })).toBe(201);
  for (const origin of ['https://attacker.example', 'null', 'http://127.0.0.1:3000', 'https://' + own]) expect(await send('POST', { host: own, origin }), origin).toBe(403);
  expect(await send('POST', { host: own, 'sec-fetch-site': 'cross-site' })).toBe(403);
  expect(await send('DELETE', { host: own, origin: 'https://attacker.example' }, '/api/conversations/x')).toBe(403);
  expect(repo.list('live')).toHaveLength(3);
});
