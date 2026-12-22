import { badgeFor, closeGate, isAnswerAction, isRepeat, transition, viewState, type Badge, type Gate } from '../core/recall';
import { normaliseKey } from '../core/mentions';
import type { Step, TracedIssue } from '../core/types';
import type { HistoryItem, LiveCounts, PageView, PanelView, PathStep, Preview, PreviewItem, RecallItem, RecallView, TicketView } from '../shared';
import { AppError } from './errors';
import type { IssueInfo, Jira } from './jira';
import { FORMER_USER } from './privacy';
import type { SampleRecord } from './sample';
import type { Entry, HistoryEvent, Recall, Store } from './store';
import { liveTrace, type LiveTrace } from './tracer';

export interface Ctx {
  accountId: string;
  project: { id: string; key: string };
  /** Set only on the issue panel. Then it, not the payload, says which ticket is meant. */
  issueId?: string;
  /** Path of the project page being viewed, when there is one. */
  pagePath?: string;
  /** Documented URL shape, used until someone has opened the project page. */
  defaultPagePath: (projectKey: string) => string | null;
}

export interface Deps {
  jira: Jira;
  store: Store;
  now: () => number;
  newId: () => string;
}

const MAX_TEXT = 1000;
const ID = /^[A-Za-z0-9-]{8,64}$/;
const UNKNOWN_PERSON = 'Someone';

const ticket = (i: IssueInfo): TicketView => ({ id: i.id, key: i.key, title: i.title, status: i.status, done: i.done, type: i.type });

function text(value: unknown, label: string, max = MAX_TEXT): string {
  if (typeof value !== 'string' || !value.trim()) throw new AppError('bad_input', `Fill in "${label}".`);
  const out = value.trim();
  if (out.length > max) throw new AppError('bad_input', `Keep "${label}" under ${max} characters.`);
  return out;
}

export function token(value: unknown, what: string): string {
  if (typeof value !== 'string' || !ID.test(value)) throw new AppError('bad_input', `The ${what} is not valid. Refresh the page.`);
  return value;
}

/** Replaces the keys of unreadable tickets with null and refreshes the rest. */
function safePath(path: Step[], infos: Map<string, IssueInfo>): PathStep[] {
  return path.map((s) => ({ phrase: s.phrase, key: infos.get(s.id)?.key ?? null }));
}

const pathIds = (entries: Array<{ path: Step[] }>) => entries.flatMap((e) => e.path.map((s) => s.id));

export class Recalls {
  constructor(private readonly deps: Deps) {}

  /** Looks up names, which are never stored. An erased id must not reach Jira: it is not a real one. */
  private async people(ids: Array<string | null | undefined>) {
    const names = await this.deps.jira.names(ids.filter((id): id is string => Boolean(id) && id !== FORMER_USER));
    return (id: string | null | undefined) => (id === FORMER_USER ? 'A former user' : id ? (names[id] ?? UNKNOWN_PERSON) : 'Jira');
  }

  // ---- permissions ----

  private async requireEdit(issueId: string, what: string) {
    const p = await this.deps.jira.permissions({ issueId }, ['EDIT_ISSUES']);
    if (!p.EDIT_ISSUES) throw new AppError('no_permission', `You need permission to edit ${what} to do this.`);
  }

  private async canEditProject(projectId: string) {
    return (await this.deps.jira.permissions({ projectId }, ['EDIT_ISSUES'])).EDIT_ISSUES === true;
  }

  // ---- loading ----

  private async recall(projectId: string, recallId: unknown): Promise<Recall> {
    const recall = await this.deps.store.getRecall(projectId, token(recallId, 'recall id'));
    if (!recall) throw new AppError('not_found', 'This recall does not exist in this project.');
    return recall;
  }

  private async readableSource(recall: Recall): Promise<IssueInfo> {
    const info = (await this.deps.jira.infos([recall.sourceId])).get(recall.sourceId);
    if (!info) throw new AppError('not_found', 'You do not have access to the decision ticket behind this recall.');
    return info;
  }

  private async reconcile(projectId: string): Promise<string[]> {
    // The search index can lag a few seconds behind. Freshly created sample tickets are
    // reconciled by id so that a trace started straight away is complete.
    const sample = await this.deps.store.getSample<SampleRecord>(projectId);
    if (!sample || this.deps.now() - sample.at > 15 * 60_000) return [];
    return Object.values(sample.issues).map((i) => i.id);
  }

  private async trace(source: string, projectId: string): Promise<LiveTrace> {
    return liveTrace(this.deps.jira, source, await this.reconcile(projectId));
  }

  private async recallPath(ctx: Ctx, projectId: string, projectKey: string, recallId: string) {
    const base = (await this.deps.store.getPagePath(projectId)) ?? ctx.defaultPagePath(projectKey);
    return base ? `${base}/recall/${recallId}` : null;
  }

  // ---- project page ----

  async page(ctx: Ctx): Promise<PageView> {
    const { jira, store } = this.deps;
    const [{ values, more }, canEdit, sample, savedPath] = await Promise.all([
      store.listRecalls(ctx.project.id),
      this.canEditProject(ctx.project.id),
      store.getSample<SampleRecord>(ctx.project.id),
      store.getPagePath(ctx.project.id),
    ]);
    if (ctx.pagePath && ctx.pagePath !== savedPath) await store.setPagePath(ctx.project.id, ctx.pagePath);

    const recalls = values.sort((a, b) => b.startedAt - a.startedAt);
    const entries = new Map(await Promise.all(recalls.map(async (r) => [r.id, await store.entriesOf(r)] as const)));
    const openIds = recalls.filter((r) => r.status === 'open').flatMap((r) => (entries.get(r.id) ?? []).filter((e) => e.state === 'held').map((e) => e.issueId));
    const [infos, who] = await Promise.all([
      jira.infos([...new Set([...recalls.map((r) => r.sourceId), ...openIds])]),
      this.people(recalls.map((r) => r.startedBy)),
    ]);
    const visible = recalls.filter((r) => infos.has(r.sourceId));
    const sampleSource = sample?.done ? sample.issues.decision?.key : undefined;
    return {
      projectKey: ctx.project.key,
      canEdit,
      more,
      hiddenCount: recalls.length - visible.length,
      sample: { loaded: sample?.done === true, ...(sampleSource ? { sourceKey: sampleSource } : {}) },
      recalls: visible.map((r) => {
        const list = entries.get(r.id) ?? [];
        return {
          id: r.id,
          status: r.status,
          source: ticket(infos.get(r.sourceId) as IssueInfo),
          wrong: r.wrong,
          startedBy: who(r.startedBy),
          startedAt: r.startedAt,
          ...(r.closedAt ? { closedAt: r.closedAt } : {}),
          total: list.length,
          answered: list.filter((e) => e.state !== 'held' && e.state !== 'suspect').length,
          escaped: r.status === 'open' ? list.filter((e) => e.state === 'held' && infos.get(e.issueId)?.done).length : 0,
        };
      }),
    };
  }

  async search(ctx: Ctx, payload: { query?: unknown }): Promise<TicketView[]> {
    const raw = typeof payload.query === 'string' ? payload.query.trim().slice(0, 200) : '';
    const key = normaliseKey(/^\d+$/.test(raw) ? `${ctx.project.key}-${raw}` : raw);
    if (key) {
      const hits = [...(await this.deps.jira.infos([key])).values()].filter((i) => i.projectId === ctx.project.id);
      return hits.map(ticket);
    }
    const words = raw.replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(Boolean).slice(0, 8);
    if (raw && words.length === 0) return [];
    return (await this.deps.jira.findInProject(ctx.project.id, words, 12)).map(ticket);
  }

  // ---- starting ----

  private sourceOf(ctx: Ctx, payload: { sourceKey?: unknown }): string {
    if (ctx.issueId) return ctx.issueId;
    const key = normaliseKey(payload.sourceKey);
    if (!key) throw new AppError('bad_input', 'Choose the decision ticket first.');
    return key;
  }

  private inProject(ctx: Ctx, source: IssueInfo) {
    if (source.projectId !== ctx.project.id) throw new AppError('bad_input', 'Start the recall in the project that holds the decision ticket.');
  }

  async preview(ctx: Ctx, payload: { sourceKey?: unknown }): Promise<Preview> {
    const live = await this.trace(this.sourceOf(ctx, payload), ctx.project.id);
    this.inProject(ctx, live.source);
    const [claimed, perms] = await Promise.all([
      this.deps.store.openClaim(live.source.id),
      this.deps.jira.permissions({ issueId: live.source.id }, ['EDIT_ISSUES']),
    ]);
    const existing = claimed && (await this.deps.store.getRecall(claimed.projectId, claimed.recallId)) ? claimed.recallId : undefined;
    return { ...this.toPreview(live), canStart: perms.EDIT_ISSUES === true, ...(existing ? { existingRecallId: existing } : {}) };
  }

  /** Read-only trace for Rovo: any project the viewer can read. */
  async traceOnly(key: string): Promise<Omit<Preview, 'canStart'>> {
    return this.toPreview(await liveTrace(this.deps.jira, key));
  }

  private toPreview(live: LiveTrace): Omit<Preview, 'canStart'> {
    const item = (t: TracedIssue): PreviewItem => ({
      ...ticket(live.infos.get(t.id) as IssueInfo),
      depth: t.depth,
      path: safePath(t.path, live.infos),
    });
    return {
      source: ticket(live.source),
      directCount: live.directCount,
      tagged: live.result.tagged.map(item),
      suspects: live.suspects.map(item),
      unknownCount: live.result.unknown.length,
      truncated: live.result.truncated,
    };
  }

  async start(ctx: Ctx, payload: { sourceKey?: unknown; wrong?: unknown; instead?: unknown }) {
    const { jira, store, now, newId } = this.deps;
    const wrong = text(payload.wrong, 'What was wrong');
    const instead = text(payload.instead, 'What to do instead');
    const wanted = this.sourceOf(ctx, payload);
    const source = [...(await jira.infos([wanted])).values()][0];
    if (!source) throw new AppError('not_found', 'That ticket does not exist, or you do not have access to it.');
    this.inProject(ctx, source);
    await this.requireEdit(source.id, source.key);

    const done = async (recallId: string, existed: boolean) => ({
      recallId,
      existed,
      recallPath: await this.recallPath(ctx, ctx.project.id, ctx.project.key, recallId),
    });

    // A second click lands on the first click's claim, so only one recall can exist.
    return store.withLock(`start:${source.id}`, async () => {
      const claim = await store.claimSource(source.id, { recallId: newId(), projectId: ctx.project.id });
      if (!claim.mine && (await store.getRecall(claim.projectId, claim.recallId))) return done(claim.recallId, true);
      // Not mine and not saved: the earlier attempt died part-way. Reusing its id orphans nothing.
      const recallId = claim.recallId;
      const live = await this.trace(source.id, ctx.project.id);
      const at = now();
      const entries = this.newEntries(live, { id: recallId, projectId: ctx.project.id });
      await store.saveEntries(entries);
      await store.addHistory(recallId, { id: 'started', at, by: ctx.accountId, type: 'started', count: live.result.tagged.length });
      // Saved last: a recall exists only once all of its tickets do.
      await store.saveRecall({
        id: recallId,
        projectId: ctx.project.id,
        sourceId: source.id,
        sourceKey: source.key,
        wrong,
        instead,
        startedBy: ctx.accountId,
        startedAt: at,
        status: 'open',
        issueIds: entries.map((e) => e.issueId),
        lastScanAt: at,
        truncated: live.result.truncated,
        unknownCount: live.result.unknown.length,
      });
      return done(recallId, false);
    });
  }

  private newEntries(live: LiveTrace, recall: { id: string; projectId: string }, lateAt?: number): Entry[] {
    const entry = (t: TracedIssue, found: Entry['found']): Entry => ({
      recallId: recall.id,
      projectId: recall.projectId,
      issueId: t.id,
      issueKey: t.key,
      found,
      state: found === 'linked' ? 'held' : 'suspect',
      depth: t.depth,
      path: t.path,
      ...(lateAt ? { lateAt } : {}),
    });
    return [...live.result.tagged.map((t) => entry(t, 'linked')), ...live.suspects.map((t) => entry(t, 'mention'))];
  }

  // ---- recall view ----

  private gate(entries: Entry[], infos: Map<string, IssueInfo>): Gate {
    return closeGate(
      entries.map((e) => {
        const info = infos.get(e.issueId);
        return { view: viewState(e.state, info?.done === true), readable: info !== undefined };
      }),
    );
  }

  async view(ctx: Ctx, payload: { recallId?: unknown }): Promise<RecallView> {
    const { jira, store } = this.deps;
    const recall = await this.recall(ctx.project.id, payload.recallId);
    const [source, entries, { events, more }, canEdit] = await Promise.all([
      this.readableSource(recall),
      store.entriesOf(recall),
      store.history(recall.id),
      this.canEditProject(ctx.project.id),
    ]);
    const [infos, who] = await Promise.all([
      jira.infos([...new Set([...entries.map((e) => e.issueId), ...pathIds(entries)])]),
      this.people([recall.startedBy, recall.closedBy, ...events.map((e) => e.by), ...entries.map((e) => e.answer?.by)]),
    ]);

    const items: RecallItem[] = entries.map((e) => {
      const info = infos.get(e.issueId);
      const base = { issueId: e.issueId, view: viewState(e.state, info?.done === true), found: e.found, late: e.lateAt !== undefined };
      // An unreadable ticket contributes to the count and nothing else.
      if (!info) return { ...base, issueId: '', ticket: null, path: [] };
      return {
        ...base,
        ticket: ticket(info),
        path: safePath(e.path, infos),
        ...(e.answer ? { answer: { by: who(e.answer.by), at: e.answer.at, note: e.answer.note } } : {}),
      };
    });
    const history: HistoryItem[] = events.map((e) => {
      const hidden = e.issueId !== undefined && !infos.has(e.issueId);
      const key = e.issueId ? infos.get(e.issueId)?.key : undefined;
      return {
        id: e.id,
        at: e.at,
        by: who(e.by),
        type: e.type,
        aboutHidden: hidden,
        ...(key ? { ticketKey: key } : {}),
        ...(e.note && !hidden ? { note: e.note } : {}),
        ...(e.count === undefined ? {} : { count: e.count }),
      };
    });
    const gate = this.gate(entries, infos);
    return {
      id: recall.id,
      status: recall.status,
      ...(recall.closedReason ? { closedReason: recall.closedReason } : {}),
      ...(recall.closedAt ? { closedAt: recall.closedAt, closedBy: who(recall.closedBy) } : {}),
      source: ticket(source),
      wrong: recall.wrong,
      instead: recall.instead,
      startedBy: who(recall.startedBy),
      startedAt: recall.startedAt,
      lastScanAt: recall.lastScanAt,
      truncated: recall.truncated,
      unknownCount: recall.unknownCount,
      items,
      gate: { ok: gate.ok, message: gate.message },
      history,
      historyMore: more,
      canEdit,
    };
  }

  /** The two headline numbers, both counted from Jira at this moment. */
  async counts(ctx: Ctx, payload: { recallId?: unknown }): Promise<LiveCounts> {
    const recall = await this.recall(ctx.project.id, payload.recallId);
    const [live, entries] = await Promise.all([this.trace(recall.sourceId, recall.projectId), this.deps.store.entriesOf(recall)]);
    return {
      linked: live.directCount,
      found: live.result.tagged.length,
      truncated: live.result.truncated,
      untracked: this.newlyFound(live, recall, entries).length,
    };
  }

  // ---- answering ----

  async answer(ctx: Ctx, payload: { recallId?: unknown; issueId?: unknown; action?: unknown; note?: unknown; requestId?: unknown }) {
    const { jira, store, now } = this.deps;
    const recallId = token(payload.recallId, 'recall id');
    const requestId = token(payload.requestId, 'request id');
    const action = payload.action;
    if (!isAnswerAction(action)) throw new AppError('bad_input', 'That is not a known answer.');
    const note = typeof payload.note === 'string' ? payload.note.trim() : '';
    const issueId = ctx.issueId ?? payload.issueId;
    if (typeof issueId !== 'string' || !/^\d{1,19}$/.test(issueId)) throw new AppError('bad_input', 'The ticket is not valid. Refresh the page.');

    const first = await store.getEntry(issueId, recallId);
    // On the project page a recall belongs to that project. On a panel the ticket itself is the context.
    if (!first || (!ctx.issueId && first.projectId !== ctx.project.id)) throw new AppError('not_found', 'This ticket is not part of that recall.');
    await this.requireEdit(issueId, 'this ticket');

    // The lock keeps an answer from landing after the recall has closed.
    return store.withLock(`recall:${recallId}`, async () => {
      const entry = (await store.getEntry(issueId, recallId)) as Entry;
      const recall = await store.getRecall(entry.projectId, recallId);
      if (!recall) throw new AppError('not_found', 'This recall does not exist.');
      const info = (await jira.infos([issueId])).get(issueId);
      if (!info) throw new AppError('not_found', 'You do not have access to this ticket.');
      if (isRepeat(entry.answer, requestId)) return { view: viewState(entry.state, info.done) };
      if (recall.status !== 'open') throw new AppError('closed', 'This recall is already closed.');

      const next = transition(entry.state, action, note);
      if (!next.ok) throw new AppError(next.code, next.message);
      const at = now();
      await store.addHistory(recallId, { id: requestId, at, by: ctx.accountId, type: action, issueId, ...(note ? { note } : {}) });
      await store.saveEntry({ ...entry, issueKey: info.key, state: next.state, answer: { by: ctx.accountId, at, note, requestId } });
      return { view: viewState(next.state, info.done) };
    });
  }

  // ---- rescan and close ----

  /** Tickets to add, plus suspects that have since been properly linked. */
  private newlyFound(live: LiveTrace, recall: Recall, entries: Entry[], at = this.deps.now()): Entry[] {
    const known = new Map(entries.map((e) => [e.issueId, e]));
    return this.newEntries(live, recall, at).filter((e) => {
      if (e.issueId === recall.sourceId) return false;
      const old = known.get(e.issueId);
      if (!old) return true;
      return e.found === 'linked' && old.found === 'mention' && (old.state === 'suspect' || old.state === 'dismissed');
    });
  }

  private async scan(recall: Recall): Promise<{ recall: Recall; entries: Entry[]; added: number; live: LiveTrace }> {
    const { store, now } = this.deps;
    const [live, entries] = await Promise.all([this.trace(recall.sourceId, recall.projectId), store.entriesOf(recall)]);
    const fresh = this.newlyFound(live, recall, entries);
    await store.saveEntries(fresh);
    const updated: Recall = {
      ...recall,
      issueIds: [...new Set([...recall.issueIds, ...fresh.map((e) => e.issueId)])],
      lastScanAt: now(),
      truncated: live.result.truncated,
      unknownCount: live.result.unknown.length,
    };
    await store.saveRecall(updated);
    const freshIds = new Set(fresh.map((e) => e.issueId));
    return { recall: updated, entries: [...entries.filter((e) => !freshIds.has(e.issueId)), ...fresh], added: fresh.length, live };
  }

  private async openRecall(ctx: Ctx, recallId: unknown): Promise<Recall> {
    const recall = await this.recall(ctx.project.id, recallId);
    const source = await this.readableSource(recall);
    await this.requireEdit(source.id, source.key);
    return recall;
  }

  async rescan(ctx: Ctx, payload: { recallId?: unknown; requestId?: unknown }) {
    const { store, now } = this.deps;
    const requestId = token(payload.requestId, 'request id');
    const { id } = await this.openRecall(ctx, payload.recallId);
    return store.withLock(`recall:${id}`, async () => {
      const recall = await this.recall(ctx.project.id, id);
      if (recall.status !== 'open') throw new AppError('closed', 'This recall is already closed.');
      const { added } = await this.scan(recall);
      await store.addHistory(id, { id: requestId, at: now(), by: ctx.accountId, type: 'rescanned', count: added });
      return { added };
    });
  }

  async close(ctx: Ctx, payload: { recallId?: unknown }) {
    const { store, jira, now } = this.deps;
    const { id } = await this.openRecall(ctx, payload.recallId);
    return store.withLock(`recall:${id}`, async () => {
      const current = await this.recall(ctx.project.id, id);
      if (current.status === 'closed') return { closed: true as const };

      const before = await store.entriesOf(current);
      const early = this.gate(before, await jira.infos(before.map((e) => e.issueId)));
      if (!early.ok) throw new AppError('gate', early.message);

      // Look once more, so a ticket linked since the last scan cannot slip through.
      const { recall, entries, added } = await this.scan(current);
      const gate = this.gate(entries, await jira.infos(entries.map((e) => e.issueId)));
      const at = now();
      if (added) await store.addHistory(id, { id: `scan-${at}`, at, by: ctx.accountId, type: 'rescanned', count: added });
      if (!gate.ok) {
        throw new AppError('gate', added ? `A last check found ${added} more. ${gate.message}` : gate.message);
      }
      await store.saveRecall({ ...recall, status: 'closed', closedReason: 'done', closedBy: ctx.accountId, closedAt: at });
      await store.addHistory(id, { id: 'closed', at, by: ctx.accountId, type: 'closed' });
      await store.releaseSource(recall.sourceId);
      return { closed: true as const };
    });
  }

  // ---- issue panel and Rovo ----

  /** A ticket's place in every open recall. */
  private async openEntries(issueId: string): Promise<Array<{ entry: Entry; recall: Recall }>> {
    const { store } = this.deps;
    const entries = await store.entriesForIssue(issueId);
    const pairs = await Promise.all(entries.map(async (entry) => ({ entry, recall: await store.getRecall(entry.projectId, entry.recallId) })));
    return pairs.filter((p): p is { entry: Entry; recall: Recall } => p.recall?.status === 'open' && p.entry.state !== 'dismissed');
  }

  /**
   * The word beside "Red Tag" in the ticket's sidebar. Jira asks on every ticket view, so this
   * reads storage only, plus one Jira call when the ticket is held, to tell HELD from ESCAPED.
   */
  async badge(issueId: string): Promise<Badge | null> {
    const states = (await this.openEntries(issueId)).map((p) => p.entry.state);
    let done = false;
    if (states.includes('held')) {
      // Without an answer from Jira, as when this person has not allowed access yet, HELD is still true.
      done = await this.deps.jira.infos([issueId]).then((infos) => infos.get(issueId)?.done === true, () => false);
    }
    return badgeFor(states.map((state) => viewState(state, done)));
  }

  /** Open recalls touching one ticket, as this viewer may see them. */
  async touching(ctx: Pick<Ctx, 'defaultPagePath'>, issueId: string): Promise<Omit<PanelView, 'canEdit'>> {
    const { jira, store } = this.deps;
    const [pairs, claim] = await Promise.all([this.openEntries(issueId), store.openClaim(issueId)]);
    const infos = await jira.infos([...new Set([issueId, ...pairs.map((p) => p.recall.sourceId), ...pathIds(pairs.map((p) => p.entry))])]);
    const issue = infos.get(issueId);
    if (!issue) throw new AppError('not_found', 'You do not have access to this ticket.');
    const who = await this.people(pairs.flatMap((p) => [p.recall.startedBy, ...(p.entry.answer ? [p.entry.answer.by] : [])]));
    const projectKey = (key: string) => key.slice(0, key.lastIndexOf('-'));

    const tags = await Promise.all(
      pairs.map(async ({ entry, recall }) => {
        const source = infos.get(recall.sourceId);
        return {
          recallId: recall.id,
          view: viewState(entry.state, issue.done),
          decision: source ? { key: source.key, title: source.title, wrong: recall.wrong, instead: recall.instead } : null,
          startedBy: who(recall.startedBy),
          startedAt: recall.startedAt,
          sourceKey: source?.key ?? null,
          path: safePath(entry.path, infos),
          late: entry.lateAt !== undefined,
          ...(entry.answer ? { answer: { by: who(entry.answer.by), at: entry.answer.at, note: entry.answer.note } } : {}),
          recallPath: source ? await this.recallPath(ctx as Ctx, recall.projectId, projectKey(source.key), recall.id) : null,
        };
      }),
    );

    const own = claim ? await store.getRecall(claim.projectId, claim.recallId) : undefined;
    let ownRecall: PanelView['ownRecall'] = null;
    if (own?.status === 'open') {
      const list = await store.entriesOf(own);
      ownRecall = {
        recallId: own.id,
        recallPath: await this.recallPath(ctx as Ctx, own.projectId, projectKey(issue.key), own.id),
        total: list.length,
        answered: list.filter((e) => e.state !== 'held' && e.state !== 'suspect').length,
      };
    }
    return { issue: ticket(issue), tags, ownRecall };
  }

  async panel(ctx: Ctx): Promise<PanelView> {
    if (!ctx.issueId) throw new AppError('bad_input', 'Open this from a ticket.');
    const [touching, perms] = await Promise.all([
      this.touching(ctx, ctx.issueId),
      this.deps.jira.permissions({ issueId: ctx.issueId }, ['EDIT_ISSUES']),
    ]);
    return { ...touching, canEdit: perms.EDIT_ISSUES === true };
  }

  // ---- Jira deleted a ticket ----

  /** Without this, a deleted ticket would keep its recall open for ever. Uses no Jira calls. */
  async issueDeleted(issueId: string) {
    const { store, now } = this.deps;
    const event = (): HistoryEvent => ({ id: `deleted-${issueId}`, at: now(), by: null, type: 'deleted', issueId });
    for (const { recallId } of await store.entriesForIssue(issueId)) {
      await store.withLock(`recall:${recallId}`, async () => {
        const entry = await store.getEntry(issueId, recallId);
        if (!entry || entry.state === 'deleted') return;
        await store.saveEntry({ ...entry, state: 'deleted' });
        await store.addHistory(recallId, event());
      });
    }
    const claim = await store.openClaim(issueId);
    if (!claim) return;
    await store.withLock(`recall:${claim.recallId}`, async () => {
      const recall = await store.getRecall(claim.projectId, claim.recallId);
      if (recall?.status !== 'open') return;
      await store.saveRecall({ ...recall, status: 'closed', closedReason: 'decision-deleted', closedAt: now() });
      await store.addHistory(recall.id, event());
    });
    await store.releaseSource(issueId);
  }
}
