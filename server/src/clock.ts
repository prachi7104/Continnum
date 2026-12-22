// Separates persisted wall time, workspace logical time, and latency measurement.
export type Workspace = 'live' | 'lab';
export interface WallClock { nowIso(): string }
export interface Monotonic { ms(): number }
export interface LabAnchor { logical_anchor: string | null; real_anchor: string | null; epoch: number }
export interface LabStore {
  labAnchor(): LabAnchor;
  setLabStart(target: string, realNow: string): void;
  advanceLab(target: string, realNow: string, logicalNow: string): void;
  resetLab(realNow: string): void;
}
export class LabRuleError extends Error {
  readonly code: 'LAB_NOT_EMPTY' | 'INVALID_LAB_DATE';
  constructor(code: LabRuleError['code'], message: string) {
    super(message);
    this.code = code;
  }
}
export const wallClock: WallClock = { nowIso: () => new Date().toISOString() };
export const monotonic: Monotonic = { ms: () => performance.now() };

export class LogicalClock {
  private readonly store: LabStore;
  private readonly wall: WallClock;
  constructor(store: LabStore, wall: WallClock) {
    this.store = store;
    this.wall = wall;
  }

  now(workspace: Workspace, realNow = this.wall.nowIso()): Date {
    if (workspace === 'live') return new Date(realNow);
    const anchor = this.store.labAnchor();
    if (!anchor.logical_anchor || !anchor.real_anchor) return new Date(realNow);
    return new Date(Date.parse(anchor.logical_anchor) + Date.parse(realNow) - Date.parse(anchor.real_anchor));
  }

  setStart(target: Date) {
    this.store.setLabStart(target.toISOString(), this.wall.nowIso());
  }

  advance(target: Date) {
    const realNow = this.wall.nowIso();
    this.store.advanceLab(target.toISOString(), realNow, this.now('lab', realNow).toISOString());
  }

  reset() {
    this.store.resetLab(this.wall.nowIso());
  }
}

export function localDate(date: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  return ['year', 'month', 'day'].map((kind) => parts.find((part) => part.type === kind)?.value).join('-');
}

// Expresses an instant's wall-clock reading in a zone as if that reading were UTC.
function wallReading(instant: number, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(instant));
  const value = (kind: string) => Number(parts.find((part) => part.type === kind)?.value);
  return Date.UTC(value('year'), value('month') - 1, value('day'), value('hour'), value('minute'), value('second'));
}

export function localTime(date: Date, tz: string): string {
  return new Date(wallReading(date.getTime(), tz)).toISOString().slice(11, 19);
}

// Finds the instant for a civil date and time. A repeated hour uses its first occurrence.
// A time skipped by daylight saving moves forward by the skipped amount.
export function zonedInstant(date: string, time: string, tz: string): Date {
  const wanted = Date.parse(date + 'T' + time + 'Z');
  const day = 86_400_000;
  const candidates = [wanted - day, wanted + day].map((near) => wanted - (wallReading(near, tz) - near));
  const exact = candidates.filter((instant) => wallReading(instant, tz) === wanted);
  return new Date(exact.length ? Math.min(...exact) : Math.max(...candidates));
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10);
}
