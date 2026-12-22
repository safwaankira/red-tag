import type { SamplePlan, SampleProgress } from '../shared';
import { isFollowed } from '../core/trace';
import { AppError } from './errors';
import { mapLimit, type IssueType, type LinkType } from './jira';
import type { Ctx, Deps } from './recalls';

export const SAMPLE_LABEL = 'red-tag-sample';

interface SampleIssue {
  id: string;
  title: string;
  /** May use {decision}, {session} and {lookalike}: real keys on the current site. */
  body: string;
  /** Shown in the confirm step. */
  note: string;
  subtaskOf?: string;
  linkedTo?: string;
  link?: 'main' | 'relates' | 'duplicate';
  done?: boolean;
}

/** Ordered so that every ticket comes after the ones it refers to. */
export const STORY: SampleIssue[] = [
  {
    id: 'decision',
    title: 'Decision: store sessions in browser localStorage',
    body: 'We keep the signed-in session token in localStorage so that every page can read it.\n\nUpdate: the security review found that any script on the page can read the token. New work should use httpOnly cookies.',
    note: 'the decision that turns out wrong',
  },
  { id: 'signin', title: 'Build sign-in on top of localStorage sessions', body: 'After sign-in, save the session token to localStorage and read it on each page load.', note: 'step 1, linked', linkedTo: 'decision', link: 'main' },
  { id: 'tabs', title: 'Keep people signed in across browser tabs', body: 'Listen for storage events so that a second tab picks up the session.', note: 'step 1, linked', linkedTo: 'decision', link: 'main' },
  { id: 'helper', title: 'Write the shared session helper', body: 'One small helper to get, set and clear the token.', note: 'step 1, sub-task', subtaskOf: 'decision' },
  { id: 'checkout', title: 'Refresh the session during checkout', body: 'Renew the token before payment so that nobody is signed out half-way.', note: 'step 2, linked', linkedTo: 'signin', link: 'main' },
  { id: 'api', title: 'Send the stored token with every API call', body: 'Read the token from storage and add it to each request.', note: 'step 2, sub-task, moved to Done', subtaskOf: 'signin', done: true },
  { id: 'mobile', title: 'Reuse the saved session on the mobile site', body: 'The mobile site reads the same storage key as the desktop site.', note: 'step 2, linked', linkedTo: 'tabs', link: 'relates' },
  { id: 'session', title: 'Save the cart against the session token', body: 'Key each saved cart by the token so that it survives a refresh.', note: 'step 3, linked', linkedTo: 'checkout', link: 'main' },
  { id: 'recover', title: 'Bring back abandoned carts after sign-in', body: 'Look up the old cart when somebody signs in again.', note: 'step 4, linked', linkedTo: 'session', link: 'main' },
  { id: 'help', title: 'Update the help page about staying signed in', body: 'Explain how long people stay signed in. The behaviour comes from {decision}.', note: 'mentions the decision in its text only' },
  { id: 'lookalike', title: 'Import the old supplier list', body: 'The supplier calls this job {lookalike} in their own tracker. It has nothing to do with sessions.', note: 'holds a similar-looking key that must not match' },
  { id: 'duplicate', title: 'Choose where to keep the session', body: 'The same question was raised twice. This one was closed in favour of the other.', note: 'linked as a duplicate, so not followed', linkedTo: 'decision', link: 'duplicate' },
  { id: 'search', title: 'Speed up product search', body: 'Search takes two seconds on large catalogues.', note: 'unrelated' },
  { id: 'footer', title: 'Fix the footer on small screens', body: 'The footer links overlap below 400 pixels.', note: 'unrelated' },
];

export interface SampleRecord {
  at: number;
  done: boolean;
  issues: Record<string, { id: string; key: string }>;
  links: string[];
  finished: string[];
  notes: string[];
}

interface Kit {
  standard: IssueType;
  subtask?: IssueType;
  labels: Record<string, boolean>;
  links: { main: LinkType; relates: LinkType; duplicate?: LinkType };
  /** "main" may read better the other way round, as in "is implemented by". */
  mainReversed: boolean;
}

const HANDLED = new Set(['summary', 'issuetype', 'project', 'parent', 'description', 'labels', 'reporter']);

function doc(text: string) {
  return {
    type: 'doc',
    version: 1,
    content: text.split('\n\n').map((t) => ({ type: 'paragraph', content: [{ type: 'text', text: t }] })),
  };
}

export class Sample {
  constructor(private readonly deps: Deps) {}

  plan(ctx: Ctx): SamplePlan {
    return { projectKey: ctx.project.key, label: SAMPLE_LABEL, issues: STORY.map((s) => ({ title: s.title, note: s.note })) };
  }

  /** Picks an issue type this project can create without fields the app cannot fill in. */
  private async usable(projectId: string, types: IssueType[], labels: Record<string, boolean>): Promise<IssueType | undefined> {
    for (const type of types) {
      const fields = await this.deps.jira.createFields(projectId, type.id);
      if (fields.some((f) => f.required && !f.hasDefault && !HANDLED.has(f.key))) continue;
      labels[type.id] = fields.some((f) => f.key === 'labels');
      return type;
    }
    return undefined;
  }

  private async discover(projectId: string): Promise<Kit> {
    const { jira } = this.deps;
    const [types, linkTypes] = await Promise.all([jira.issueTypes(projectId), jira.linkTypes()]);
    const rank = (t: IssueType) => ['task', 'story'].indexOf(t.name.toLowerCase()) + 1 || 9;
    const labels: Record<string, boolean> = {};
    const standard = await this.usable(
      projectId,
      types.filter((t) => !t.subtask && (t.hierarchyLevel ?? 0) === 0).sort((a, b) => rank(a) - rank(b)),
      labels,
    );
    if (!standard) {
      throw new AppError('setup', 'Every ticket type in this project needs extra fields, so the sample cannot be created here. Try a project with a plain Task type.');
    }
    const subtask = await this.usable(projectId, types.filter((t) => t.subtask), labels);

    const follow = linkTypes.filter((t) => isFollowed({ kind: 'link', phrase: '', to: { id: '', key: '' }, linkType: t }));
    const byName = (list: LinkType[], re: RegExp) => list.find((t) => re.test(`${t.name} ${t.inward} ${t.outward}`));
    const main = byName(follow, /implement/i) ?? byName(follow, /block/i) ?? byName(follow, /relate/i) ?? follow[0];
    if (!main) {
      throw new AppError('setup', 'Issue linking is turned off on this site, so the sample cannot be created. A Jira admin can turn it on.');
    }
    const duplicate = byName(linkTypes, /duplicat/i);
    return {
      standard,
      ...(subtask ? { subtask } : {}),
      labels,
      links: { main, relates: byName(follow, /relate/i) ?? main, ...(duplicate ? { duplicate } : {}) },
      mainReversed: /implement/i.test(main.outward),
    };
  }

  /**
   * Creates what is still missing and stops before the function runs out of time. Progress is
   * saved after each step, so calling again continues, and a double click creates nothing twice.
   */
  async load(ctx: Ctx, timeLeft: () => number): Promise<SampleProgress> {
    const { jira, store, now } = this.deps;
    const projectId = ctx.project.id;
    const can = await jira.permissions({ projectId }, ['EDIT_ISSUES', 'CREATE_ISSUES', 'LINK_ISSUES']);
    if (!can.EDIT_ISSUES || !can.CREATE_ISSUES || !can.LINK_ISSUES) {
      throw new AppError('no_permission', 'You need permission to create, edit and link tickets in this project to load the sample.');
    }

    return store.withLock(`sample:${projectId}`, async () => {
      let record = await store.getSample<SampleRecord>(projectId);
      if (record) {
        // If somebody deleted the sample decision, start a fresh story.
        const decision = record.issues.decision;
        if (decision && !(await jira.infos([decision.id])).has(decision.id)) record = undefined;
      }
      const rec: SampleRecord = record ?? { at: now(), done: false, issues: {}, links: [], finished: [], notes: [] };
      const progress = (): SampleProgress => ({
        done: rec.done,
        created: Object.keys(rec.issues).length,
        total: STORY.length,
        notes: rec.notes,
        ...(rec.issues.decision ? { sourceKey: rec.issues.decision.key } : {}),
      });
      if (rec.done) return progress();

      const kit = await this.discover(projectId);
      const save = () => store.setSample(projectId, { ...rec, at: now() });
      const note = (text: string) => {
        if (!rec.notes.includes(text)) rec.notes.push(text);
      };
      if (!kit.subtask) note('This project has no usable sub-task type, so sub-tasks were created as linked tickets.');
      if (!kit.links.duplicate) note('This site has no "Duplicate" link type, so that example is left unlinked.');
      if (!kit.labels[kit.standard.id]) note(`This project does not offer labels, so the tickets are not labelled ${SAMPLE_LABEL}.`);

      const enough = () => timeLeft() > 6000;

      for (const item of STORY) {
        if (rec.issues[item.id]) continue;
        if (!enough()) return progress();
        const decisionKey = rec.issues.decision?.key ?? '';
        const parent = item.subtaskOf && kit.subtask ? rec.issues[item.subtaskOf] : undefined;
        const type = parent && kit.subtask ? kit.subtask : kit.standard;
        rec.issues[item.id] = await jira.createIssue({
          project: { id: projectId },
          issuetype: { id: type.id },
          summary: item.title,
          description: doc(item.body.replace('{decision}', decisionKey).replace('{lookalike}', `${decisionKey}0`)),
          ...(kit.labels[type.id] ? { labels: [SAMPLE_LABEL] } : {}),
          ...(parent ? { parent: { id: parent.id } } : {}),
        });
        await save();
      }

      const wanted = STORY.flatMap((item) => {
        const target = item.linkedTo ?? (kit.subtask ? undefined : item.subtaskOf);
        if (!target || rec.links.includes(item.id)) return [];
        const kind = item.link ?? 'main';
        const type = kit.links[kind];
        return type ? [{ item, target, type, reversed: kind === 'duplicate' || (type === kit.links.main && kit.mainReversed) }] : [];
      });
      for (let i = 0; i < wanted.length; i += 3) {
        if (!enough()) return progress();
        await mapLimit(wanted.slice(i, i + 3), 3, async ({ item, target, type, reversed }) => {
          const from = (rec.issues[target] as { id: string }).id;
          const to = (rec.issues[item.id] as { id: string }).id;
          await (reversed ? jira.createLink(type.id, to, from) : jira.createLink(type.id, from, to));
          rec.links.push(item.id);
        });
        await save();
      }

      for (const item of STORY.filter((s) => s.done && !rec.finished.includes(s.id))) {
        if (!enough()) return progress();
        if (!(await this.finish((rec.issues[item.id] as { id: string }).id))) {
          note(`"${item.title}" could not be moved to Done by itself. Move it by hand to see an escaped ticket.`);
        }
        rec.finished.push(item.id);
        await save();
      }

      rec.done = true;
      await save();
      return progress();
    });
  }

  /** Walks the workflow to a Done status, whatever its steps are called. */
  private async finish(issueId: string): Promise<boolean> {
    const tried = new Set<string>();
    for (let hop = 0; hop < 4; hop += 1) {
      const options = (await this.deps.jira.transitions(issueId)).filter((t) => !t.needsFields && !tried.has(t.id));
      const next = options.find((t) => t.category === 'done') ?? options.find((t) => t.category === 'indeterminate');
      if (!next || !(await this.deps.jira.transition(issueId, next.id))) return false;
      if (next.category === 'done') return true;
      tried.add(next.id);
    }
    return false;
  }
}
