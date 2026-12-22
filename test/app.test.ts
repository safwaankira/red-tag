import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeJira, MemoryKV, type FakeIssue } from '../mock/fake-jira';
import { createApp, settle } from '../src/app';
import { SAMPLE_LABEL, STORY } from '../src/service/sample';
import type { Ctx } from '../src/service/recalls';
import type { Entry } from '../src/service/store';
import type { Api } from '../src/shared';

let jira: FakeJira;
let kv: MemoryKV;
let app: ReturnType<typeof createApp>;
let clock: number;
let remaining: number;
let slept: number[];
let ids: number;

const ctx = (extra: Partial<Ctx> = {}): Ctx => ({ accountId: 'user-1', project: { id: '10000', key: 'SHOP' }, defaultPagePath: (k) => `/jira/software/projects/${k}/apps/a/e`, ...extra });
const call = <K extends keyof Api>(name: K, payload: unknown = {}, c = ctx()): Promise<Api[K]['out']> => app.handlers[name](c, payload) as Promise<Api[K]['out']>;
const rid = () => `request-${(ids += 1)}`;
const words = { wrong: 'Any script can read the token', instead: 'Use httpOnly cookies' };

beforeEach(() => {
  jira = new FakeJira();
  kv = new MemoryKV();
  clock = 1_800_000_000_000;
  remaining = 25_000;
  slept = [];
  ids = 0;
  app = createApp({
    request: jira.request,
    kv,
    now: () => (clock += 1),
    sleep: async (ms) => {
      slept.push(ms);
      await new Promise((r) => setTimeout(r, 1));
    },
    newId: () => `recall-${(ids += 1)}-xyz`,
    remainingMs: () => remaining,
  });
});

/** decision -> a -> b (sub-task), decision -> c (Done), d mentions the decision, e is a lookalike. */
function story() {
  const decision = jira.add({ title: 'Decision' });
  const a = jira.add({ title: 'A' });
  const b = jira.add({ title: 'B', subtask: true, parentId: a.id });
  const c = jira.add({ title: 'C', status: 'Done' });
  const d = jira.add({ title: 'D', description: `Because of ${decision.key}.` });
  const e = jira.add({ title: 'E', description: `Vendor job ${decision.key}0` });
  jira.link(decision, 'Blocks', a);
  jira.link(decision, 'Relates', c);
  return { decision, a, b, c, d, e };
}
const start = async (source: FakeIssue) => (await call('startRecall', { sourceKey: source.key, ...words })).recallId;
const answer = (recallId: string, issue: FakeIssue, action: string, note = 'because', requestId = rid()) => call('answer', { recallId, issueId: issue.id, action, note, requestId });
const failure = async (work: Promise<unknown>) => work.then(() => 'no error', (e) => e.code as string);

describe('preview and start', () => {
  it('counts what Jira shows against what the trace finds', async () => {
    const s = story();
    const p = await call('preview', { sourceKey: s.decision.key });
    expect([p.directCount, p.tagged.map((t) => t.key), p.suspects.map((t) => t.key)]).toEqual([2, [s.a.key, s.c.key, s.b.key], [s.d.key]]);
    expect([...kv.data.keys()]).toEqual([]);
  });

  it('finds children that have no sub-task link, as in an epic', async () => {
    const epic = jira.add({ title: 'Epic' });
    const child = jira.add({ title: 'Child', parentId: epic.id });
    expect((await call('preview', { sourceKey: epic.key })).tagged.map((t) => [t.key, t.path[0]?.phrase])).toEqual([[child.key, 'has child']]);
  });

  it('reports hidden tickets as a count only', async () => {
    const s = story();
    jira.hidden.add(s.a.id);
    const p = await call('preview', { sourceKey: s.decision.key });
    expect(p.unknownCount).toBe(1);
    expect(JSON.stringify(p)).not.toContain(s.a.key + '"');
  });

  it('stays within the cap on a large site and within storage limits', async () => {
    const source = jira.add({ title: 'Big' });
    for (let i = 0; i < 250; i += 1) jira.add({ title: `Child ${i}`, parentId: source.id });
    const p = await call('preview', { sourceKey: source.key });
    expect([p.tagged.length, p.truncated.issues]).toEqual([200, true]);
    const recallId = await start(source);
    expect((await call('getRecall', { recallId })).items).toHaveLength(200);
    expect(kv.largest).toBeLessThan(240 * 1024);
  });

  it('starts one recall for a double click', async () => {
    const s = story();
    const [x, y] = await Promise.all([call('startRecall', { sourceKey: s.decision.key, ...words }), call('startRecall', { sourceKey: s.decision.key, ...words })]);
    expect(x.recallId).toBe(y.recallId);
    expect([x.existed, y.existed].sort()).toEqual([false, true]);
    expect((await call('getPage')).recalls).toHaveLength(1);
  });

  it('recovers when an earlier start died before saving', async () => {
    const s = story();
    kv.data.set(`open:${s.decision.id}`, { recallId: 'half-made-1', projectId: '10000' });
    expect(await call('startRecall', { sourceKey: s.decision.key, ...words })).toMatchObject({ recallId: 'half-made-1', existed: false });
  });

  it('validates input and refuses without edit permission, writing nothing', async () => {
    const s = story();
    expect(await failure(call('startRecall', { sourceKey: s.decision.key, wrong: ' ', instead: 'x' }))).toBe('bad_input');
    expect(await failure(call('startRecall', { sourceKey: '../etc', ...words }))).toBe('bad_input');
    expect(await failure(call('startRecall', { sourceKey: 'SHOP-999', ...words }))).toBe('not_found');
    jira.denied.add('EDIT_ISSUES');
    expect(await failure(call('startRecall', { sourceKey: s.decision.key, ...words }))).toBe('no_permission');
    expect(kv.data.size).toBe(0);
  });

  it('uses the ticket from the panel context, not the payload', async () => {
    const s = story();
    const p = await call('preview', { sourceKey: s.e.key }, ctx({ issueId: s.decision.id }));
    expect(p.source.key).toBe(s.decision.key);
  });

  it('refuses a decision from another project', async () => {
    jira.projects['10001'] = 'OPS';
    const other = jira.add({ title: 'Other', projectId: '10001' });
    expect(await failure(call('startRecall', { sourceKey: other.key, ...words }))).toBe('bad_input');
  });
});

describe('recall', () => {
  it('shows ESCAPED live when a held ticket is finished', async () => {
    const s = story();
    const recallId = await start(s.decision);
    const view = async (i: FakeIssue) => (await call('getRecall', { recallId })).items.find((x) => x.issueId === i.id)?.view;
    expect([await view(s.c), await view(s.a)]).toEqual(['ESCAPED', 'HELD']);
    s.a.status = 'Done';
    expect(await view(s.a)).toBe('ESCAPED');
    expect((await call('getPage')).recalls[0]).toMatchObject({ total: 4, answered: 0, escaped: 2 });
  });

  it('refuses to close until every ticket has an answer, then closes', async () => {
    const s = story();
    const recallId = await start(s.decision);
    expect(await failure(call('closeRecall', { recallId }))).toBe('gate');
    await answer(recallId, s.a, 'clear');
    await answer(recallId, s.b, 'rework');
    expect(await failure(call('closeRecall', { recallId }))).toBe('gate'); // escaped + suspect left
    await answer(recallId, s.c, 'rework');
    expect(await failure(call('closeRecall', { recallId }))).toBe('gate'); // suspect left
    await answer(recallId, s.d, 'dismiss', '');
    await call('closeRecall', { recallId });
    expect((await call('getRecall', { recallId })).status).toBe('closed');
    expect(await call('closeRecall', { recallId })).toEqual({ closed: true });
    expect(await failure(answer(recallId, s.a, 'hold'))).toBe('closed');
    expect((await start(s.decision)) === recallId).toBe(false);
  });

  it('catches a ticket linked just before closing', async () => {
    const s = story();
    const recallId = await start(s.decision);
    for (const i of [s.a, s.b, s.c]) await answer(recallId, i, 'clear');
    await answer(recallId, s.d, 'dismiss');
    jira.link(s.b, 'Blocks', s.e);
    await expect(call('closeRecall', { recallId })).rejects.toThrow(/last check found 1 more/);
    expect((await call('getRecall', { recallId })).items.find((i) => i.issueId === s.e.id)).toMatchObject({ view: 'HELD', late: true });
  });

  it('rescans: marks late tickets, upgrades linked mentions, keeps answers', async () => {
    const s = story();
    const recallId = await start(s.decision);
    await answer(recallId, s.a, 'clear');
    const late = jira.add({ title: 'Late' });
    jira.link(s.a, 'Blocks', late);
    jira.link(s.a, 'Blocks', s.d);
    expect((await call('getCounts', { recallId })).untracked).toBe(2);
    const requestId = rid();
    expect(await call('rescan', { recallId, requestId })).toEqual({ added: 2 });
    expect(await call('rescan', { recallId, requestId })).toEqual({ added: 0 });
    const items = Object.fromEntries((await call('getRecall', { recallId })).items.map((i) => [i.issueId, i]));
    expect(items[late.id]).toMatchObject({ view: 'HELD', late: true });
    expect(items[s.d.id]).toMatchObject({ view: 'HELD', found: 'linked' });
    expect(items[s.a.id]).toMatchObject({ view: 'CLEARED', late: false });
    expect(await call('getCounts', { recallId })).toMatchObject({ linked: 2, found: 5, untracked: 0 });
  });

  it('treats a double-clicked answer as one, and records it once', async () => {
    const s = story();
    const recallId = await start(s.decision);
    const requestId = rid();
    const both = await Promise.all([answer(recallId, s.a, 'clear', 'CSS only', requestId), answer(recallId, s.a, 'clear', 'CSS only', requestId)]);
    expect(both).toEqual([{ view: 'CLEARED' }, { view: 'CLEARED' }]);
    expect((await call('getRecall', { recallId })).history.filter((h) => h.type === 'clear')).toHaveLength(1);
    expect(await failure(answer(recallId, s.a, 'rework'))).toBe('already_answered');
  });

  it('keeps every step in the history when an answer is taken back', async () => {
    const s = story();
    const recallId = await start(s.decision);
    await answer(recallId, s.a, 'clear', 'first');
    await answer(recallId, s.a, 'hold', '');
    await answer(recallId, s.a, 'rework', 'second');
    const { history } = await call('getRecall', { recallId });
    expect(history.map((h) => [h.type, h.by, h.note])).toEqual([['rework', 'Priya Shah', 'second'], ['hold', 'Priya Shah', undefined], ['clear', 'Priya Shah', 'first'], ['started', 'Priya Shah', undefined]]);
  });

  it('checks edit permission on the ticket itself before any state change', async () => {
    const s = story();
    const recallId = await start(s.decision);
    const before = structuredClone(kv.data);
    jira.readOnly.add(s.a.id);
    expect(await failure(answer(recallId, s.a, 'clear'))).toBe('no_permission');
    jira.denied.add('EDIT_ISSUES');
    expect(await failure(call('rescan', { recallId, requestId: rid() }))).toBe('no_permission');
    expect(await failure(call('closeRecall', { recallId }))).toBe('no_permission');
    expect(await failure(call('loadSample'))).toBe('no_permission');
    expect(kv.data).toEqual(before);
  });

  it('rejects malformed ids, unknown actions and tickets outside the recall', async () => {
    const s = story();
    const recallId = await start(s.decision);
    expect(await failure(call('getRecall', { recallId: 'a:b' }))).toBe('bad_input');
    expect(await failure(answer(recallId, s.a, 'constructor'))).toBe('bad_input');
    expect(await failure(answer(recallId, s.e, 'clear'))).toBe('not_found');
    expect(await failure(call('getRecall', { recallId }, ctx({ project: { id: '10001', key: 'OPS' } })))).toBe('not_found');
  });

  it('never sends the key, title or note of a ticket the viewer cannot read', async () => {
    const s = story();
    s.a.title = 'Secret title';
    const recallId = await start(s.decision);
    await answer(recallId, s.a, 'clear', 'Secret note');
    jira.hidden.add(s.a.id);
    const view = await call('getRecall', { recallId });
    const json = JSON.stringify(view);
    for (const secret of ['Secret title', 'Secret note', `"${s.a.key}"`, s.a.id]) expect(json).not.toContain(secret);
    expect(view.items.filter((i) => i.ticket === null)).toHaveLength(1);
    expect(view.items.find((i) => i.issueId === s.b.id)?.path[0]?.key).toBeNull();
    // Titles are not in storage at all.
    expect(JSON.stringify([...kv.data.values()])).not.toContain('Secret title');
  });

  it('blocks closing on a held ticket the viewer cannot read', async () => {
    const s = story();
    const recallId = await start(s.decision);
    jira.hidden.add(s.a.id);
    await expect(call('closeRecall', { recallId })).rejects.toThrow(/You cannot see 1 of them/);
  });

  it('hides a recall whose decision the viewer cannot read', async () => {
    const s = story();
    const recallId = await start(s.decision);
    jira.hidden.add(s.decision.id);
    expect(await call('getPage')).toMatchObject({ recalls: [], hiddenCount: 1 });
    expect(await failure(call('getRecall', { recallId }))).toBe('not_found');
    const panel = await call('getPanel', {}, ctx({ issueId: s.a.id }));
    expect(panel.tags[0]).toMatchObject({ view: 'HELD', decision: null });
    expect(JSON.stringify(panel)).not.toContain(words.wrong);
  });

  it('does not stay open for ever when Jira tickets are deleted', async () => {
    const s = story();
    const recallId = await start(s.decision);
    jira.issues.delete(s.a.id);
    await app.recalls.issueDeleted(s.a.id);
    for (const i of [s.b, s.c]) await answer(recallId, i, 'clear');
    await answer(recallId, s.d, 'dismiss');
    expect(await call('closeRecall', { recallId })).toEqual({ closed: true });
    const second = await start(s.decision);
    await app.recalls.issueDeleted(s.decision.id);
    expect(kv.data.get(`recall:10000:${second}`)).toMatchObject({ status: 'closed', closedReason: 'decision-deleted' });
    expect(kv.data.has(`open:${s.decision.id}`)).toBe(false);
  });
});

describe('panel', () => {
  it('shows the tag with its evidence, and answers without trusting the payload', async () => {
    const s = story();
    const recallId = await start(s.decision);
    const c = ctx({ issueId: s.b.id });
    const panel = await call('getPanel', {}, c);
    expect(panel.tags[0]).toMatchObject({ view: 'HELD', startedBy: 'Priya Shah', path: [{ phrase: 'blocks', key: s.a.key }, { phrase: 'has sub-task', key: s.b.key }], recallPath: `/jira/software/projects/SHOP/apps/a/e/recall/${recallId}` });
    await call('answer', { recallId, issueId: s.a.id, action: 'clear', note: 'n', requestId: rid() }, c);
    expect((kv.data.get(`issue:${s.b.id}:${recallId}`) as Entry).state).toBe('cleared');
    expect((kv.data.get(`issue:${s.a.id}:${recallId}`) as Entry).state).toBe('held');
  });

  it('links the decision to its recall and leaves other tickets clean', async () => {
    const s = story();
    const recallId = await start(s.decision);
    expect((await call('getPanel', {}, ctx({ issueId: s.decision.id }))).ownRecall).toMatchObject({ recallId, total: 4, answered: 0 });
    expect(await call('getPanel', {}, ctx({ issueId: s.e.id }))).toMatchObject({ tags: [], ownRecall: null });
  });

  it('prefers the page address learned from a real visit', async () => {
    const s = story();
    await call('getPage', {}, ctx({ pagePath: '/jira/software/c/projects/SHOP/apps/x/y' }));
    const recallId = await start(s.decision);
    expect((await call('getPanel', {}, ctx({ issueId: s.a.id }))).tags[0]?.recallPath).toBe(`/jira/software/c/projects/SHOP/apps/x/y/recall/${recallId}`);
  });
});

describe('Jira limits', () => {
  it('waits for Retry-After, then succeeds', async () => {
    const s = story();
    jira.throttle = ['2', null];
    await call('searchTickets', { query: s.decision.key });
    expect(slept[0]).toBeGreaterThanOrEqual(2000);
    expect(slept).toHaveLength(2);
  });

  it('gives up with a clear message when there is no time to wait', async () => {
    jira.throttle = ['60'];
    await expect(call('searchTickets', { query: 'x' })).rejects.toThrow('Try again in 60 seconds');
  });

  it('searches safely', async () => {
    const s = story();
    s.a.title = 'Cookie banner';
    expect((await call('searchTickets', { query: 'cook" OR project = X' })).length).toBe(0);
    expect((await call('searchTickets', { query: 'cook' })).map((t) => t.key)).toEqual([s.a.key]);
    expect((await call('searchTickets', { query: s.a.key.toLowerCase() })).map((t) => t.key)).toEqual([s.a.key]);
    expect(jira.calls.filter((c) => c.path === '/search/jql').every((c) => !/OR project/.test(c.body.jql))).toBe(true);
  });

  it('passes the consent error through to Forge and hides unexpected ones', async () => {
    const consent = Object.assign(new Error('Authentication Required'), { serviceKey: 'k' });
    await expect(settle('x', async () => Promise.reject(consent))).rejects.toBe(consent);
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await settle('x', async () => Promise.reject(new Error('Secret title')))).toMatchObject({ ok: false, error: { code: 'unexpected' } });
    expect(JSON.stringify(log.mock.calls)).not.toContain('Secret title');
    log.mockRestore();
  });
});

describe('sample story', () => {
  it('builds a story that traces to 4 levels with one escaped, one suspect and no lookalike', async () => {
    const done = await call('loadSample');
    expect(done).toMatchObject({ done: true, created: 14, total: 14, notes: [] });
    expect([...jira.issues.values()].every((i) => i.labels?.includes(SAMPLE_LABEL))).toBe(true);
    const p = await call('preview', { sourceKey: done.sourceKey });
    expect([p.directCount, p.tagged.length, Math.max(...p.tagged.map((t) => t.depth)), p.suspects.length]).toEqual([4, 8, 4, 1]);
    expect(p.tagged.filter((t) => t.done)).toHaveLength(1);
    expect(p.truncated).toEqual({ issues: false, depth: false, mentions: false });
    expect(p.suspects[0]?.title).toMatch(/help page/);
  });

  it('creates nothing twice on a double click or a second visit', async () => {
    await Promise.all([call('loadSample'), call('loadSample')]);
    await call('loadSample');
    expect([jira.issues.size, jira.links.length]).toEqual([14, STORY.filter((s) => s.linkedTo).length]);
  });

  it('stops when time runs out and picks up where it left off', async () => {
    remaining = 5000;
    expect(await call('loadSample')).toMatchObject({ done: false, created: 0 });
    remaining = 25_000;
    expect(await call('loadSample')).toMatchObject({ done: true, created: 14 });
  });

  it('copes with no sub-tasks, no labels, renamed types and odd link types', async () => {
    jira.issueTypes = [{ id: '1', name: 'Bug', subtask: false, hierarchyLevel: 0 }, { id: '2', name: 'Aufgabe', subtask: false, hierarchyLevel: 0 }];
    jira.requiredFields = { '1': ['customfield_1'] };
    jira.noLabels = true;
    jira.linkTypes = [{ id: '9', name: 'Implements', inward: 'is implemented by', outward: 'implements' }];
    const done = await call('loadSample');
    expect(done.done).toBe(true);
    expect(done.notes).toHaveLength(3);
    expect([...jira.issues.values()].every((i) => i.type === 'Aufgabe')).toBe(true);
    const p = await call('preview', { sourceKey: done.sourceKey });
    expect([p.tagged.length, p.tagged[0]?.path[0]?.phrase]).toEqual([8, 'is implemented by']);
  });

  it('explains itself when linking is off', async () => {
    jira.linkTypes = [];
    expect(await failure(call('loadSample'))).toBe('setup');
    expect(jira.issues.size).toBe(0);
  });
});

describe('Rovo actions', () => {
  const rovo = () => app.rovo({ defaultPagePath: () => null });
  it('answers from data and writes nothing', async () => {
    const s = story();
    const recallId = await start(s.decision);
    const before = structuredClone(kv.data);
    jira.calls = [];
    const held = await rovo().checkTicket({ issueKey: s.b.key });
    expect(held.openRecalls?.[0]).toMatchObject({ state: 'HELD', whyIncluded: `${s.decision.key} blocks ${s.a.key}, which has sub-task ${s.b.key}` });
    expect((await rovo().checkTicket({ context: { jira: { issueKey: s.decision.key } } })).isRecalledDecision).toBe(true);
    expect((await rovo().checkTicket({ issueKey: s.e.key })).answer).toMatch(/No open recall/);
    expect((await rovo().checkTicket({ issueKey: 'SHOP-999' })).found).toBe(false);
    expect(await rovo().listOpen({ projectKey: 'shop' })).toMatchObject({ openRecallCount: 1, openRecalls: [{ ticketsInRecall: 4, answered: 0, finishedWithoutAnswer: 1 }] });
    expect(await rovo().traceTicket({ issueKey: s.decision.key })).toMatchObject({ linkedDirectlyInJira: 2, foundByFullTrace: 3, complete: true });
    expect(await failure(rovo().checkTicket({ issueKey: 'nonsense' }))).toBe('bad_input');
    expect(kv.data).toEqual(before);
    expect(jira.calls.every((c) => c.method === 'GET' || ['/issue/bulkfetch', '/search/jql'].includes(c.path))).toBe(true);
    expect(recallId).toBeTruthy();
  });
});
