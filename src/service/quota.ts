import { AppError } from './errors';
import type { KV } from './store';

/** Resolver and Rovo action calls allowed per site per UTC day. */
export const DAILY_CALL_LIMIT = 500;

export const LIMIT_MESSAGE = "Red Tag has reached today's free limit on this site. It resets at 00:00 UTC.";

/** Old counters remove themselves. Two days, so that none expires during its own day. */
const KEEP_DAYS = 2;

/**
 * Counts calls in the installation's own storage, so the limit is per site, not global.
 *
 * Forge storage has no atomic increment, and a plain read-then-write would lose counts when
 * calls overlap. So each call claims a numbered slot that can be written only once. The
 * `used` value is a hint about where to start looking; the slots are what enforce the limit.
 */
export class Quota {
  constructor(
    private readonly kv: KV,
    private readonly now: () => number,
    private readonly limit = DAILY_CALL_LIMIT,
  ) {}

  /** Takes one call from today's allowance, or throws before any work has begun. */
  async spend(): Promise<void> {
    const day = new Date(this.now()).toISOString().slice(0, 10);
    const used = `quota:${day}:used`;
    for (let slot = ((await this.kv.get<number>(used)) ?? 0) + 1; slot <= this.limit; slot += 1) {
      if (await this.kv.setIfAbsent(`quota:${day}:${slot}`, 1, KEEP_DAYS)) {
        await this.kv.set(used, slot, KEEP_DAYS);
        return;
      }
    }
    throw new AppError('daily_limit', LIMIT_MESSAGE);
  }
}
