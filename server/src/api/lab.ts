// Exposes Timeline Lab: start, advance, sample history and reset, serialized against Lab turns.
import type { Context, Hono } from 'hono';
import type { z } from 'zod';
import { labAdvanceRequest, labResetRequest, labSampleRequest, labStartRequest, type LabState } from '../../../shared/events.ts';
import { addDays, LabRuleError, localDate, localTime, zonedInstant, type LogicalClock, type WallClock } from '../clock.ts';
import type { Repo } from '../db/repo.ts';
import type { LabSample } from '../lab/sample.ts';
import { invalidBody, jsonBody, problem, validZone } from './http.ts';

const startTime = '09:00:00';
const firstDate = '2000-01-01';
const lastDate = '2100-12-31';

export class LabGate {
  held = false;
  private readonly repo: Repo;
  constructor(repo: Repo) { this.repo = repo; }
  // Admission checks `held`, and nothing else can run between taking the gate and checking for active turns.
  async mutate(operation: () => void | Promise<void>): Promise<boolean> {
    if (this.held || this.repo.labHas('activeTurn')) return false;
    this.held = true;
    try {
      await operation();
      return true;
    } finally { this.held = false; }
  }
}

type LabOptions = { repo: Repo; logical: LogicalClock; wall: WallClock; gate: LabGate; loadSample: () => Promise<LabSample> };

export function labRoutes(app: Hono, { repo, logical, wall, gate, loadSample }: LabOptions) {
  const state = (): LabState => {
    const realNow = wall.nowIso();
    return { logicalNow: logical.now('lab', realNow).toISOString(), realNow, epoch: repo.labAnchor().epoch,
      empty: !repo.labHas('messages'), sample: repo.labHas('sample') };
  };

  function target(date: string, time: string, tz: string) {
    if (date < firstDate || date > lastDate) throw new LabRuleError('INVALID_LAB_DATE', 'Choose a date from 2000 to 2100.');
    return zonedInstant(date, time, tz);
  }

  async function change<T extends z.ZodType>(c: Context, schema: T, operation: (input: z.infer<T>) => void | Promise<void>) {
    let value: unknown;
    try { value = await jsonBody(c); } catch (error) { return invalidBody(c, error); }
    const input = schema.safeParse(value);
    if (!input.success) return problem(c, 422, 'INVALID_REQUEST', 'Check the Timeline Lab request.');
    const { tz } = input.data as { tz?: string };
    if (tz !== undefined && !validZone(tz)) return problem(c, 422, 'INVALID_TZ', 'Use an IANA time zone such as Asia/Kolkata.');
    try {
      if (!await gate.mutate(() => operation(input.data))) {
        return problem(c, 409, 'LAB_BUSY', 'A Lab answer or change is in progress. Wait for it to finish.');
      }
    } catch (error) {
      if (!(error instanceof LabRuleError)) throw error;
      return error.code === 'LAB_NOT_EMPTY'
        ? problem(c, 409, error.code, 'The Lab already has conversations. Reset it first.')
        : problem(c, 422, error.code, error.message);
    }
    return c.json(state());
  }

  app.get('/api/lab', (c) => c.json(state()));
  app.post('/api/lab/start', (c) => change(c, labStartRequest, ({ date, tz }) => logical.setStart(target(date, startTime, tz))));
  app.post('/api/lab/advance', (c) => change(c, labAdvanceRequest, (input) => {
    // Civil days keep the simulated time of day, so a day across a clock change can last 23 or 25 hours.
    const now = logical.now('lab');
    const today = localDate(now, input.tz);
    const date = 'days' in input ? addDays(today, input.days) : input.toDate;
    if (date <= today) throw new LabRuleError('INVALID_LAB_DATE', 'Choose a date after the current simulated date.');
    logical.advance(target(date, localTime(now, input.tz), input.tz));
  }));
  app.post('/api/lab/sample', (c) => change(c, labSampleRequest, async ({ tz }) =>
    repo.loadLabSample(await loadSample(), tz, wall.nowIso())));
  app.post('/api/lab/reset', (c) => change(c, labResetRequest, () => logical.reset()));
}
