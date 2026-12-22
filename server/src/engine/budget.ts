// Tracks generation, search and retry bounds against one monotonic deadline.
import type { Monotonic } from '../clock.ts';

// Flash Lite took 1.0 to 11.1 s in recorded live requests. See docs/PHASE-5A-RESEARCH-READINESS.md.
export const firstByteMs = 12000;
// Another search round needs a request, a search and an answer: about 6 + 3 + 6 s in the same records.
export const roundReserveMs = 15000;
export const serverRetryMs = 1000;
export const minimumFallbackMs = 6000;
export const maxGenerations = 3;
export const maxRounds = 2;
export const maxQueries = 10;
export const maxRoundQueries = 6;

const defaultLimits = { generations: maxGenerations, rounds: maxRounds, queries: maxQueries,
  roundQueries: maxRoundQueries, extraAttempts: 2, retrySearch: true };
export type TurnLimits = typeof defaultLimits;

export class TurnBudget {
  readonly started: number;
  attempts = 0;
  generations = 0;
  rounds = 0;
  searches = 0;
  credits = 0;
  private readonly clock: Monotonic;
  private readonly deadlineMs: number;
  constructor(clock: Monotonic, deadlineMs: number, readonly limits: TurnLimits = defaultLimits) {
    this.clock = clock;
    this.deadlineMs = deadlineMs;
    this.started = clock.ms();
  }
  elapsed() { return Math.max(0, Math.round(this.clock.ms() - this.started)); }
  remaining() { return Math.max(0, this.deadlineMs - (this.clock.ms() - this.started)); }
  canAttempt() { return this.attempts < this.generations + this.limits.extraAttempts; }
  canFallback(delayMs = 0) { return this.limits.extraAttempts > 0 && this.canAttempt() && this.remaining() - delayMs >= minimumFallbackMs; }
  isFinal() {
    return this.generations >= this.limits.generations || this.rounds >= this.limits.rounds ||
      this.searches >= this.limits.queries || this.credits >= this.limits.queries ||
      // Before any search there is nothing to answer from, so time alone never disables the first one.
      (this.rounds > 0 && this.remaining() <= roundReserveMs);
  }
}
