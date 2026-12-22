import { normaliseKey } from '../core/mentions';
import { evidenceText, truncationNotes } from '../core/trace';
import type { Preview, PreviewItem } from '../shared';
import { AppError } from './errors';
import type { Ctx, Deps, Recalls } from './recalls';

/**
 * Read-only answers for the Rovo agent. Every Jira read runs as the person asking.
 * Outputs carry their own limits in words, so the agent has nothing to guess.
 */
const LIST_LIMIT = 40;

interface ActionPayload {
  issueKey?: unknown;
  projectKey?: unknown;
  context?: { jira?: { issueKey?: unknown; projectKey?: unknown } };
}

const keyFrom = (payload: ActionPayload) => {
  const key = normaliseKey(payload.issueKey) ?? normaliseKey(payload.context?.jira?.issueKey);
  if (!key) throw new AppError('bad_input', 'No valid ticket key was given. Ask for a key such as ABC-123.');
  return key;
};

const MEANING: Record<string, string> = {
  HELD: 'Not safe to work on as written: it is built on a recalled decision and nobody has answered for it yet.',
  ESCAPED: 'It was finished while built on a recalled decision, and nobody has answered for it. It needs checking.',
  SUSPECT: 'Unknown: its text mentions the recalled decision or a tagged ticket, and nobody has checked it yet.',
  CLEARED: 'Someone checked it against this recall and said it is not affected.',
  REWORKED: 'Someone changed it to match the new direction.',
};

export class Rovo {
  constructor(
    private readonly deps: Deps,
    private readonly recalls: Recalls,
    private readonly ctx: Pick<Ctx, 'defaultPagePath'>,
  ) {}

  async checkTicket(payload: ActionPayload) {
    const key = keyFrom(payload);
    const info = [...(await this.deps.jira.infos([key])).values()][0];
    if (!info) return { ticket: key, found: false, answer: 'Unknown. This ticket does not exist or you do not have access to it.' };
    const view = await this.recalls.touching(this.ctx, info.id);
    const open = view.tags.filter((t) => t.view === 'HELD' || t.view === 'ESCAPED' || t.view === 'SUSPECT');
    return {
      ticket: view.issue.key,
      title: view.issue.title,
      status: view.issue.status,
      found: true,
      isRecalledDecision: view.ownRecall !== null,
      openRecalls: view.tags.map((t) => ({
        state: t.view,
        meaning: MEANING[t.view] ?? t.view,
        recalledDecision: t.decision ? `${t.decision.key}: ${t.decision.title}` : 'a ticket you cannot see',
        recalledBy: t.startedBy,
        whatWasWrong: t.decision?.wrong ?? 'You do not have access to the decision ticket.',
        whatToDoInstead: t.decision?.instead ?? 'You do not have access to the decision ticket.',
        whyIncluded: evidenceText(t.sourceKey, t.path),
        ...(t.answer ? { answeredBy: t.answer.by, answer: t.answer.note } : {}),
      })),
      answer: view.ownRecall
        ? 'This ticket is itself a recalled decision. Do not build on it.'
        : open.length > 0
          ? open.map((t) => MEANING[t.view]).join(' ')
          : view.tags.length > 0
            ? 'Every open recall that touches this ticket has an answer for it.'
            : 'No open recall touches this ticket. That does not prove the ticket is right, only that nobody has recalled a decision it was traced to.',
    };
  }

  async listOpen(payload: ActionPayload) {
    const wanted = payload.projectKey ?? payload.context?.jira?.projectKey;
    const projectKey = typeof wanted === 'string' ? wanted.trim().toUpperCase() : '';
    if (!/^[A-Z][A-Z0-9_]{0,99}$/.test(projectKey)) throw new AppError('bad_input', 'No valid project key was given. Ask which project to look in.');
    const sampleIssue = (await this.deps.jira.findInProjectKey(projectKey))[0];
    if (!sampleIssue) return { project: projectKey, answer: 'Unknown. This project has no tickets you can see.' };
    const page = await this.recalls.page({
      accountId: '',
      project: { id: sampleIssue.projectId, key: projectKey },
      defaultPagePath: this.ctx.defaultPagePath,
    });
    const open = page.recalls.filter((r) => r.status === 'open');
    return {
      project: projectKey,
      openRecallCount: open.length,
      openRecalls: open.slice(0, LIST_LIMIT).map((r) => ({
        decision: `${r.source.key}: ${r.source.title}`,
        whatWasWrong: r.wrong,
        startedBy: r.startedBy,
        startedOn: new Date(r.startedAt).toISOString().slice(0, 10),
        ticketsInRecall: r.total,
        answered: r.answered,
        finishedWithoutAnswer: r.escaped,
      })),
      notes: [
        ...(open.length > LIST_LIMIT ? [`Only the first ${LIST_LIMIT} are listed.`] : []),
        ...(page.more ? ['There are more recalls than could be read.'] : []),
        ...(page.hiddenCount ? [`${page.hiddenCount} more recall(s) exist, open or closed, for decisions you cannot see.`] : []),
      ],
    };
  }

  async traceTicket(payload: ActionPayload) {
    const preview: Omit<Preview, 'canStart'> = await this.recalls.traceOnly(keyFrom(payload));
    const line = (i: PreviewItem) => ({ ticket: i.key, title: i.title, status: i.status, why: evidenceText(preview.source.key, i.path) });
    const listed = preview.tagged.slice(0, LIST_LIMIT);
    return {
      ticket: `${preview.source.key}: ${preview.source.title}`,
      linkedDirectlyInJira: preview.directCount,
      foundByFullTrace: preview.tagged.length,
      builtOnThis: listed.map(line),
      onlyMentionsIt: preview.suspects.slice(0, LIST_LIMIT).map(line),
      connectedButHiddenFromYou: preview.unknownCount,
      complete: truncationNotes(preview.truncated).length === 0,
      notes: [
        'This was a read-only trace. No recall was started.',
        ...truncationNotes(preview.truncated),
        ...(preview.tagged.length > listed.length ? [`Only the first ${LIST_LIMIT} of ${preview.tagged.length} are listed here.`] : []),
        ...(preview.suspects.length > LIST_LIMIT ? [`Only the first ${LIST_LIMIT} of ${preview.suspects.length} mentions are listed here.`] : []),
      ],
    };
  }
}
