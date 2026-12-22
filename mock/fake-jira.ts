/**
 * An in-memory stand-in for the Jira REST endpoints the app calls. Used by the tests and by
 * the local mock page. It is never imported from src/ and never reaches the production build.
 */
import type { Requester } from '../src/service/jira';
import type { KV } from '../src/service/store';

export interface FakeIssue {
  id: string;
  key: string;
  projectId: string;
  title: string;
  description?: unknown;
  comments?: string[];
  type: string;
  subtask?: boolean;
  parentId?: string;
  status: 'To Do' | 'In Progress' | 'Done';
  labels?: string[];
}

interface FakeLink {
  type: LinkTypeRow;
  /** "<from> <outward> <to>" */
  from: string;
  to: string;
}

interface LinkTypeRow {
  id: string;
  name: string;
  inward: string;
  outward: string;
}

const LINK_TYPES: LinkTypeRow[] = [
  { id: '1', name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
  { id: '2', name: 'Cloners', inward: 'is cloned by', outward: 'clones' },
  { id: '3', name: 'Duplicate', inward: 'is duplicated by', outward: 'duplicates' },
  { id: '4', name: 'Relates', inward: 'relates to', outward: 'relates to' },
];

const CATEGORY = { 'To Do': 'new', 'In Progress': 'indeterminate', Done: 'done' } as const;

export class FakeJira {
  issues = new Map<string, FakeIssue>();
  links: FakeLink[] = [];
  linkTypes = LINK_TYPES;
  issueTypes = [
    { id: '100', name: 'Epic', subtask: false, hierarchyLevel: 1 },
    { id: '101', name: 'Task', subtask: false, hierarchyLevel: 0 },
    { id: '102', name: 'Sub-task', subtask: true, hierarchyLevel: -1 },
  ];
  /** Extra required fields per issue type id. */
  requiredFields: Record<string, string[]> = {};
  noLabels = false;
  users: Record<string, string> = { 'user-1': 'Priya Shah' };
  projects: Record<string, string> = { '10000': 'SHOP' };
  /** Ids the current user cannot browse. */
  hidden = new Set<string>();
  denied = new Set<string>();
  /** Ids on which the current user may not edit. */
  readOnly = new Set<string>();
  /** Queue of Retry-After values to answer with before serving anything. */
  throttle: Array<string | null> = [];
  calls: Array<{ method: string; path: string; body: any }> = [];
  private sequence = 0;

  add(issue: Partial<FakeIssue> & { title: string }): FakeIssue {
    const projectId = issue.projectId ?? '10000';
    this.sequence += 1;
    const number = [...this.issues.values()].filter((i) => i.projectId === projectId).length + 1;
    const full: FakeIssue = { id: String(20000 + this.sequence), key: `${this.projects[projectId]}-${number}`, projectId, type: 'Task', status: 'To Do', ...issue };
    this.issues.set(full.id, full);
    return full;
  }

  link(from: FakeIssue, typeName: string, to: FakeIssue) {
    this.links.push({ type: this.linkTypes.find((t) => t.name === typeName) as LinkTypeRow, from: from.id, to: to.id });
  }

  private find(idOrKey: string) {
    return this.issues.get(idOrKey) ?? [...this.issues.values()].find((i) => i.key.toUpperCase() === idOrKey.toUpperCase());
  }

  private visible = (i: FakeIssue | undefined): i is FakeIssue => i !== undefined && !this.hidden.has(i.id);

  private raw(i: FakeIssue) {
    const ref = (id: string) => ({ id, key: this.issues.get(id)?.key });
    return {
      id: i.id,
      key: i.key,
      fields: {
        summary: i.title,
        status: { name: i.status, statusCategory: { key: CATEGORY[i.status] } },
        issuetype: { name: i.type },
        project: { id: i.projectId },
        description: i.description ?? null,
        comment: { comments: (i.comments ?? []).map((body) => ({ body })) },
        ...(i.parentId ? { parent: ref(i.parentId) } : {}),
        subtasks: [...this.issues.values()].filter((s) => s.subtask && s.parentId === i.id).map((s) => ref(s.id)),
        issuelinks: this.links.flatMap((l): object[] => {
          if (l.from === i.id) return [{ type: l.type, outwardIssue: ref(l.to) }];
          if (l.to === i.id) return [{ type: l.type, inwardIssue: ref(l.from) }];
          return [];
        }),
      },
    };
  }

  /** Understands only the few JQL shapes the app sends, and fails loudly on anything else. */
  private jql(jql: string): FakeIssue[] {
    const all = [...this.issues.values()].filter(this.visible);
    const parents = /^parent in \((.+)\) ORDER BY key ASC$/.exec(jql);
    if (parents) {
      const keys = new Set([...(parents[1] as string).matchAll(/"([^"]+)"/g)].map((m) => m[1]));
      return all.filter((i) => i.parentId && keys.has(this.issues.get(i.parentId)?.key));
    }
    if (jql.startsWith('text ~ ')) {
      const keys = [...jql.matchAll(/text ~ "\\"([^"\\]+)\\""/g)].map((m) => (m[1] as string).toLowerCase());
      // Deliberately loose, like a real text index: a prefix hit still comes back.
      return all.filter((i) => {
        const hay = JSON.stringify([i.title, i.description, i.comments]).toLowerCase();
        return keys.some((k) => hay.includes(k));
      });
    }
    const project = /^project = "([^"]+)"/.exec(jql);
    if (project) {
      const words = [...jql.matchAll(/summary ~ "([^"*]+)\*"/g)].map((m) => (m[1] as string).toLowerCase());
      const mine = all.filter((i) => i.projectId === project[1] || this.projects[i.projectId] === project[1]);
      return mine.filter((i) => words.every((w) => i.title.toLowerCase().split(/\W+/).some((t) => t.startsWith(w))));
    }
    throw new Error(`FakeJira does not understand this JQL: ${jql}`);
  }

  request: Requester = async (route, init) => {
    const method = init?.method ?? 'GET';
    const url = new URL(route.value, 'https://example.invalid');
    const path = url.pathname.replace('/rest/api/3', '');
    const body = init?.body ? JSON.parse(init.body) : undefined;
    this.calls.push({ method, path, body });
    if (this.throttle.length > 0) return reply(429, {}, this.throttle.shift());

    if (path === '/issue/bulkfetch') {
      const found = (body.issueIdsOrKeys as string[]).map((k) => this.find(k)).filter(this.visible);
      return reply(200, { issues: [...new Set(found)].map((i) => this.raw(i)), issueErrors: [] });
    }
    if (path === '/search/jql') {
      const hits = this.jql(body.jql);
      const start = Number(body.nextPageToken ?? 0);
      const end = start + body.maxResults;
      const isLast = end >= hits.length;
      return reply(200, { issues: hits.slice(start, end).map((i) => this.raw(i)), isLast, ...(isLast ? {} : { nextPageToken: String(end) }) });
    }
    if (path === '/mypermissions') {
      const issueId = url.searchParams.get('issueId');
      if (issueId && !this.visible(this.issues.get(issueId))) return reply(404, {});
      const keys = (url.searchParams.get('permissions') ?? '').split(',');
      return reply(200, {
        permissions: Object.fromEntries(keys.map((k) => [k, { havePermission: !this.denied.has(k) && !(k === 'EDIT_ISSUES' && issueId && this.readOnly.has(issueId)) }])),
      });
    }
    if (path === '/user/bulk') {
      const ids = url.searchParams.getAll('accountId').filter((id) => this.users[id]);
      return reply(200, { values: ids.map((accountId) => ({ accountId, displayName: this.users[accountId] })) });
    }
    if (path === '/issueLinkType') return reply(200, { issueLinkTypes: this.linkTypes });
    if (path === '/issueLink' && method === 'POST') {
      const type = this.linkTypes.find((t) => t.id === body.type.id);
      if (!type) return reply(404, {});
      this.links.push({ type, from: body.inwardIssue.id, to: body.outwardIssue.id });
      return reply(201, {});
    }
    const meta = /^\/issue\/createmeta\/[^/]+\/issuetypes(?:\/(\d+))?$/.exec(path);
    if (meta) {
      if (!meta[1]) return reply(200, { issueTypes: this.issueTypes, total: this.issueTypes.length });
      const names = ['summary', 'project', 'issuetype', 'description', ...(this.noLabels ? [] : ['labels'])];
      const extra = this.requiredFields[meta[1]] ?? [];
      const fields = [...names.map((key) => ({ key, required: key === 'summary', hasDefaultValue: false })), ...extra.map((key) => ({ key, required: true, hasDefaultValue: false }))];
      return reply(200, { fields, total: fields.length });
    }
    if (path === '/issue' && method === 'POST') {
      const type = this.issueTypes.find((t) => t.id === body.fields.issuetype.id);
      const issue = this.add({
        title: body.fields.summary,
        description: body.fields.description,
        projectId: body.fields.project.id,
        type: type?.name ?? 'Task',
        subtask: type?.subtask ?? false,
        labels: body.fields.labels,
        ...(body.fields.parent ? { parentId: body.fields.parent.id } : {}),
      });
      return reply(201, { id: issue.id, key: issue.key });
    }
    const moves = /^\/issue\/(\d+)\/transitions$/.exec(path);
    if (moves) {
      const issue = this.issues.get(moves[1] as string) as FakeIssue;
      // A workflow that cannot jump straight from To Do to Done.
      const next = issue.status === 'To Do' ? 'In Progress' : 'Done';
      if (method === 'POST') {
        issue.status = next;
        return reply(204, undefined);
      }
      return reply(200, { transitions: [{ id: next, to: { statusCategory: { key: CATEGORY[next] } }, fields: {} }] });
    }
    throw new Error(`FakeJira has no endpoint ${method} ${path}`);
  };
}

function reply(status: number, body: unknown, retryAfter?: string | null) {
  return {
    status,
    headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? (retryAfter ?? null) : null) },
    json: async () => structuredClone(body),
    text: async () => JSON.stringify(body),
  };
}

export class MemoryKV implements KV {
  data = new Map<string, unknown>();
  /** Largest value written, in bytes, to check against the 240 KiB limit. */
  largest = 0;
  private put(key: string, value: unknown) {
    if (!/^(?!\s+$)[a-zA-Z0-9:._\s\-#]+$/.test(key) || key.length > 500) throw new Error(`Invalid key: ${key}`);
    this.largest = Math.max(this.largest, new TextEncoder().encode(JSON.stringify(value)).length);
    this.data.set(key, structuredClone(value));
  }
  async get<T>(key: string) {
    return structuredClone(this.data.get(key)) as T | undefined;
  }
  async set(key: string, value: unknown) {
    this.put(key, value);
  }
  async setIfAbsent(key: string, value: unknown) {
    if (this.data.has(key)) return false;
    this.put(key, value);
    return true;
  }
  async delete(key: string) {
    this.data.delete(key);
  }
  async batchGet<T>(keys: string[]) {
    if (keys.length > 25) throw new Error('batch too large');
    return new Map(keys.filter((k) => this.data.has(k)).map((k) => [k, structuredClone(this.data.get(k)) as T]));
  }
  async batchSet(items: Array<{ key: string; value: unknown }>) {
    if (items.length > 25) throw new Error('batch too large');
    items.forEach((i) => this.put(i.key, i.value));
  }
  async query<T>(prefix: string, cursor?: string) {
    const keys = [...this.data.keys()].filter((k) => k.startsWith(prefix)).sort();
    const start = cursor ? Number(cursor) : 0;
    const results = keys.slice(start, start + 100).map((key) => ({ key, value: structuredClone(this.data.get(key)) as T }));
    return { results, ...(start + 100 < keys.length ? { nextCursor: String(start + 100) } : {}) };
  }
}
