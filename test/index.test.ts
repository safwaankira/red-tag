import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeJira, MemoryKV } from '../mock/fake-jira';

const world = vi.hoisted(() => ({ jira: undefined as any, kv: undefined as any, users: [] as string[], apps: 0 }));

vi.mock('@forge/api', async (original) => ({
  ...(await original<object>()),
  default: {
    asUser: () => ({ requestJira: (path: any, init: any) => world.jira.request(path, init) }),
    asApp: () => {
      world.apps += 1;
      throw new Error('asApp must never be used');
    },
  },
  getAppContext: () => ({ appAri: { appId: 'app-id' }, environmentAri: { environmentId: 'env-id' }, invocationRemainingTimeInMillis: () => 25_000 }),
}));

vi.mock('@forge/kvs', () => ({
  WhereConditions: { beginsWith: (value: string) => value },
  kvs: {
    get: (k: string) => world.kv.get(k),
    delete: (k: string) => world.kv.delete(k),
    async set(k: string, v: unknown, options?: { keyPolicy?: string }) {
      if (options?.keyPolicy !== 'FAIL_IF_EXISTS') return world.kv.set(k, v);
      if (!(await world.kv.setIfAbsent(k, v))) throw Object.assign(new Error('exists'), { code: 'KEY_CONFLICT' });
    },
    async batchGet(items: Array<{ key: string }>) {
      const found = await world.kv.batchGet(items.map((i) => i.key));
      return {
        successfulKeys: [...found].map(([key, value]: any) => ({ key, value })),
        failedKeys: items.filter((i) => !found.has(i.key)).map((i) => ({ key: i.key, error: { code: 'KEY_NOT_FOUND', message: '' } })),
      };
    },
    async batchSet(items: any[]) {
      await world.kv.batchSet(items);
      return { successfulKeys: [], failedKeys: [] };
    },
    query() {
      let prefix = '';
      let after: string | undefined;
      const q: any = { where: (_: string, p: string) => ((prefix = p), q), limit: () => q, cursor: (c: string) => ((after = c), q), getMany: () => world.kv.query(prefix, after) };
      return q;
    },
  },
}));

const forge = await import('../src/index');

const page = { type: 'jira:projectPage', project: { id: '10000', key: 'SHOP', type: 'software' }, location: 'https://x.atlassian.net/jira/software/c/projects/SHOP/apps/app-id/env-id/recall/abc?x=1' };
// Forge passes the signed-in user as a second argument, apart from anything the browser sent.
const invoke = (functionKey: string, payload: object, extension: object = page) =>
  forge.handler({ call: { functionKey, payload }, context: { accountId: 'intruder', extension } } as any, { principal: { accountId: 'user-1' } }) as Promise<any>;

beforeEach(() => {
  world.jira = new FakeJira();
  world.kv = new MemoryKV();
});

describe('Forge wiring', () => {
  it('runs a recall through the exported handler, as the user, with the context Forge supplies', async () => {
    const a = world.jira.add({ title: 'Decision' });
    const b = world.jira.add({ title: 'Built on it' });
    world.jira.link(a, 'Blocks', b);
    expect((await invoke('getPage', {})).data.recalls).toEqual([]);
    expect(world.kv.data.get('page:10000')).toBe('/jira/software/c/projects/SHOP/apps/app-id/env-id');

    const started = await invoke('startRecall', { sourceKey: a.key, wrong: 'w', instead: 'i', accountId: 'intruder', project: { id: '666' } });
    expect(started.ok).toBe(true);
    const { recallId } = started.data;
    expect(world.kv.data.get(`recall:10000:${recallId}`)).toMatchObject({ startedBy: 'user-1', projectId: '10000' });

    const onIssue = { type: 'jira:issuePanel', project: page.project, issue: { id: b.id, key: b.key } };
    expect((await invoke('getPanel', {}, onIssue)).data.tags[0].view).toBe('HELD');
    await forge.onIssueDeleted({ issue: { id: b.id } });
    expect(world.kv.data.get(`issue:${b.id}:${recallId}`)).toMatchObject({ state: 'deleted' });
    expect(world.apps).toBe(0);
  });

  it('returns errors as values and refuses a call without a user or project', async () => {
    expect(await invoke('startRecall', { sourceKey: 'nope' })).toMatchObject({ ok: false, error: { code: 'bad_input' } });
    expect(await invoke('getPage', {}, {})).toMatchObject({ ok: false, error: { code: 'no_permission' } });
  });

  it('serves the three Rovo actions', async () => {
    const a = world.jira.add({ title: 'Decision' });
    expect(await forge.checkTicket({ issueKey: a.key })).toMatchObject({ ok: true, data: { found: true } });
    expect(await forge.traceTicket({ issueKey: a.key })).toMatchObject({ ok: true, data: { foundByFullTrace: 0 } });
    expect(await forge.listOpenRecalls({ projectKey: 'SHOP' })).toMatchObject({ ok: true, data: { openRecallCount: 0 } });
    expect(world.kv.data.size).toBe(0);
  });
});
