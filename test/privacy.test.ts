import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeJira, MemoryKV } from '../mock/fake-jira';
import { createApp } from '../src/app';
import { FORMER_USER, REPORT_BATCH, type Report } from '../src/service/privacy';
import type { Ctx } from '../src/service/recalls';

let jira: FakeJira;
let kv: MemoryKV;
let app: ReturnType<typeof createApp>;
let clock: number;
let slept: number[];
let sent: Array<Array<{ accountId: string; updatedAt: string }>>;

beforeEach(() => {
  jira = new FakeJira();
  jira.users = { ann: 'Ann Lee', bob: 'Bob Ray' };
  kv = new MemoryKV();
  clock = Date.UTC(2026, 11, 1);
  slept = [];
  sent = [];
  app = createApp({
    request: jira.request,
    kv,
    now: () => (clock += 1000),
    sleep: async (ms) => void slept.push(ms),
    newId: () => crypto.randomUUID(),
    remainingMs: () => 800_000,
  });
});

const ctx = (accountId: string): Ctx => ({ accountId, project: { id: '10000', key: 'SHOP' }, defaultPagePath: () => null });
/** Stands in for Atlassian: answers with the given status for each id it knows. */
const atlassian = (statuses: Record<string, 'closed' | 'updated'> = {}): Report => async (accounts) => {
  sent.push(accounts);
  return accounts.flatMap(({ accountId }) => (statuses[accountId] ? [{ accountId, status: statuses[accountId]! }] : []));
};
const stored = () => JSON.stringify([...kv.data]);
const refusal = (status: number, headers = {}) => new Response('{}', { status, headers });

/** Ann starts a recall, Bob answers its one ticket, Ann closes it. */
async function closedRecall() {
  const source = jira.add({ title: 'Decision' });
  const built = jira.add({ title: 'Built on it' });
  jira.link(source, 'Blocks', built);
  const { recallId } = await app.handlers.startRecall(ctx('ann'), { sourceKey: source.key, wrong: 'w', instead: 'i' });
  await app.handlers.answer(ctx('bob'), { recallId, issueId: built.id, action: 'rework', note: 'Moved over', requestId: 'request-1' });
  await app.handlers.closeRecall(ctx('ann'), { recallId });
  return { recallId, built };
}
const view = (recallId: string) => app.handlers.getRecall(ctx('bob'), { recallId });

/** One history entry per account, enough to fill several pages of storage. */
const crowd = (n: number) => {
  for (let i = 0; i < n; i += 1) kv.data.set(`hist:recall-x:e${i}`, { id: `e${i}`, at: 1000 + i, by: `person-${i}`, type: 'rescanned' });
};

describe('personal data report', () => {
  it('sends nothing and changes nothing on an empty site', async () => {
    const report = vi.fn(atlassian());
    expect(await app.privacy.run(report)).toEqual({ reported: 0, closed: 0, updated: 0 });
    expect(report).not.toHaveBeenCalled();
    expect(kv.data.size).toBe(0);
  });

  it('reports each stored id once, with the oldest time it was stored, and no names are stored', async () => {
    const { recallId } = await closedRecall();
    const recall = [...kv.data].find(([k]) => k.startsWith('recall:'))![1] as { startedAt: number };
    const before = stored();
    await app.privacy.run(atlassian());
    expect(sent).toHaveLength(1);
    expect(sent[0]!.map((a) => a.accountId).sort()).toEqual(['ann', 'bob']);
    const oldest = Math.min(recall.startedAt, ...[...kv.data].filter(([k]) => k.startsWith(`hist:${recallId}:`)).map(([, v]) => v as any).filter((e) => e.by === 'ann').map((e) => e.at));
    expect(sent[0]!.find((a) => a.accountId === 'ann')!.updatedAt).toBe(new Date(oldest).toISOString());
    expect(stored()).toBe(before);
    expect(before).not.toMatch(/Ann Lee|Bob Ray/);
  });

  it('erases a closed account everywhere and keeps the recall and its history whole', async () => {
    const { recallId } = await closedRecall();
    const before = await view(recallId);
    expect(await app.privacy.run(atlassian({ ann: 'closed' }))).toMatchObject({ closed: 1 });
    expect(stored()).not.toContain('"ann"');

    const from = jira.calls.length;
    const after = await view(recallId);
    expect(after).toEqual(JSON.parse(JSON.stringify(before).replaceAll('Ann Lee', 'A former user')));
    expect([after.startedBy, after.closedBy]).toEqual(['A former user', 'A former user']);
    expect(JSON.stringify(after)).toContain('Bob Ray');
    expect(JSON.stringify(jira.calls.slice(from))).not.toContain(FORMER_USER);

    // Bob's answer is the other place an id lives.
    await app.privacy.run(atlassian({ bob: 'closed' }));
    expect((await view(recallId)).items[0]!.answer).toMatchObject({ by: 'A former user', note: 'Moved over' });
    sent = [];
    await app.privacy.run(atlassian());
    expect(sent).toEqual([]);
  });

  it('renews an updated account, reports the new time next week, and forgets it once closed', async () => {
    const { recallId } = await closedRecall();
    const before = await view(recallId);
    expect(await app.privacy.run(atlassian({ ann: 'updated' }))).toEqual({ reported: 2, closed: 0, updated: 1 });
    expect(await view(recallId)).toEqual(before);
    const time = (n: number, id: string) => sent[n]!.find((a) => a.accountId === id)!.updatedAt;
    clock += 7 * 86_400_000;
    await app.privacy.run(atlassian());
    expect(time(1, 'ann') > time(0, 'ann')).toBe(true);
    expect(time(1, 'bob')).toBe(time(0, 'bob'));
    await app.privacy.run(atlassian({ ann: 'closed' }));
    expect(stored() + [...kv.data.keys()].join()).not.toMatch(/"ann"|account:ann/);
  });

  it('sends at most 90 accounts at a time and misses none', async () => {
    crowd(1205);
    kv.data.set('hist:recall-x:odd', { id: 'odd', at: 1, by: 'unknown', type: 'rescanned' });
    kv.data.set('hist:recall-x:jira', { id: 'jira', at: 1, by: null, type: 'deleted' });
    expect(await app.privacy.run(atlassian({ 'person-1204': 'closed', 'person-3': 'closed' }))).toMatchObject({ reported: 1205, closed: 2 });
    expect(REPORT_BATCH).toBe(90);
    expect(sent).toHaveLength(14);
    expect(Math.max(...sent.map((b) => b.length))).toBe(90);
    expect(new Set(sent.flat().map((a) => a.accountId)).size).toBe(1205);
    expect([...kv.data.values()].filter((v: any) => v.by === FORMER_USER)).toHaveLength(2);
  });

  it('waits as long as Atlassian asks, then sends the same batch again', async () => {
    await closedRecall();
    const report = vi.fn(atlassian({ ann: 'closed' })).mockRejectedValueOnce(refusal(429, { 'Retry-After': '7' }));
    expect(await app.privacy.run(report)).toMatchObject({ reported: 2, closed: 1 });
    expect(slept).toEqual([7000]);
  });

  it('acts on the other batches when one is refused, and fails the run without naming anyone', async () => {
    crowd(200);
    const answer = atlassian({ 'person-199': 'closed' });
    const report = vi.fn(answer).mockRejectedValueOnce(refusal(400));
    await expect(app.privacy.run(report)).rejects.toThrow('Personal data report: 1 batch(es) failed, 110 account(s) reported');
    expect(report).toHaveBeenCalledTimes(3);
    expect(kv.data.get('hist:recall-x:e199')).toMatchObject({ by: FORMER_USER });
  });

  it('does not overwrite an answer given while the report was under way', async () => {
    const source = jira.add({ title: 'Decision' });
    const built = jira.add({ title: 'Built on it' });
    jira.link(source, 'Blocks', built);
    const { recallId } = await app.handlers.startRecall(ctx('ann'), { sourceKey: source.key, wrong: 'w', instead: 'i' });
    const act = (who: string, action: string, note: string, requestId: string) => app.handlers.answer(ctx(who), { recallId, issueId: built.id, action, note, requestId });
    await act('ann', 'clear', 'Fine', 'request-1');
    await app.privacy.run(async (accounts) => {
      await act('bob', 'hold', '', 'request-2');
      await act('bob', 'rework', 'Not fine after all', 'request-3');
      return atlassian({ ann: 'closed' })(accounts);
    });
    expect(kv.data.get(`issue:${built.id}:${recallId}`)).toMatchObject({ state: 'reworked', answer: { by: 'bob', note: 'Not fine after all' } });
    expect(stored()).not.toContain('"ann"');
  });
});
