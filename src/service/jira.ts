import { route, type Route } from '@forge/api';
import { adfToText, type MentionCandidate } from '../core/mentions';
import type { Edge, GraphIssue } from '../core/types';
import { AppError } from './errors';
import { chunk } from './store';

export interface HttpResponse {
  status: number;
  headers: { get(name: string): string | null };
  json(): Promise<any>;
  text(): Promise<string>;
}

export type Requester = (path: Route, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<HttpResponse>;

export interface IssueInfo {
  id: string;
  key: string;
  title: string;
  status: string;
  done: boolean;
  type: string;
  projectId: string;
}

export interface LoadedIssue {
  info: IssueInfo;
  graph: GraphIssue;
  /** Distinct tickets Jira itself shows as links or sub-tasks. */
  directCount: number;
}

export interface LinkType {
  id: string;
  name: string;
  inward: string;
  outward: string;
}

export interface IssueType {
  id: string;
  name: string;
  subtask: boolean;
  hierarchyLevel?: number;
}

export interface FieldMeta {
  key: string;
  required: boolean;
  hasDefault: boolean;
}

export interface JiraTransition {
  id: string;
  category: string;
  needsFields: boolean;
}

const INFO_FIELDS = ['summary', 'status', 'issuetype', 'project'];
const GRAPH_FIELDS = [...INFO_FIELDS, 'issuelinks', 'subtasks'];
const PAGE = 100;

function toInfo(raw: any): IssueInfo {
  const f = raw.fields ?? {};
  return {
    id: String(raw.id),
    key: String(raw.key),
    title: String(f.summary ?? ''),
    status: String(f.status?.name ?? 'Unknown'),
    done: f.status?.statusCategory?.key === 'done',
    type: String(f.issuetype?.name ?? ''),
    projectId: String(f.project?.id ?? ''),
  };
}

function toEdges(raw: any): Edge[] {
  const edges: Edge[] = [];
  for (const link of raw.fields?.issuelinks ?? []) {
    const type = {
      name: String(link.type?.name ?? ''),
      inward: String(link.type?.inward ?? ''),
      outward: String(link.type?.outward ?? ''),
    };
    // Jira labels a link with `outward` when it lists the other end as outwardIssue, and vice versa.
    const other = link.outwardIssue ?? link.inwardIssue;
    if (!other?.key) continue;
    edges.push({
      kind: 'link',
      phrase: (link.outwardIssue ? type.outward : type.inward) || 'is linked to',
      to: { id: String(other.id), key: String(other.key) },
      linkType: type,
    });
  }
  for (const sub of raw.fields?.subtasks ?? []) {
    edges.push({ kind: 'subtask', phrase: 'has sub-task', to: { id: String(sub.id), key: String(sub.key) } });
  }
  return edges;
}

export async function mapLimit<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next;
        next += 1;
        out[i] = await work(items[i] as T);
      }
    }),
  );
  return out;
}

/** JQL string literal. Keys and ids are validated before they get here; this is the second fence. */
export const jqlString = (value: string) => `"${value.replace(/["\\]/g, '\\$&')}"`;

export class Jira {
  constructor(
    private readonly request: Requester,
    private readonly opts: { sleep: (ms: number) => Promise<void>; remainingMs: () => number },
  ) {}

  /** Runs a request as the current user. Waits out 429s when the time left allows it. */
  private async call(path: Route, init?: { method?: string; body?: unknown }): Promise<HttpResponse> {
    for (let attempt = 0; ; attempt += 1) {
      if (this.opts.remainingMs() <= 0) throw new AppError('jira_error', 'Jira took too long to answer, so Red Tag stopped. Try again.');
      const res = await this.request(path, {
        method: init?.method ?? 'GET',
        headers: { Accept: 'application/json', ...(init?.body === undefined ? {} : { 'Content-Type': 'application/json' }) },
        ...(init?.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });
      if (res.status !== 429 && res.status !== 503) return res;
      const header = Number(res.headers.get('Retry-After'));
      const waitMs = Number.isFinite(header) && header > 0 ? header * 1000 : 1000 * 2 ** attempt;
      if (attempt >= 4 || waitMs + 3000 > this.opts.remainingMs()) {
        throw new AppError('rate_limited', `Jira is limiting requests right now. Try again in ${Math.max(1, Math.ceil(waitMs / 1000))} seconds.`);
      }
      await this.opts.sleep(waitMs + Math.floor(Math.random() * 250));
    }
  }

  private async read(path: Route, what: string, init?: { method?: string; body?: unknown }): Promise<any> {
    const res = await this.call(path, init);
    if (res.status >= 200 && res.status < 300) return res.json();
    if (res.status === 404) throw new AppError('not_found', `Jira could not find ${what}, or you do not have access to it.`);
    if (res.status === 401 || res.status === 403) throw new AppError('no_permission', `Jira did not let you read ${what}.`);
    throw new AppError('jira_error', `Jira returned an error (${res.status}) while reading ${what}.`, res.status);
  }

  private async bulk(idsOrKeys: string[], fields: string[]): Promise<any[]> {
    const unique = [...new Set(idsOrKeys)];
    const pages = await mapLimit(chunk(unique, PAGE), 3, async (part) => {
      const body = await this.read(route`/rest/api/3/issue/bulkfetch`, 'these tickets', {
        method: 'POST',
        body: { issueIdsOrKeys: part, fields },
      });
      // issueErrors lists tickets that failed for a retriable reason. Calling those
      // "unreadable" would be wrong, so stop instead of showing a partial answer.
      if (body.issueErrors?.length) throw new AppError('jira_error', 'Jira could not return some tickets. Try again.');
      return body.issues ?? [];
    });
    return pages.flat();
  }

  /** Live details by id or key. Tickets the viewer cannot read are simply absent. */
  async infos(idsOrKeys: string[]): Promise<Map<string, IssueInfo>> {
    if (idsOrKeys.length === 0) return new Map();
    return new Map((await this.bulk(idsOrKeys, INFO_FIELDS)).map((raw) => [String(raw.id), toInfo(raw)]));
  }

  async loadIssues(idsOrKeys: string[]): Promise<LoadedIssue[]> {
    if (idsOrKeys.length === 0) return [];
    return (await this.bulk(idsOrKeys, GRAPH_FIELDS)).map((raw) => {
      const edges = toEdges(raw);
      return {
        info: toInfo(raw),
        graph: { id: String(raw.id), key: String(raw.key), edges },
        directCount: new Set(edges.map((e) => e.to.key)).size,
      };
    });
  }

  private async search(jql: string, fields: string[], limit: number, reconcile: string[] = []) {
    const issues: any[] = [];
    let nextPageToken: string | undefined;
    do {
      const body: any = await this.read(route`/rest/api/3/search/jql`, 'the search results', {
        method: 'POST',
        body: {
          jql,
          fields,
          maxResults: Math.min(PAGE, limit - issues.length + 1),
          ...(nextPageToken ? { nextPageToken } : {}),
          ...(reconcile.length ? { reconcileIssues: reconcile.slice(0, 50).map(Number) } : {}),
        },
      });
      issues.push(...(body.issues ?? []));
      nextPageToken = body.isLast ? undefined : body.nextPageToken;
    } while (nextPageToken && issues.length <= limit);
    return { issues: issues.slice(0, limit), more: issues.length > limit || Boolean(nextPageToken) };
  }

  /** Children through the parent field, which covers epics and both project styles. */
  async children(parents: string[], limit: number, reconcile: string[]) {
    const parts = await mapLimit(chunk(parents, 50), 3, (part) =>
      this.search(`parent in (${part.map(jqlString).join(', ')}) ORDER BY key ASC`, ['parent'], limit, reconcile),
    );
    return {
      more: parts.some((p) => p.more),
      children: parts
        .flatMap((p) => p.issues)
        .filter((raw) => raw.fields?.parent?.key)
        .map((raw) => ({ parentKey: String(raw.fields.parent.key), id: String(raw.id), key: String(raw.key) })),
    };
  }

  /** Text-index hits for any of the keys. The caller must confirm each one. */
  async textCandidates(keys: string[], limit: number, reconcile: string[]) {
    const parts = await mapLimit(chunk(keys, 20), 3, (part) =>
      this.search(
        part.map((key) => `text ~ ${jqlString(jqlString(key))}`).join(' OR '),
        [...INFO_FIELDS, 'description', 'comment'],
        limit,
        reconcile,
      ),
    );
    const byId = new Map<string, { info: IssueInfo; candidate: MentionCandidate }>();
    for (const raw of parts.flatMap((p) => p.issues)) {
      const f = raw.fields ?? {};
      byId.set(String(raw.id), {
        info: toInfo(raw),
        candidate: {
          id: String(raw.id),
          key: String(raw.key),
          parts: [
            { where: 'title', text: String(f.summary ?? '') },
            { where: 'description', text: adfToText(f.description) },
            { where: 'comments', text: (f.comment?.comments ?? []).map((c: any) => adfToText(c.body)).join('\n') },
          ],
        },
      });
    }
    return { more: parts.some((p) => p.more), hits: [...byId.values()] };
  }

  async findInProject(projectId: string, words: string[], limit: number): Promise<IssueInfo[]> {
    const filters = words.map((w) => `summary ~ ${jqlString(`${w}*`)}`);
    // Unquoted, a number is read as a project id rather than as a key or a name.
    if (!/^\d+$/.test(projectId)) throw new AppError('bad_input', 'The project is not valid. Reload the page.');
    const jql = `${[`project = ${projectId}`, ...filters].join(' AND ')} ORDER BY updated DESC`;
    return (await this.search(jql, INFO_FIELDS, limit)).issues.map(toInfo);
  }

  /** One readable ticket of a project, to turn a project key into its id with the viewer's own access. */
  async findInProjectKey(projectKey: string): Promise<IssueInfo[]> {
    try {
      return (await this.search(`project = ${jqlString(projectKey)}`, INFO_FIELDS, 1)).issues.map(toInfo);
    } catch (error) {
      // Jira answers 400 when the project does not exist for this viewer.
      if (error instanceof AppError && error.status === 400) return [];
      throw error;
    }
  }

  async permissions(scope: { issueId: string } | { projectId: string }, keys: string[]): Promise<Record<string, boolean>> {
    const query = new URLSearchParams({ permissions: keys.join(','), ...scope });
    const res = await this.call(route`/rest/api/3/mypermissions?${query}`);
    // Jira answers 404 or 400 for a ticket this user cannot see: that is a "no", not a crash.
    if ([400, 401, 403, 404].includes(res.status)) return {};
    if (res.status < 200 || res.status >= 300) throw new AppError('jira_error', `Jira returned an error (${res.status}) while checking your permissions.`);
    const body = await res.json();
    return Object.fromEntries(keys.map((k) => [k, body.permissions?.[k]?.havePermission === true]));
  }

  /** Display names for account ids. Missing names are left out. */
  async names(accountIds: string[]): Promise<Record<string, string>> {
    const unique = [...new Set(accountIds)];
    const out: Record<string, string> = {};
    await mapLimit(chunk(unique, 50), 2, async (part) => {
      const query = new URLSearchParams({ maxResults: '50' });
      part.forEach((id) => query.append('accountId', id));
      const res = await this.call(route`/rest/api/3/user/bulk?${query}`);
      // Browsing users can be switched off for a person; the page still works without names.
      if (res.status !== 200) return;
      for (const user of (await res.json()).values ?? []) out[user.accountId] = String(user.displayName);
    });
    return out;
  }

  async linkTypes(): Promise<LinkType[]> {
    const res = await this.call(route`/rest/api/3/issueLinkType`);
    if (res.status !== 200) return [];
    return (await res.json()).issueLinkTypes ?? [];
  }

  private async pages(get: (query: URLSearchParams) => Route, list: string, what: string): Promise<any[]> {
    const out: any[] = [];
    for (let page = 0; page < 10; page += 1) {
      const body = await this.read(get(new URLSearchParams({ startAt: String(out.length), maxResults: '100' })), what);
      const items = body[list] ?? [];
      out.push(...items);
      if (items.length === 0 || out.length >= (body.total ?? 0)) break;
    }
    return out;
  }

  issueTypes(projectId: string): Promise<IssueType[]> {
    return this.pages((q) => route`/rest/api/3/issue/createmeta/${projectId}/issuetypes?${q}`, 'issueTypes', 'the issue types');
  }

  async createFields(projectId: string, typeId: string): Promise<FieldMeta[]> {
    const fields = await this.pages(
      (q) => route`/rest/api/3/issue/createmeta/${projectId}/issuetypes/${typeId}?${q}`,
      'fields',
      'the fields for new tickets',
    );
    return fields.map((f) => ({ key: String(f.key ?? f.fieldId), required: f.required === true, hasDefault: f.hasDefaultValue === true }));
  }

  async createIssue(fields: Record<string, unknown>): Promise<{ id: string; key: string }> {
    const res = await this.call(route`/rest/api/3/issue`, { method: 'POST', body: { fields } });
    if (res.status === 201 || res.status === 200) {
      const body = await res.json();
      return { id: String(body.id), key: String(body.key) };
    }
    const body = await res.json().catch(() => ({}));
    const reasons = [...(body.errorMessages ?? []), ...Object.values(body.errors ?? {})].join(' ');
    throw new AppError(res.status === 403 ? 'no_permission' : 'jira_error', `Jira would not create a ticket. ${reasons}`.trim());
  }

  /** Reads back as "<from> <outward phrase> <to>". */
  async createLink(typeId: string, from: string, to: string): Promise<void> {
    const res = await this.call(route`/rest/api/3/issueLink`, {
      method: 'POST',
      body: { type: { id: typeId }, inwardIssue: { id: from }, outwardIssue: { id: to } },
    });
    if (res.status < 200 || res.status >= 300) throw new AppError('jira_error', `Jira would not link two tickets (${res.status}).`);
  }

  async transitions(issueId: string): Promise<JiraTransition[]> {
    const query = new URLSearchParams({ expand: 'transitions.fields' });
    const body = await this.read(route`/rest/api/3/issue/${issueId}/transitions?${query}`, 'the workflow');
    return (body.transitions ?? []).map((t: any) => ({
      id: String(t.id),
      category: String(t.to?.statusCategory?.key ?? ''),
      needsFields: Object.values(t.fields ?? {}).some((f: any) => f.required && !f.hasDefaultValue),
    }));
  }

  async transition(issueId: string, transitionId: string): Promise<boolean> {
    const res = await this.call(route`/rest/api/3/issue/${issueId}/transitions`, { method: 'POST', body: { transition: { id: transitionId } } });
    return res.status >= 200 && res.status < 300;
  }
}
