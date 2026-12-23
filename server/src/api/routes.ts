// Exposes local chat and conversation APIs with bounded JSON bodies and typed failures.
import { Hono } from 'hono';
import { workspaceSchema, turnRequest, selectionSchema } from '../../../shared/events.ts';
import { type LogicalClock, type Monotonic, type WallClock } from '../clock.ts';
import type { Repo } from '../db/repo.ts';
import { classify } from '../engine/route.ts';
import type { TurnLimits } from '../engine/budget.ts';
import { runTurn } from '../engine/turn.ts';
import { readLabSample, type LabSample } from '../lab/sample.ts';
import type { ModelProvider } from '../llm/provider.ts';
import type { SearchProvider } from '../search/provider.ts';
import { foreignRequest, invalidBody, jsonBody, problem, validZone } from './http.ts';
import { LabGate, labRoutes } from './lab.ts';
import { turnStream } from './sse.ts';

type AppOptions = {
  repo: Repo; logical: LogicalClock; wall: WallClock; monotonic: Monotonic; deadlineMs: number;
  firstByteTimeoutMs?: number;
  retryDelayMs?: number;
  model: ModelProvider | null; fakeMode: boolean; hasGeminiKey: boolean; hasTavilyKey: boolean;
  search?: SearchProvider | null;
  turnLimits?: TurnLimits;
  labEnabled: boolean;
  loadSample?: () => Promise<LabSample>;
};

export function createApp(options: AppOptions) {
  const { repo, wall, logical, model, fakeMode, hasGeminiKey, hasTavilyKey, labEnabled } = options;
  const app = new Hono();
  const gate = new LabGate(repo);
  const labBusy = 'Timeline Lab is changing. Try again in a moment.';
  app.use('*', async (c, next) => {
    const refused = foreignRequest(c);
    return refused ? problem(c, 403, 'FORBIDDEN', refused) : next();
  });
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.onError((_error, c) => problem(c, 500, 'INTERNAL', 'Continuum could not complete this request.'));
  app.notFound((c) => problem(c, 404, 'NOT_FOUND', 'This endpoint does not exist.'));

  app.get('/api/health', (c) => c.json({
    ok: true, node: process.versions.node, db: 'ready',
    providers: { model: fakeMode ? 'fake' : model ? 'ready' : 'missing_key',
      search: fakeMode ? 'fake' : hasTavilyKey ? 'ready' : 'missing_key' },
    lab: { enabled: labEnabled }, fakeMode,
  }));

  if (labEnabled) labRoutes(app, { repo, logical, wall, gate, loadSample: options.loadSample ?? readLabSample });

  app.get('/api/conversations', (c) => {
    const workspace = workspaceSchema.safeParse(c.req.query('workspace') ?? 'live');
    if (!workspace.success) return problem(c, 422, 'INVALID_REQUEST', 'Unknown workspace.');
    return c.json(repo.list(workspace.data));
  });

  app.post('/api/conversations', async (c) => {
    let value: unknown;
    try { value = await jsonBody(c); } catch (error) { return invalidBody(c, error); }
    const workspace = workspaceSchema.safeParse((value as { workspace?: unknown } | null)?.workspace);
    if (!workspace.success) return problem(c, 422, 'INVALID_REQUEST', 'Choose a workspace.');
    if (workspace.data === 'lab') {
      if (!labEnabled) return problem(c, 404, 'NOT_FOUND', 'Timeline Lab is turned off.');
      if (gate.held) return problem(c, 409, 'LAB_BUSY', labBusy);
    }
    return c.json({ id: repo.create(workspace.data, logical.now(workspace.data).toISOString()) }, 201);
  });

  app.get('/api/conversations/:id', (c) => {
    const detail = repo.detail(c.req.param('id'));
    return detail ? c.json(detail) : problem(c, 404, 'NOT_FOUND', 'Conversation not found.');
  });

  app.delete('/api/conversations/:id', (c) => {
    const id = c.req.param('id');
    if (gate.held && repo.conversation(id)?.workspace === 'lab') return problem(c, 409, 'LAB_BUSY', labBusy);
    const result = repo.delete(id);
    if (result === 'missing') return problem(c, 404, 'NOT_FOUND', 'Conversation not found.');
    if (result === 'busy') return problem(c, 409, 'TURN_IN_PROGRESS', 'A turn is in progress.', { turnId: repo.activeTurn(id) });
    return c.body(null, 204);
  });

  app.post('/api/conversations/:id/turns', async (c) => {
    let value: unknown;
    try { value = await jsonBody(c); } catch (error) { return invalidBody(c, error); }
    const request = turnRequest.safeParse(value);
    if (!request.success) return problem(c, 422, 'INVALID_REQUEST', 'Enter a message within 8,000 characters and supply the client turn ID and time zone.');
    const { text, tz, clientTurnId, selection } = request.data;
    const choice = selectionSchema.optional().safeParse(selection);
    if (!choice.success) return problem(c, 422, 'INVALID_SELECTION', 'This conversation has no selectable clarification.');
    if (!validZone(tz)) return problem(c, 422, 'INVALID_TZ', 'Use an IANA time zone such as Asia/Kolkata.');
    const id = c.req.param('id');
    const conversation = repo.conversation(id);
    if (!conversation) return problem(c, 404, 'NOT_FOUND', 'Conversation not found.');
    if (conversation.workspace === 'lab' && gate.held) return problem(c, 409, 'LAB_BUSY', labBusy);
    const realNow = wall.nowIso();
    const logicalNow = logical.now(conversation.workspace, realNow);
    const route = classify(text, Number(new Intl.DateTimeFormat('en', { year: 'numeric', timeZone: tz }).format(logicalNow)));
    const admitted = repo.admit({ conversationId: id, clientTurnId, text, tz, route, logicalNow, realNow, selection: choice.data });
    if (admitted.kind === 'duplicate') return problem(c, 409, 'DUPLICATE_TURN', 'That turn was already submitted.', admitted.existing);
    if (admitted.kind === 'busy') return problem(c, 409, 'TURN_IN_PROGRESS', 'A turn is in progress.', { turnId: admitted.turnId });
    if (admitted.kind === 'missing') return problem(c, 404, 'NOT_FOUND', 'Conversation not found.');
    if (admitted.kind === 'sample') return problem(c, 409, 'SAMPLE_READ_ONLY', 'Sample conversations are read-only. Start a new Lab chat to ask about them.');
    if (admitted.kind !== 'admitted') return problem(c, 422, 'INVALID_SELECTION', 'That clarification option is no longer available here.');
    return turnStream(c, admitted.turn.id, (clientSignal, send) => runTurn(
      { ...options, unqualified: hasGeminiKey },
      { turn: admitted.turn, text: admitted.text, tz, route, logicalNow, realNow, clientSignal, send },
    ));
  });
  return app;
}
