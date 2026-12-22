import type { Api, Result } from './shared';
import { AppError } from './service/errors';
import { Jira, type Requester } from './service/jira';
import { Recalls, type Ctx, type Deps } from './service/recalls';
import { Privacy } from './service/privacy';
import { Quota } from './service/quota';
import { Rovo } from './service/rovo';
import { Sample } from './service/sample';
import { Store, type KV } from './service/store';

export interface Platform {
  request: Requester;
  kv: KV;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  newId: () => string;
  remainingMs: () => number;
}

export function createApp(platform: Platform) {
  const { request, kv, now, sleep, newId, remainingMs } = platform;
  const deps: Deps = { jira: new Jira(request, { sleep, remainingMs }), store: new Store(kv, now, sleep), now, newId };
  const recalls = new Recalls(deps);
  const sample = new Sample(deps);
  const privacy = new Privacy(deps.store, now, sleep, remainingMs);
  const quota = new Quota(kv, now);

  /**
   * Every entry point goes through here. A person's call is counted, or refused before any
   * work starts, so a refused call has changed nothing. What Jira itself asks for is not counted.
   * The weekly personal data report must run whatever the day's count is.
   * Dropping a delete event would keep a recall open for ever. The sidebar badge runs on every
   * ticket view: counted, browsing would use up the day, and counting costs more than the answer.
   */
  const guard = async <T>(kind: 'call' | 'event', work: () => Promise<T>): Promise<T> => {
    if (kind === 'call') await quota.spend();
    return work();
  };

  const handlers: { [K in keyof Api]: (ctx: Ctx, payload: any) => Promise<Api[K]['out']> } = {
    getPage: (ctx) => recalls.page(ctx),
    searchTickets: (ctx, p) => recalls.search(ctx, p),
    preview: (ctx, p) => recalls.preview(ctx, p),
    startRecall: (ctx, p) => recalls.start(ctx, p),
    getRecall: (ctx, p) => recalls.view(ctx, p),
    getCounts: (ctx, p) => recalls.counts(ctx, p),
    answer: (ctx, p) => recalls.answer(ctx, p),
    rescan: (ctx, p) => recalls.rescan(ctx, p),
    closeRecall: (ctx, p) => recalls.close(ctx, p),
    getPanel: (ctx) => recalls.panel(ctx),
    samplePlan: async (ctx) => sample.plan(ctx),
    loadSample: (ctx) => sample.load(ctx, remainingMs),
  };
  return { guard, recalls, privacy, handlers, rovo: (ctx: Pick<Ctx, 'defaultPagePath'>) => new Rovo(deps, recalls, ctx) };
}

/** Forge must see this error itself: it is how the person gets asked to allow access. */
const needsConsent = (error: unknown) => error instanceof Error && 'serviceKey' in error;

export async function settle<T>(name: string, work: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    if (needsConsent(error)) throw error;
    if (error instanceof AppError) return { ok: false, error: { code: error.code, message: error.message } };
    // Name and type only. Messages can hold ticket text, which must not reach the logs.
    console.error(`${name} failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    return { ok: false, error: { code: 'unexpected', message: 'Something went wrong. Nothing was lost; try again.' } };
  }
}
