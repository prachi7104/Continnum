// Boots the local Hono server and its isolated SQLite store.
import { serve } from '@hono/node-server';
import { LogicalClock, monotonic, wallClock } from './clock.ts';
import { config } from './config.ts';
import { createApp } from './api/routes.ts';
import { DataFolderInUse } from './db/files.ts';
import { Repo } from './db/repo.ts';
import { fakeModel } from './llm/fake.ts';
import { geminiModel } from './llm/gemini.ts';
import { fakeSearch } from './search/fake.ts';
import { tavily } from './search/tavily.ts';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major !== 24 && !(major === 22 && minor >= 13)) {
  console.error('Continuum requires Node ^22.13.0 or ^24.0.0.');
  process.exit(1);
}

const settings = config(process.env);
const model = settings.fakeMode ? fakeModel
  : settings.geminiKey && settings.geminiModels.length ? geminiModel(settings.geminiKey, settings.geminiModels) : null;
const search = settings.fakeMode ? fakeSearch(wallClock)
  : settings.tavilyKey ? tavily(settings.tavilyKey, wallClock) : null;
function openRepo() {
  try { return new Repo(settings.dir, settings.fakeMode, wallClock); } catch (error) {
    if (!(error instanceof DataFolderInUse)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
const repo = openRepo();
const app = createApp({
  repo, model, search, wall: wallClock, logical: new LogicalClock(repo, wallClock), monotonic,
  deadlineMs: settings.deadlineMs, fakeMode: settings.fakeMode, labEnabled: settings.labEnabled,
  hasGeminiKey: Boolean(settings.geminiKey), hasTavilyKey: Boolean(settings.tavilyKey),
});
const server = serve({ fetch: app.fetch, hostname: settings.host, port: settings.port }, (info) => {
  console.log('Continuum API listening at http://' + settings.host + ':' + info.port);
});
server.on('error', (error: NodeJS.ErrnoException) => {
  console.error(error.code === 'EADDRINUSE' ? 'Port ' + settings.port + ' is already in use. Set PORT to another value.' : error.message);
  repo.close();
  process.exit(1);
});
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => server.close(() => repo.close()));
}
