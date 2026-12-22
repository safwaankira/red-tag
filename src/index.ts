import api, { getAppContext, privacy } from '@forge/api';
import { kvs, WhereConditions } from '@forge/kvs';
import Resolver from '@forge/resolver';
import { createApp, settle } from './app';
import type { Api } from './shared';
import type { Requester } from './service/jira';
import type { Ctx } from './service/recalls';
import { AppError } from './service/errors';
import type { KV } from './service/store';

const ttl = (value: number) => ({ ttl: { value, unit: 'DAYS' as const } });

const kv: KV = {
  get: (key) => kvs.get(key),
  set: (key, value, ttlDays) => kvs.set(key, value, ttlDays ? ttl(ttlDays) : undefined),
  async setIfAbsent(key, value, ttlDays) {
    try {
      await kvs.set(key, value, { keyPolicy: 'FAIL_IF_EXISTS', ...(ttlDays ? ttl(ttlDays) : {}) });
      return true;
    } catch (error) {
      if ((error as { code?: string }).code === 'KEY_CONFLICT') return false;
      throw error;
    }
  },
  delete: (key) => kvs.delete(key),
  async batchGet<T>(keys: string[]) {
    if (keys.length === 0) return new Map<string, T>();
    const res = await kvs.batchGet<T>(keys.map((key) => ({ key })));
    // A missing key is expected; any other failure must not look like missing data.
    const failed = res.failedKeys.find((f) => f.error.code !== 'NOT_FOUND' && f.error.code !== 'KEY_NOT_FOUND');
    if (failed) throw new Error(`Storage read failed: ${failed.error.code}`);
    return new Map(res.successfulKeys.filter((r) => r.value !== undefined).map((r) => [r.key, r.value]));
  },
  async batchSet(items) {
    if (items.length === 0) return;
    const res = await kvs.batchSet(items);
    if (res.failedKeys.length > 0) throw new Error(`Storage write failed: ${res.failedKeys[0]?.error.code}`);
  },
  async query<T>(prefix: string, cursor?: string) {
    let query = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) query = query.cursor(cursor);
    const res = await query.getMany<T>();
    return { results: res.results, ...(res.nextCursor ? { nextCursor: res.nextCursor } : {}) };
  },
};

const request: Requester = (path, init) => api.asUser().requestJira(path, init);

/**
 * Forge stops a resolver or action after 25 seconds and the manifest cannot shorten that.
 * Holding back 10 makes the app give up on Jira after 15, with time left to answer cleanly.
 */
const HELD_BACK_MS = 10_000;

const app = createApp({
  request,
  kv,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  newId: () => crypto.randomUUID(),
  remainingMs: () => getAppContext().invocationRemainingTimeInMillis() - HELD_BACK_MS,
});

const PAGE_PATH = /^\/jira\/[A-Za-z0-9/_-]*\/apps\/[A-Za-z0-9-]+\/[A-Za-z0-9-]+/;

function defaultPagePath(projectType: string) {
  return (projectKey: string) => {
    const { appAri, environmentAri } = getAppContext();
    if (!appAri?.appId || !environmentAri?.environmentId) return null;
    return `/jira/${projectType}/projects/${projectKey}/apps/${appAri.appId}/${environmentAri.environmentId}`;
  };
}

/** The resolver context is set by Forge and cannot be changed in the browser. The payload can. */
function toCtx(context: Record<string, any>): Ctx {
  const { accountId, extension } = context;
  const project = extension?.project;
  if (!accountId || !project?.id || !project?.key) throw new AppError('no_permission', 'Sign in to Jira and open this from a project or a ticket.');
  let pagePath: string | undefined;
  if (extension.type === 'jira:projectPage' && typeof extension.location === 'string') {
    try {
      pagePath = PAGE_PATH.exec(new URL(extension.location).pathname)?.[0];
    } catch {
      pagePath = undefined;
    }
  }
  return {
    accountId: String(accountId),
    project: { id: String(project.id), key: String(project.key) },
    ...(extension.issue?.id ? { issueId: String(extension.issue.id) } : {}),
    ...(pagePath ? { pagePath } : {}),
    defaultPagePath: defaultPagePath(/^[a-z]+$/.test(project.type) ? project.type : 'software'),
  };
}

const resolver = new Resolver();
for (const name of Object.keys(app.handlers) as Array<keyof Api>) {
  resolver.define(name, ({ payload, context }) => settle<unknown>(name, () => app.guard('call', async () => app.handlers[name](toCtx(context), payload ?? {}))));
}
export const handler = resolver.getDefinitions();

const rovo = app.rovo({ defaultPagePath: defaultPagePath('software') });
export const checkTicket = (payload: any) => settle('check-ticket', () => app.guard('call', () => rovo.checkTicket(payload)));
export const listOpenRecalls = (payload: any) => settle('list-open-recalls', () => app.guard('call', () => rovo.listOpen(payload)));
export const traceTicket = (payload: any) => settle('trace-ticket', () => app.guard('call', () => rovo.traceTicket(payload)));

/**
 * Jira calls this to fill in the sidebar row, before anyone opens it. No status means no recall
 * touches the ticket, so a failure must say something else.
 */
export const badge = async (payload: { extension?: { issue?: { id?: string } } }) => {
  const id = String(payload.extension?.issue?.id ?? '');
  const lozenge = (label: string, type: string) => ({ status: { type: 'lozenge', value: { label, type } } });
  try {
    if (!/^\d+$/.test(id)) throw new TypeError('no ticket id');
    const found = await app.guard('event', () => app.recalls.badge(id));
    return found ? lozenge(found.label, found.type) : {};
  } catch (error) {
    console.error(`badge failed: ${error instanceof Error ? error.name : 'unknown error'}`);
    return lozenge('NOT CHECKED', 'default');
  }
};

export const onIssueDeleted = async (event: { issue?: { id?: string } }) => {
  const id = event.issue?.id;
  if (id && /^\d+$/.test(String(id))) await app.guard('event', () => app.recalls.issueDeleted(String(id)));
};

/** Weekly. Counts only: account ids must not reach the logs. */
export const reportPersonalData = async () => {
  const { reported, closed, updated } = await app.guard('event', () => app.privacy.run(privacy.reportPersonalData));
  console.log(`Personal data report: ${reported} account(s) reported, ${closed} closed, ${updated} updated`);
};
