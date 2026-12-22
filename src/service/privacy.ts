import type { Entry, HistoryEvent, Recall, Store, StoredRecord } from './store';
import { chunk } from './store';

/** Stored in place of the account id of a person whose Atlassian account was closed. */
export const FORMER_USER = 'former-user';

/** Atlassian's limit for one report. */
export const REPORT_BATCH = 90;

const TRIES = 3;
const WAIT_MS = 30_000;

/** `privacy.reportPersonalData` from @forge/api. It rejects with the response when a report fails. */
export type Report = (accounts: Array<{ accountId: string; updatedAt: string }>) => Promise<Array<{ accountId: string; status: 'updated' | 'closed' }>>;

interface Held {
  /** Oldest time this id was stored, which is the age Atlassian asks for. */
  since: number;
  /** Set once Atlassian has said "updated" and the id was renewed. */
  renewedAt?: number;
  /** Records holding the id, by recall. */
  places: Map<string, Set<string>>;
}

/** Jira can return the id "unknown". It is nobody's, and one malformed id would fail a whole batch. */
const reportable = (id: unknown): id is string => typeof id === 'string' && id !== FORMER_USER && id !== 'unknown' && /^[A-Za-z0-9:-]{1,128}$/.test(id);

/** Every account id in a stored record, with the time it was stored. The only list of these fields. */
function idsIn(record: StoredRecord): Array<[string | null | undefined, number]> {
  const r = record as Partial<Recall & Entry & HistoryEvent>;
  return [
    [r.startedBy, r.startedAt ?? 0],
    [r.closedBy, r.closedAt ?? 0],
    [r.by, r.at ?? 0],
    [r.answer?.by, r.answer?.at ?? 0],
  ];
}

/** The same record without the closed accounts. Everything else in it stays. */
function without(record: StoredRecord, closed: Set<string>): StoredRecord {
  const r = { ...record } as Partial<Recall & Entry & HistoryEvent>;
  if (r.startedBy && closed.has(r.startedBy)) r.startedBy = FORMER_USER;
  if (r.closedBy && closed.has(r.closedBy)) r.closedBy = FORMER_USER;
  if (r.by && closed.has(r.by)) r.by = FORMER_USER;
  if (r.answer && closed.has(r.answer.by)) r.answer = { ...r.answer, by: FORMER_USER };
  return r as StoredRecord;
}

/**
 * Atlassian's personal data reporting. Once a week, every stored account id is reported. Ids of
 * closed accounts are erased; the recall, its answers and its history stay.
 * https://developer.atlassian.com/platform/forge/user-privacy-guidelines/
 */
export class Privacy {
  constructor(
    private readonly store: Store,
    private readonly now: () => number,
    private readonly sleep: (ms: number) => Promise<void>,
    private readonly remainingMs: () => number,
  ) {}

  async run(report: Report): Promise<{ reported: number; closed: number; updated: number }> {
    const held = await this.collect();
    const done = { reported: 0, closed: 0, updated: 0 };
    let failed = 0;
    // One batch at a time, acted on before the next, so a later failure loses nothing.
    for (const ids of chunk([...held.keys()], REPORT_BATCH)) {
      try {
        const at = this.now();
        const accounts = ids.map((accountId) => {
          const { since, renewedAt } = held.get(accountId)!;
          return { accountId, updatedAt: new Date(renewedAt ?? since).toISOString() };
        });
        const updates = (await this.retry(() => report(accounts))).filter((u) => held.has(u.accountId));
        done.reported += ids.length;

        const closed = new Set(updates.filter((u) => u.status === 'closed').map((u) => u.accountId));
        await this.erase(closed, held);
        done.closed += closed.size;

        // No name or other profile data is stored, so there is nothing to fetch again. The id is
        // still right; only its age starts over.
        for (const { accountId } of updates.filter((u) => u.status === 'updated' && !closed.has(u.accountId))) {
          await this.store.renewAccount(accountId, at);
          done.updated += 1;
        }
      } catch {
        failed += 1;
      }
    }
    // Shows as a failed run in Forge. The ids are still stored, so next week's run reports them again.
    if (failed > 0) throw new Error(`Personal data report: ${failed} batch(es) failed, ${done.reported} account(s) reported`);
    return done;
  }

  private async collect(): Promise<Map<string, Held>> {
    const held = new Map<string, Held>();
    await this.store.eachRecord((key, recallId, record) => {
      for (const [id, at] of idsIn(record)) {
        if (!reportable(id)) continue;
        const h = held.get(id) ?? { since: at, places: new Map<string, Set<string>>() };
        h.since = Math.min(h.since, at);
        h.places.set(recallId, (h.places.get(recallId) ?? new Set()).add(key));
        held.set(id, h);
      }
    });
    for (const [id, renewedAt] of await this.store.renewals()) {
      const h = held.get(id);
      if (h) h.renewedAt = renewedAt;
    }
    return held;
  }

  private async erase(closed: Set<string>, held: Map<string, Held>) {
    const keys = new Map<string, Set<string>>();
    for (const id of closed) {
      for (const [recallId, places] of held.get(id)!.places) keys.set(recallId, new Set([...(keys.get(recallId) ?? []), ...places]));
    }
    for (const [recallId, places] of keys) {
      await this.retry(() => this.store.rewrite(recallId, [...places], (record) => without(record, closed)));
    }
    // Last, so that a run that stops half-way finds the id again.
    for (const id of closed) await this.store.forgetAccount(id);
  }

  /** Tries again after a rate limit, an outage or a busy recall. A refused request is not repeated. */
  private async retry<T>(work: () => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await work();
      } catch (error) {
        const { status, headers } = error as Partial<Response>;
        const refused = typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
        const asked = Number(headers?.get?.('Retry-After'));
        const wait = status === 429 && asked > 0 ? asked * 1000 : WAIT_MS;
        if (refused || attempt === TRIES || wait >= this.remainingMs()) throw error;
        await this.sleep(wait);
      }
    }
  }
}
