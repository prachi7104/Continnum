# Continuum

Continuum is a time-aware research-memory application. It answers questions with cited web evidence, keeps every conversation in a local SQLite database, and lets you ask about earlier conversations by date or topic: "What did I ask on 3 November?", "The Postgres discussion from last week".

It is an independent personal project, runs on your own machine, and is under active development.

## What works today

- **Research.** Questions about current facts go through a bounded search loop. Draft text is held back until each statement passes a structural check against its cited passage. Unsupported statements are withheld and counted.
- **Temporal memory.** Dates such as "last Tuesday" or "in October" resolve in your time zone. Matching past exchanges come back with their timestamps and provenance. Recall works without any API key.
- **Timeline Lab.** A separate workspace with a simulated date. Move time forward and check what the app remembers. Web evidence always keeps its real retrieval date.
- **Clarification.** If two past conversations match equally well, the app asks which one you meant.
- **Durable chat.** Streaming, Stop or Esc to cancel, partial answers kept, and history that survives a restart.

## Current limits

- No live research run has yet passed the project's own acceptance check. See [stabilization notes](docs/PHASE-3.5-STABILIZATION.md#5-runtime-errors-and-the-first-byte-timeout).
- Memory search matches words, not meaning. Some paraphrases are missed.
- Comparing an old answer with the current state (Then vs Now) is planned. See the [roadmap](docs/PORTFOLIO-ROADMAP.md).
- There is one local user and no authentication. The server only listens on `127.0.0.1`.

## Run locally

Use Node 24, or Node 22.13 or later.

```powershell
npm ci
npm run dev
```

Open <http://127.0.0.1:5173>. The API listens on port 8787 and creates its database in `data/` on first start.

Install with `npm ci`, not `npm install`. npm 11.6.1, bundled with some Node 24 releases, removes required entries from `package-lock.json` during `npm install`. If you need to change a dependency, use a newer npm and run `npm run check-lockfile` afterwards.

### Quickstart without API keys

1. Open the app and choose **Timeline Lab**.
2. Choose **Load sample data**. The simulated date becomes Tuesday, 24 November 2026.
3. Ask `What did I ask last Tuesday?` You get the two conversations from 17 November.
4. Choose **Advance 1 week** and ask `What did I ask last Tuesday?` again. Now you get your own question from 24 November.
5. Choose **Reset Lab** to remove everything in the Lab. Live conversations are not affected.

The sample conversations are written by hand about fictional products, and the app marks them as samples. The [milestone notes](docs/PHASE-4-MILESTONE.md) have a longer walkthrough.

Without keys, anything that needs the model reports that live AI is not configured.

To try the full interface with scripted answers and a separate database:

```powershell
$env:CONTINUUM_FAKE_PROVIDERS = '1'; npm run dev
```

A banner marks the scripted mode.

### With API keys

1. Copy `.env.example` to `.env`. Git ignores `.env`.
2. Set `GEMINI_API_KEY` (a Google AI Studio project without billing) and `TAVILY_API_KEY` (free plan).
3. Set `CONTINUUM_MODELS=gemini-3.5-flash-lite`.

`gemini-3.6-flash` is also accepted, but it is too slow to act as a fallback, so it only runs when listed first. See [provider qualification](docs/PROVIDER-QUALIFICATION.md). Keys stay on the server. `npm run doctor` makes real, budgeted provider requests when keys are set.

## Verify

```powershell
npx playwright install chromium
npm run ci
```

This checks the lockfile, types, lint, SQLite features, frozen fixtures and the memory evaluation, then runs the unit, integration and Chromium tests. It uses scripted providers and makes no provider requests.

`npm run eval:memory` runs only the temporal and retrieval evaluation and compares it with the committed results.

## How it is built

React and Vite in the browser, a Hono server, and SQLite with FTS5 through Node's built-in driver. One turn engine owns the search budget, deadline, fallback and release of text.

- [Architecture](docs/ARCHITECTURE.md)
- [Evaluation method](docs/EVALUATION.md) and [results](eval/results)
- [Stabilization notes](docs/PHASE-3.5-STABILIZATION.md) and [Timeline Lab milestone](docs/PHASE-4-MILESTONE.md)
- [Roadmap](docs/PORTFOLIO-ROADMAP.md)

The project began as an entry for a hiring challenge. Older documents in `docs/` keep that wording as a historical record.
