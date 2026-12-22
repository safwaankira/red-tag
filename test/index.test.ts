import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeJira, MemoryKV } from '../mock/fake-jira';
import { DAILY_CALL_LIMIT, LIMIT_MESSAGE } from '../src/service/quota';

const world = vi.hoisted(() => ({ jira: undefined as any, kv: undefined as any, users: [] as string[], apps: 0, remaining: 25_000, ttls: [] as unknown[], report: undefined as any }));

vi.mock('@forge/api', async (original) => ({
  ...(await original<object>()),
  default: {
    asUser: () => ({ requestJira: (path: any, init: any) => world.jira.request(path, init) }),
    asApp: () => {
      world.apps += 1;
      throw new Error('asApp must never be used');
    },
  },
  privacy: { reportPersonalData: (accounts: any) => world.report(accounts) },
  getAppContext: () => ({ appAri: { appId: 'app-id' }, environmentAri: { environmentId: 'env-id' }, invocationRemainingTimeInMillis: () => world.remaining }),
}));

vi.mock('@forge/kvs', () => ({
  WhereConditions: { beginsWith: (value: string) => value },
  kvs: {
    get: (k: string) => world.kv.get(k),
    delete: (k: string) => world.kv.delete(k),
    async set(k: string, v: unknown, options?: { keyPolicy?: string; ttl?: unknown }) {
      if (k.startsWith('quota:')) world.ttls.push(options?.ttl);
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

afterEach(() => vi.useRealTimers());
beforeEach(() => {
  world.remaining = 25_000;
  world.ttls = [];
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

    const onIssue = { type: 'jira:issueContext', project: page.project, issue: { id: b.id, key: b.key } };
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
    expect([...world.kv.data.keys()].filter((k) => !k.startsWith('quota:'))).toEqual([]);
  });
});

describe('daily limit', () => {
  const refused = { ok: false, error: { code: 'daily_limit', message: LIMIT_MESSAGE } };
  const at = (iso: string) => vi.useFakeTimers({ toFake: ['Date'], now: new Date(iso) });
  const used = (n: number, day = '2026-12-22') => world.kv.data.set(`quota:${day}:used`, n);
  const rest = () => JSON.stringify([...world.kv.data].filter(([k]: any) => !k.startsWith('quota:')));

  it('allows exactly 500 calls, across resolvers and Rovo actions, then refuses every one before Jira', async () => {
    at('2026-12-22T10:00:00Z');
    const a = world.jira.add({ title: 'Decision' });
    expect(DAILY_CALL_LIMIT).toBe(500);
    for (let i = 0; i < 499; i += 1) await invoke('samplePlan', {});
    expect(await forge.checkTicket({ issueKey: a.key })).toMatchObject({ ok: true });

    const request = vi.spyOn(world.jira, 'request');
    const names = ['getPage', 'searchTickets', 'preview', 'startRecall', 'getRecall', 'getCounts', 'answer', 'rescan', 'closeRecall', 'getPanel', 'samplePlan', 'loadSample'];
    for (const name of names) expect(await invoke(name, { sourceKey: a.key, wrong: 'w', instead: 'i' })).toEqual(refused);
    for (const action of [forge.checkTicket, forge.listOpenRecalls, forge.traceTicket]) expect(await action({ issueKey: a.key, projectKey: 'SHOP' })).toEqual(refused);
    expect(request).not.toHaveBeenCalled();
    expect(rest()).toBe('[]');
    expect(new Set(world.ttls.map((t) => JSON.stringify(t)))).toEqual(new Set(['{"value":2,"unit":"DAYS"}']));
  });

  it('starts again at 00:00 UTC and not a moment before', async () => {
    at('2026-12-22T23:59:59.999Z');
    used(DAILY_CALL_LIMIT);
    expect(await invoke('getPage', {})).toEqual(refused);
    vi.setSystemTime(new Date('2026-12-23T00:00:00Z'));
    expect((await invoke('getPage', {})).ok).toBe(true);
    expect(world.kv.data.get('quota:2026-12-23:used')).toBe(1);
  });

  it('never lets overlapping calls through past the limit', async () => {
    at('2026-12-22T10:00:00Z');
    used(DAILY_CALL_LIMIT - 5);
    const results = await Promise.all(Array.from({ length: 20 }, () => invoke('samplePlan', {})));
    expect(results.filter((r) => r.ok)).toHaveLength(5);
  });

  it('leaves an open recall whole at the limit, still hears deletions, and carries on the next day', async () => {
    at('2026-12-22T10:00:00Z');
    const a = world.jira.add({ title: 'Decision' });
    const b = world.jira.add({ title: 'Built on it' });
    world.jira.link(a, 'Blocks', b);
    used(DAILY_CALL_LIMIT - 1);
    const { recallId } = (await invoke('startRecall', { sourceKey: a.key, wrong: 'w', instead: 'i' })).data;
    const before = rest();
    const answer = { recallId, issueId: b.id, action: 'clear', note: 'n', requestId: 'request-1' };
    expect(await invoke('answer', answer)).toEqual(refused);
    expect(await invoke('closeRecall', { recallId })).toEqual(refused);
    expect(rest()).toBe(before);
    await forge.onIssueDeleted({ issue: { id: b.id } });
    expect(world.kv.data.get(`issue:${b.id}:${recallId}`)).toMatchObject({ state: 'deleted' });
    vi.setSystemTime(new Date('2026-12-23T00:00:00Z'));
    expect((await invoke('getRecall', { recallId })).data.items).toHaveLength(1);
  });

  it('refuses the call, before Jira, when the count cannot be read', async () => {
    const request = vi.spyOn(world.jira, 'request');
    vi.spyOn(world.kv, 'get').mockRejectedValue(new Error('storage down'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await invoke('getPage', {})).toMatchObject({ ok: false, error: { code: 'unexpected' } });
    expect(request).not.toHaveBeenCalled();
  });

  it('stops asking Jira once 15 of the 25 seconds are gone', async () => {
    world.remaining = 10_000;
    const request = vi.spyOn(world.jira, 'request');
    expect(await invoke('searchTickets', { query: 'decision' })).toMatchObject({ ok: false, error: { code: 'jira_error' } });
    expect(request).not.toHaveBeenCalled();
  });
});

describe('sidebar badge', () => {
  const badge = (issue: { id: string; key: string }) => forge.badge({ extension: { issue } });
  const shows = (label: string, type: string) => ({ status: { type: 'lozenge', value: { label, type } } });
  const answer = (recallId: string, issue: { id: string }, action: string) =>
    invoke('answer', { recallId, issueId: issue.id, action, note: 'because', requestId: `request-${issue.id}-${action}` });

  async function recalled() {
    const source = world.jira.add({ title: 'Decision' });
    const a = world.jira.add({ title: 'A' });
    const b = world.jira.add({ title: 'B' });
    const mention = world.jira.add({ title: `Because of ${source.key}` });
    const other = world.jira.add({ title: 'Unrelated' });
    world.jira.link(source, 'Blocks', a);
    world.jira.link(source, 'Blocks', b);
    const { recallId } = (await invoke('startRecall', { sourceKey: source.key, wrong: 'w', instead: 'i' })).data;
    return { source, a, b, mention, other, recallId };
  }

  it('is set by a recall, follows every answer and the live status, and clears on close', async () => {
    const { a, b, mention, other, recallId } = await recalled();
    expect(await badge(a)).toEqual(shows('HELD', 'removed'));
    expect(await badge(mention)).toEqual(shows('CHECK', 'moved'));
    expect(await badge(other)).toEqual({});
    a.status = 'Done';
    expect(await badge(a)).toEqual(shows('ESCAPED', 'removed'));

    await answer(recallId, a, 'clear');
    await answer(recallId, b, 'rework');
    expect([await badge(a), await badge(b)]).toEqual([shows('CLEARED', 'success'), shows('REWORKED', 'success')]);
    await answer(recallId, mention, 'dismiss');
    expect(await badge(mention)).toEqual({});

    const late = world.jira.add({ title: 'Late' });
    world.jira.link(b, 'Blocks', late);
    expect(await badge(late)).toEqual({});
    await invoke('rescan', { recallId, requestId: 'request-rescan' });
    expect(await badge(late)).toEqual(shows('HELD', 'removed'));
    await answer(recallId, late, 'clear');
    expect((await invoke('closeRecall', { recallId })).ok).toBe(true);
    for (const issue of [a, b, mention, late]) expect(await badge(issue)).toEqual({});
  });

  it('shows the most urgent word when several recalls touch a ticket', async () => {
    const { a, b, recallId } = await recalled();
    await answer(recallId, a, 'clear');
    world.jira.link(b, 'Blocks', a);
    await invoke('startRecall', { sourceKey: b.key, wrong: 'w', instead: 'i' });
    expect(await badge(a)).toEqual(shows('HELD', 'removed'));
  });

  it('changes nothing in Jira or storage, and works at the daily limit', async () => {
    const { a } = await recalled();
    world.kv.data.set(`quota:${new Date().toISOString().slice(0, 10)}:used`, DAILY_CALL_LIMIT);
    const before = JSON.stringify([...world.kv.data]);
    const from = world.jira.calls.length;
    expect(await badge(a)).toEqual(shows('HELD', 'removed'));
    expect(world.jira.calls.slice(from).map((c: any) => c.path)).toEqual(['/issue/bulkfetch']);
    expect(JSON.stringify([...world.kv.data])).toBe(before);
  });

  it('says HELD when Jira does not answer, and never looks clear when storage fails', async () => {
    const { a } = await recalled();
    const down = vi.spyOn(world.jira, 'request').mockRejectedValue(Object.assign(new Error('consent'), { serviceKey: 'jira' }));
    expect(await badge(a)).toEqual(shows('HELD', 'removed'));
    down.mockRestore();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(world.kv, 'query').mockRejectedValue(new Error('storage down'));
    expect(await badge(a)).toEqual(shows('NOT CHECKED', 'default'));
    expect(await forge.badge({})).toEqual(shows('NOT CHECKED', 'default'));
  });
});

describe('weekly personal data report', () => {
  it('runs from the exported handler at the daily limit, and logs counts but no account id', async () => {
    const source = world.jira.add({ title: 'Decision' });
    await invoke('startRecall', { sourceKey: source.key, wrong: 'w', instead: 'i' });
    world.kv.data.set(`quota:${new Date().toISOString().slice(0, 10)}:used`, DAILY_CALL_LIMIT);
    world.report = vi.fn(async () => [{ accountId: 'user-1', status: 'closed' }]);
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await forge.reportPersonalData();
    expect(world.report).toHaveBeenCalledTimes(1);
    expect(log.mock.calls).toEqual([['Personal data report: 1 account(s) reported, 1 closed, 0 updated']]);
    expect(JSON.stringify([...world.kv.data])).not.toContain('user-1');
  });
});
