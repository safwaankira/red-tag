import type { Answer, Step, StoredState, Truncation } from '../core/types';
import { AppError } from './errors';

/** The few key-value operations the app needs. Forge KVS in production, a Map in tests. */
export interface KV {
  get<T>(key: string): Promise<T | undefined>;
  /** With `ttlDays`, storage removes the key by itself some time after that. */
  set(key: string, value: unknown, ttlDays?: number): Promise<void>;
  /** Returns false when the key already exists. */
  setIfAbsent(key: string, value: unknown, ttlDays?: number): Promise<boolean>;
  delete(key: string): Promise<void>;
  batchGet<T>(keys: string[]): Promise<Map<string, T>>;
  batchSet(items: Array<{ key: string; value: unknown }>): Promise<void>;
  query<T>(prefix: string, cursor?: string): Promise<{ results: Array<{ key: string; value: T }>; nextCursor?: string }>;
}

export interface Recall {
  id: string;
  projectId: string;
  sourceId: string;
  /** Key at the time of the recall. The live key is always fetched by id. */
  sourceKey: string;
  wrong: string;
  instead: string;
  startedBy: string;
  startedAt: number;
  status: 'open' | 'closed';
  closedBy?: string;
  closedAt?: number;
  closedReason?: 'done' | 'decision-deleted';
  issueIds: string[];
  lastScanAt: number;
  truncated: Truncation;
  /** Tickets the last scanner could not read. */
  unknownCount: number;
}

/** One per ticket per recall. Titles are never stored. */
export interface Entry {
  recallId: string;
  projectId: string;
  issueId: string;
  issueKey: string;
  found: 'linked' | 'mention';
  state: StoredState;
  depth: number;
  path: Step[];
  /** Set when a rescan found the ticket after the recall began. */
  lateAt?: number;
  answer?: Answer;
}

export type EventType =
  | 'started'
  | 'clear'
  | 'rework'
  | 'hold'
  | 'confirm'
  | 'dismiss'
  | 'rescanned'
  | 'closed'
  | 'deleted';

export interface HistoryEvent {
  id: string;
  at: number;
  by: string | null;
  type: EventType;
  issueId?: string;
  note?: string;
  count?: number;
}

/** Everything that can hold an account id. */
export type StoredRecord = Recall | Entry | HistoryEvent;

export interface Claim {
  recallId: string;
  projectId: string;
}

const BATCH = 25;
const LOCK_STALE_MS = 60_000;

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

export class Store {
  constructor(
    private readonly kv: KV,
    private readonly now: () => number,
    private readonly sleep: (ms: number) => Promise<void>,
  ) {}

  private readonly recallKey = (projectId: string, id: string) => `recall:${projectId}:${id}`;
  private readonly entryKey = (issueId: string, recallId: string) => `issue:${issueId}:${recallId}`;

  getRecall(projectId: string, id: string) {
    return this.kv.get<Recall>(this.recallKey(projectId, id));
  }

  saveRecall(recall: Recall) {
    return this.kv.set(this.recallKey(recall.projectId, recall.id), recall);
  }

  private async all<T>(prefix: string, maxPages: number): Promise<{ values: T[]; more: boolean }> {
    const values: T[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < maxPages; page += 1) {
      const res = await this.kv.query<T>(prefix, cursor);
      values.push(...res.results.map((r) => r.value));
      cursor = res.nextCursor;
      if (!cursor) return { values, more: false };
    }
    return { values, more: true };
  }

  listRecalls(projectId: string) {
    return this.all<Recall>(`recall:${projectId}:`, 5);
  }

  async entriesForIssue(issueId: string) {
    return (await this.all<Entry>(`issue:${issueId}:`, 2)).values;
  }

  getEntry(issueId: string, recallId: string) {
    return this.kv.get<Entry>(this.entryKey(issueId, recallId));
  }

  async entriesOf(recall: Recall): Promise<Entry[]> {
    const keys = recall.issueIds.map((id) => this.entryKey(id, recall.id));
    const maps = await Promise.all(chunk(keys, BATCH).map((c) => this.kv.batchGet<Entry>(c)));
    return keys.flatMap((k) => maps.map((m) => m.get(k)).find(Boolean) ?? []);
  }

  saveEntry(entry: Entry) {
    return this.kv.set(this.entryKey(entry.issueId, entry.recallId), entry);
  }

  async saveEntries(entries: Entry[]) {
    for (const part of chunk(entries, BATCH)) {
      await this.kv.batchSet(part.map((e) => ({ key: this.entryKey(e.issueId, e.recallId), value: e })));
    }
  }

  /** Append-only: an event id can be written once. Only erasing a closed account changes one. */
  addHistory(recallId: string, event: HistoryEvent) {
    return this.kv.setIfAbsent(`hist:${recallId}:${event.id}`, event);
  }

  async history(recallId: string) {
    const { values, more } = await this.all<HistoryEvent>(`hist:${recallId}:`, 10);
    return { events: values.sort((a, b) => b.at - a.at), more };
  }

  /** At most one open recall per decision ticket. The first writer wins. */
  async claimSource(sourceId: string, claim: Claim): Promise<Claim & { mine: boolean }> {
    if (await this.kv.setIfAbsent(`open:${sourceId}`, claim)) return { ...claim, mine: true };
    const existing = await this.openClaim(sourceId);
    return existing ? { ...existing, mine: false } : this.claimSource(sourceId, claim);
  }

  openClaim(sourceId: string) {
    return this.kv.get<Claim>(`open:${sourceId}`);
  }

  releaseSource(sourceId: string) {
    return this.kv.delete(`open:${sourceId}`);
  }

  /** A short mutual exclusion for steps that read many tickets and then write. */
  async withLock<T>(name: string, work: () => Promise<T>): Promise<T> {
    const key = `lock:${name}`;
    for (let attempt = 0; ; attempt += 1) {
      if (await this.kv.setIfAbsent(key, { at: this.now() })) break;
      const held = await this.kv.get<{ at: number }>(key);
      if (held && this.now() - held.at > LOCK_STALE_MS) {
        await this.kv.delete(key);
        continue;
      }
      if (attempt >= 8) throw new AppError('busy', 'Someone else is updating this right now. Try again in a few seconds.');
      await this.sleep(700);
    }
    try {
      return await work();
    } finally {
      await this.kv.delete(key);
    }
  }

  // ---- account ids ----

  /** Every page, not just the first few: a missed record would be an account id never reported. */
  private async each<T>(prefix: string, visit: (key: string, value: T) => void) {
    let cursor: string | undefined;
    do {
      const res = await this.kv.query<T>(prefix, cursor);
      for (const { key, value } of res.results) visit(key, value);
      cursor = res.nextCursor;
    } while (cursor);
  }

  /** Visits what a half-finished start left behind too, since that can hold an account id. */
  async eachRecord(visit: (key: string, recallId: string, record: StoredRecord) => void) {
    await this.each<Recall>('recall:', (key, r) => visit(key, r.id, r));
    await this.each<Entry>('issue:', (key, e) => visit(key, e.recallId, e));
    await this.each<HistoryEvent>('hist:', (key, h) => visit(key, key.split(':')[1]!, h));
  }

  /** Reads each record again inside the recall's lock, so an answer given meanwhile is kept. */
  rewrite(recallId: string, keys: string[], change: (record: StoredRecord) => StoredRecord) {
    return this.withLock(`recall:${recallId}`, async () => {
      for (const part of chunk(keys, BATCH)) {
        const found = await this.kv.batchGet<StoredRecord>(part);
        await this.kv.batchSet([...found].map(([key, record]) => ({ key, value: change(record) })));
      }
    });
  }

  async renewals(): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    await this.each<{ renewedAt: number }>('account:', (key, v) => out.set(key.slice('account:'.length), v.renewedAt));
    return out;
  }

  renewAccount(accountId: string, renewedAt: number) {
    return this.kv.set(`account:${accountId}`, { renewedAt });
  }

  forgetAccount(accountId: string) {
    return this.kv.delete(`account:${accountId}`);
  }

  getPagePath(projectId: string) {
    return this.kv.get<string>(`page:${projectId}`);
  }

  setPagePath(projectId: string, path: string) {
    return this.kv.set(`page:${projectId}`, path);
  }

  getSample<T>(projectId: string) {
    return this.kv.get<T>(`sample:${projectId}`);
  }

  setSample(projectId: string, value: unknown) {
    return this.kv.set(`sample:${projectId}`, value);
  }
}
