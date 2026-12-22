import { MAX_SUSPECTS, findSuspects } from '../core/mentions';
import { MAX_ISSUES, trace } from '../core/trace';
import type { Graph, TracedIssue, TraceResult } from '../core/types';
import { AppError } from './errors';
import type { IssueInfo, Jira, LoadedIssue } from './jira';

export interface LiveTrace {
  source: IssueInfo;
  /** Distinct tickets Jira shows directly on the decision: links plus sub-tasks. */
  directCount: number;
  result: TraceResult;
  suspects: TracedIssue[];
  infos: Map<string, IssueInfo>;
}

/** Loads the graph level by level, letting the pure trace() say what it still needs. */
export async function liveTrace(jira: Jira, sourceIdOrKey: string, reconcile: string[] = []): Promise<LiveTrace> {
  const graph: Graph = { issues: new Map(), unreadable: new Set(), childrenCut: false };
  const infos = new Map<string, IssueInfo>();

  const add = async (keys: string[]): Promise<LoadedIssue[]> => {
    const loaded = await jira.loadIssues(keys);
    const readable = loaded.map((l) => l.graph.key);
    // Asking for more children than the cap allows would only be thrown away.
    const { children, more } = readable.length
      ? await jira.children(readable, MAX_ISSUES + 1, reconcile)
      : { children: [], more: false };
    if (more) graph.childrenCut = true;
    for (const item of loaded) {
      const own = children.filter((c) => c.parentKey === item.graph.key);
      item.graph.edges.push(...own.map((c) => ({ kind: 'child' as const, phrase: 'has child', to: { id: c.id, key: c.key } })));
      graph.issues.set(item.graph.key, item.graph);
      infos.set(item.info.id, item.info);
    }
    return loaded;
  };

  const [first] = await add([sourceIdOrKey]);
  if (!first) throw new AppError('not_found', 'That ticket does not exist, or you do not have access to it.');

  let result = trace(first.info.key, graph);
  // Each round completes at least one level, so depth + 1 rounds are enough.
  while (result.needs.length > 0) {
    const asked = result.needs;
    await add(asked);
    for (const key of asked) if (!graph.issues.has(key)) graph.unreadable.add(key);
    result = trace(first.info.key, graph);
  }

  const source: TracedIssue = { id: first.info.id, key: first.info.key, depth: 0, path: [] };
  const anchors = [source, ...result.tagged];
  const found = await jira.textCandidates(anchors.map((a) => a.key), 100, reconcile);
  const all = findSuspects(anchors, found.hits.map((h) => h.candidate), new Set(result.unknown.map((u) => u.key)));
  const suspects = all.slice(0, MAX_SUSPECTS);
  result.truncated.mentions = found.more || all.length > suspects.length;
  for (const hit of found.hits) infos.set(hit.info.id, hit.info);

  return { source: first.info, directCount: first.directCount, result, suspects, infos };
}
