import type { Edge, Graph, Step, TraceResult, TracedIssue } from './types';

export const MAX_DEPTH = 4;
export const MAX_ISSUES = 200;

/**
 * Links that do not mean "built on". Matched on the type's name and both phrases,
 * because admins can rename link types.
 */
const NOT_BUILT_ON = /\b(duplicat|clone)/i;

export function isFollowed(edge: Edge): boolean {
  if (edge.kind !== 'link' || !edge.linkType) return true;
  const { name, inward, outward } = edge.linkType;
  return ![name, inward, outward].some((s) => NOT_BUILT_ON.test(s));
}

export interface TraceOptions {
  maxDepth?: number;
  maxIssues?: number;
}

/**
 * Breadth-first walk from the source over links (both directions), sub-tasks and children.
 *
 * Pure: it reads only the graph it is given. When it reaches an issue the graph does not hold,
 * it lists the key in `needs`, so a loader can fetch it and call trace() again.
 */
export function trace(sourceKey: string, graph: Graph, options: TraceOptions = {}): TraceResult {
  const maxDepth = options.maxDepth ?? MAX_DEPTH;
  const maxIssues = options.maxIssues ?? MAX_ISSUES;
  const result: TraceResult = {
    source: sourceKey,
    tagged: [],
    unknown: [],
    needs: [],
    truncated: { issues: graph.childrenCut === true, depth: false, mentions: false },
  };

  const source = graph.issues.get(sourceKey);
  if (!source) {
    if (!graph.unreadable.has(sourceKey)) result.needs.push(sourceKey);
    return result;
  }

  const seen = new Set<string>([sourceKey]);
  let level: TracedIssue[] = [{ id: source.id, key: source.key, depth: 0, path: [] }];
  let count = 0;

  while (level.length > 0) {
    const next: TracedIssue[] = [];
    for (const from of level) {
      const node = graph.issues.get(from.key);
      if (!node) continue;
      for (const edge of node.edges) {
        if (!isFollowed(edge) || seen.has(edge.to.key)) continue;
        if (from.depth >= maxDepth) {
          result.truncated.depth = true;
          continue;
        }
        if (count >= maxIssues) {
          result.truncated.issues = true;
          continue;
        }
        seen.add(edge.to.key);
        count += 1;
        const step: Step = { id: edge.to.id, key: edge.to.key, phrase: edge.phrase };
        const found: TracedIssue = {
          id: edge.to.id,
          key: edge.to.key,
          depth: from.depth + 1,
          path: [...from.path, step],
        };
        if (graph.unreadable.has(found.key)) {
          result.unknown.push(found);
          continue;
        }
        result.tagged.push(found);
        if (graph.issues.has(found.key)) next.push(found);
        else result.needs.push(found.key);
      }
    }
    level = next;
  }

  // An issue at the depth cap whose own links lead only to issues found at the same depth
  // later in the walk is not a cut: re-check against everything that was seen.
  if (result.truncated.depth) {
    result.truncated.depth = result.tagged.some(
      (t) =>
        t.depth === maxDepth &&
        (graph.issues.get(t.key)?.edges ?? []).some((e) => isFollowed(e) && !seen.has(e.to.key)),
    );
  }
  return result;
}

/** "SHOP-3 is implemented by SHOP-7, which has sub-task SHOP-9" */
export function evidenceText(
  sourceKey: string | null,
  path: ReadonlyArray<{ phrase: string; key: string | null }>,
): string {
  const name = (key: string | null) => key ?? 'a ticket you cannot see';
  return path.reduce(
    (text, step, i) => `${text}${i === 0 ? ' ' : ', which '}${step.phrase} ${name(step.key)}`,
    name(sourceKey),
  );
}

export function isTruncated(t: { issues: boolean; depth: boolean; mentions: boolean }): boolean {
  return t.issues || t.depth || t.mentions;
}

/** Plain sentences saying exactly what was cut. Empty when the trace is complete. */
export function truncationNotes(t: { issues: boolean; depth: boolean; mentions: boolean }): string[] {
  const notes: string[] = [];
  if (t.issues) notes.push(`More tickets are connected than the limit of ${MAX_ISSUES}. The rest are not listed.`);
  if (t.depth) notes.push(`Links continue past ${MAX_DEPTH} steps from the decision. Tickets further out are not listed.`);
  if (t.mentions) notes.push('Too many tickets mention these keys to check them all. Some mentions are not listed.');
  return notes;
}
