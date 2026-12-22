/**
 * Browser stand-in for @forge/bridge. It runs the real resolver code against the in-memory
 * Jira, so every number and sentence on the mock screens is computed, not typed in.
 *
 * ?scene=empty|sample|recall|answered|closed|limited|error|quota|slow  &surface=page|panel
 * &issue=<sample ticket id, such as api>  &path=/recall/open  &theme=light|dark
 */
import { createApp, settle } from '../src/app';
import { DAILY_CALL_LIMIT } from '../src/service/quota';
import type { Ctx } from '../src/service/recalls';
import type { SampleRecord } from '../src/service/sample';
import type { Api } from '../src/shared';
import { FakeJira, MemoryKV } from './fake-jira';

const params = new URLSearchParams(location.search);
const scene = params.get('scene') ?? 'recall';
const panelIssue = params.get('surface') === 'panel' ? (params.get('issue') ?? 'api') : undefined;

const jira = new FakeJira();
jira.users = { 'user-1': 'Priya Shah', 'user-2': 'Tom Okafor' };
const kv = new MemoryKV();
let tick = Date.UTC(2026, 11, 21, 9, 30);
const app = createApp({
  request: jira.request,
  kv,
  now: () => (tick += 47_000),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  newId: () => crypto.randomUUID(),
  remainingMs: () => 25_000,
});

const base: Ctx = { accountId: 'user-1', project: { id: '10000', key: 'SHOP' }, defaultPagePath: () => '/jira/software/projects/SHOP/apps/app/env' };
let recallId = '';
let samples: SampleRecord['issues'] = {};

const seeded = (async () => {
  jira.add({ title: 'Set up the shop repository', status: 'Done' });
  jira.add({ title: 'Agree on the release calendar' });
  if (scene === 'quota') await kv.set('quota:2026-12-21:used', DAILY_CALL_LIMIT);
  if (scene === 'empty' || scene === 'quota') return;
  const { sourceKey } = await app.handlers.loadSample(base, {});
  samples = ((await kv.get<SampleRecord>('sample:10000')) as SampleRecord).issues;
  if (scene === 'sample') return;
  const id = (name: string) => (samples[name] as { id: string }).id;
  if (scene === 'limited') jira.hidden.add(id('session'));
  const started = await app.handlers.startRecall(base, {
    sourceKey,
    wrong: 'The security review found that any script on the page can read a session kept in localStorage.',
    instead: 'Keep the session in an httpOnly cookie set by the server.',
  });
  recallId = started.recallId;
  const answer = (name: string, action: string, note: string) =>
    app.handlers.answer({ ...base, accountId: 'user-2' }, { recallId, issueId: id(name), action, note, requestId: crypto.randomUUID() });
  if (scene === 'recall') return;
  await answer('tabs', 'clear', 'Only listens for sign-out, and never reads the token.');
  await answer('helper', 'rework', 'The helper now asks the server who is signed in. It no longer touches the token.');
  const late = jira.add({ title: 'Show the signed-in name in the header' });
  jira.links.push({ type: jira.linkTypes[0]!, from: id('signin'), to: late.id });
  await app.handlers.rescan(base, { recallId, requestId: crypto.randomUUID() });
  if (scene !== 'closed') return;
  samples.late = late;
  for (const name of ['signin', 'checkout', 'api', 'mobile', 'session', 'recover', 'late']) await answer(name, 'rework', 'Moved to the httpOnly cookie.');
  await answer('help', 'dismiss', '');
  await app.handlers.closeRecall(base, { recallId });
})();

export async function invoke(name: keyof Api, payload: unknown) {
  await seeded;
  if (scene === 'slow') await new Promise(() => undefined);
  if (scene === 'error') return { ok: false, error: { code: 'rate_limited', message: 'Jira is limiting requests right now. Try again in 30 seconds.' } };
  await new Promise((r) => setTimeout(r, 60));
  const issue = panelIssue && samples[panelIssue];
  return settle<unknown>(name, () => app.guard<unknown>('call', () => app.handlers[name]({ ...base, ...(issue ? { issueId: issue.id } : {}) }, payload)));
}

export const view = {
  theme: { enable: async () => undefined },
  getContext: async () => ({ siteUrl: 'https://example.invalid', locale: 'en_GB', extension: { type: panelIssue ? 'jira:issueContext' : 'jira:projectPage' } }),
  createHistory: async () => {
    await seeded;
    const pathname = (params.get('path') ?? '/').replace('/recall/open', `/recall/${recallId}`);
    return { location: { pathname }, push: (path: string) => console.info(`navigate ${path}`), listen: () => () => undefined };
  },
};

export const router = { open: async (to: string) => console.info(`open ${to}`), navigate: async (to: string) => console.info(`navigate ${to}`) };
