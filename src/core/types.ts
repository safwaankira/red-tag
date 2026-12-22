/** Shared shapes for the pure core. Nothing in src/core imports Forge. */

export type EdgeKind = 'link' | 'subtask' | 'child';

export interface IssueRef {
  id: string;
  key: string;
}

export interface Edge {
  kind: EdgeKind;
  /** The readable phrase seen from the "from" issue, such as "is implemented by". */
  phrase: string;
  to: IssueRef;
  /** Names on the link type, used to decide whether the link means "built on". */
  linkType?: { name: string; inward: string; outward: string };
}

export interface GraphIssue extends IssueRef {
  edges: Edge[];
}

/** What is known about Jira so far. It may be partial: trace() reports what it still needs. */
export interface Graph {
  issues: Map<string, GraphIssue>;
  /** Keys Jira refused to return to this viewer. */
  unreadable: Set<string>;
  /** True when a list of children was cut short while loading. */
  childrenCut?: boolean;
}

/** One hop: "<previous issue> <phrase> <key>". */
export interface Step extends IssueRef {
  phrase: string;
}

export interface TracedIssue extends IssueRef {
  depth: number;
  path: Step[];
}

export interface Truncation {
  /** More tickets exist than the issue cap allows. */
  issues: boolean;
  /** Something is linked beyond the depth cap. */
  depth: boolean;
  /** The text search was cut short. */
  mentions: boolean;
}

export interface TraceResult {
  source: string;
  tagged: TracedIssue[];
  /** Reached, but unreadable for this viewer. Callers may show the count only. */
  unknown: TracedIssue[];
  /** Reached, but not loaded into the graph yet. Empty when the trace is complete. */
  needs: string[];
  truncated: Truncation;
}

/** What is stored for a ticket in a recall. ESCAPED is never stored; it is computed live. */
export type StoredState = 'held' | 'cleared' | 'reworked' | 'suspect' | 'dismissed' | 'deleted';

export type ViewState =
  | 'ESCAPED'
  | 'HELD'
  | 'SUSPECT'
  | 'REWORKED'
  | 'CLEARED'
  | 'DISMISSED'
  | 'DELETED';

export type AnswerAction = 'clear' | 'rework' | 'hold' | 'confirm' | 'dismiss';

export interface Answer {
  by: string;
  at: number;
  note: string;
  requestId: string;
}
