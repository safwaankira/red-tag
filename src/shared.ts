/** Shapes sent from the resolver to the UI. Types only: safe to import from both sides. */
import type { AnswerAction, Truncation, ViewState } from './core/types';
import type { ErrorCode } from './service/errors';
import type { EventType } from './service/store';

export interface TicketView {
  id: string;
  key: string;
  title: string;
  status: string;
  done: boolean;
  type: string;
}

export interface PathStep {
  phrase: string;
  /** null when this viewer cannot read that ticket. */
  key: string | null;
}

export interface PreviewItem extends TicketView {
  depth: number;
  path: PathStep[];
}

export interface Preview {
  source: TicketView;
  directCount: number;
  tagged: PreviewItem[];
  suspects: PreviewItem[];
  unknownCount: number;
  truncated: Truncation;
  existingRecallId?: string;
  canStart: boolean;
}

export interface RecallSummary {
  id: string;
  status: 'open' | 'closed';
  source: TicketView;
  wrong: string;
  startedBy: string;
  startedAt: number;
  closedAt?: number;
  total: number;
  answered: number;
  escaped: number;
}

export interface PageView {
  projectKey: string;
  recalls: RecallSummary[];
  /** Recalls whose decision ticket this viewer cannot read. */
  hiddenCount: number;
  more: boolean;
  canEdit: boolean;
  sample: { loaded: boolean; sourceKey?: string };
}

export interface RecallItem {
  issueId: string;
  view: ViewState;
  found: 'linked' | 'mention';
  late: boolean;
  /** null when the viewer cannot read the ticket. Nothing else about it is sent. */
  ticket: TicketView | null;
  path: PathStep[];
  answer?: { by: string; at: number; note: string };
}

export interface HistoryItem {
  id: string;
  at: number;
  by: string;
  type: EventType;
  ticketKey?: string;
  aboutHidden: boolean;
  note?: string;
  count?: number;
}

export interface RecallView {
  id: string;
  status: 'open' | 'closed';
  closedReason?: 'done' | 'decision-deleted';
  closedBy?: string;
  closedAt?: number;
  source: TicketView;
  wrong: string;
  instead: string;
  startedBy: string;
  startedAt: number;
  lastScanAt: number;
  truncated: Truncation;
  unknownCount: number;
  items: RecallItem[];
  gate: { ok: boolean; message: string };
  history: HistoryItem[];
  historyMore: boolean;
  canEdit: boolean;
}

export interface LiveCounts {
  /** N: what Jira shows on the decision ticket. */
  linked: number;
  /** M: what the full trace finds right now. */
  found: number;
  truncated: Truncation;
  /** Tickets in the live trace that this recall does not hold yet. */
  untracked: number;
}

export interface PanelTag {
  recallId: string;
  view: ViewState;
  /** null when the viewer cannot read the decision ticket. */
  decision: { key: string; title: string; wrong: string; instead: string } | null;
  startedBy: string;
  startedAt: number;
  path: PathStep[];
  sourceKey: string | null;
  late: boolean;
  answer?: { by: string; at: number; note: string };
  recallPath: string | null;
}

export interface PanelView {
  issue: TicketView;
  tags: PanelTag[];
  ownRecall: { recallId: string; recallPath: string | null; total: number; answered: number } | null;
  canEdit: boolean;
}

export interface SamplePlan {
  issues: Array<{ title: string; note: string }>;
  projectKey: string;
  label: string;
}

export interface SampleProgress {
  done: boolean;
  created: number;
  total: number;
  sourceKey?: string;
  notes: string[];
}

export type Result<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string } };

export interface Api {
  getPage: { in: Record<string, never>; out: PageView };
  searchTickets: { in: { query: string }; out: TicketView[] };
  preview: { in: { sourceKey?: string }; out: Preview };
  startRecall: { in: { sourceKey?: string; wrong: string; instead: string }; out: { recallId: string; existed: boolean; recallPath: string | null } };
  getRecall: { in: { recallId: string }; out: RecallView };
  getCounts: { in: { recallId: string }; out: LiveCounts };
  answer: { in: { recallId: string; issueId?: string; action: AnswerAction; note: string; requestId: string }; out: { view: ViewState } };
  rescan: { in: { recallId: string; requestId: string }; out: { added: number } };
  closeRecall: { in: { recallId: string }; out: { closed: true } };
  getPanel: { in: Record<string, never>; out: PanelView };
  samplePlan: { in: Record<string, never>; out: SamplePlan };
  loadSample: { in: Record<string, never>; out: SampleProgress };
}
