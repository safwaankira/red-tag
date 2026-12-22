import type { Answer, AnswerAction, StoredState, ViewState } from './types';

export const MAX_NOTE = 1000;

export function viewState(state: StoredState, isDone: boolean): ViewState {
  switch (state) {
    case 'held':
      return isDone ? 'ESCAPED' : 'HELD';
    case 'suspect':
      return 'SUSPECT';
    case 'cleared':
      return 'CLEARED';
    case 'reworked':
      return 'REWORKED';
    case 'dismissed':
      return 'DISMISSED';
    case 'deleted':
      return 'DELETED';
  }
}

export interface Badge {
  label: 'ESCAPED' | 'HELD' | 'CHECK' | 'REWORKED' | 'CLEARED';
  /** A Jira lozenge colour. */
  type: 'removed' | 'moved' | 'success';
}

/** Most urgent first: a ticket can be in several recalls, but has room for one word. */
const BADGES: Array<[ViewState, Badge]> = [
  ['ESCAPED', { label: 'ESCAPED', type: 'removed' }],
  ['HELD', { label: 'HELD', type: 'removed' }],
  ['SUSPECT', { label: 'CHECK', type: 'moved' }],
  ['REWORKED', { label: 'REWORKED', type: 'success' }],
  ['CLEARED', { label: 'CLEARED', type: 'success' }],
];

export function badgeFor(views: ViewState[]): Badge | null {
  return BADGES.find(([view]) => views.includes(view))?.[1] ?? null;
}

export interface GateItem {
  view: ViewState;
  readable: boolean;
}

export interface Gate {
  ok: boolean;
  held: number;
  escaped: number;
  suspect: number;
  /** How many of the blocking tickets this viewer cannot read. */
  hidden: number;
  message: string;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The one rule for closing: nothing held, escaped or still suspect. */
export function closeGate(items: GateItem[]): Gate {
  const of = (v: ViewState) => items.filter((i) => i.view === v).length;
  const held = of('HELD');
  const escaped = of('ESCAPED');
  const suspect = of('SUSPECT');
  const hidden = items.filter((i) => !i.readable && ['HELD', 'ESCAPED', 'SUSPECT'].includes(i.view)).length;
  const parts = [
    escaped && count(escaped, 'finished ticket has no answer', 'finished tickets have no answer'),
    held && count(held, 'ticket is still held', 'tickets are still held'),
    suspect && count(suspect, 'mention is not checked', 'mentions are not checked'),
  ].filter(Boolean) as string[];
  const ok = parts.length === 0;
  let message = ok ? 'Every ticket has an answer.' : `This recall cannot close yet: ${parts.join(', ')}.`;
  if (hidden) message += ` You cannot see ${hidden} of them; ask someone with access.`;
  return { ok, held, escaped, suspect, hidden, message };
}

export type Transition =
  | { ok: true; state: StoredState }
  | { ok: false; code: 'note_required' | 'note_too_long' | 'already_answered' | 'not_allowed'; message: string };

const ALLOWED: Record<AnswerAction, { from: StoredState[]; to: StoredState }> = {
  clear: { from: ['held'], to: 'cleared' },
  rework: { from: ['held'], to: 'reworked' },
  hold: { from: ['cleared', 'reworked', 'dismissed'], to: 'held' },
  confirm: { from: ['suspect'], to: 'held' },
  dismiss: { from: ['suspect'], to: 'dismissed' },
};

export function isAnswerAction(value: unknown): value is AnswerAction {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ALLOWED, value);
}

export function transition(state: StoredState, action: AnswerAction, note: string): Transition {
  const rule = ALLOWED[action];
  if (!rule.from.includes(state)) {
    if (state === 'cleared' || state === 'reworked') {
      return { ok: false, code: 'already_answered', message: 'This ticket already has an answer. Put it back on hold to change it.' };
    }
    return { ok: false, code: 'not_allowed', message: 'That step does not apply to this ticket any more. Refresh to see its current state.' };
  }
  if (note.length > MAX_NOTE) {
    return { ok: false, code: 'note_too_long', message: `Keep the note under ${MAX_NOTE} characters.` };
  }
  if (action === 'clear' && !note) {
    return { ok: false, code: 'note_required', message: 'Say why this ticket is not affected.' };
  }
  if (action === 'rework' && !note) {
    return { ok: false, code: 'note_required', message: 'Say what changed in this ticket.' };
  }
  return { ok: true, state: rule.to };
}

/** The same click arriving twice is a success, not a conflict. */
export function isRepeat(answer: Answer | undefined, requestId: string): boolean {
  return answer?.requestId === requestId;
}
