import { useState } from 'react';
import type { AnswerAction, ViewState } from '../../../src/core/types';
import { call, messageOf, newRequestId } from './api';
import { Button, Field } from './parts';

export const TEAR_MS = 520;

const COPY: Record<'clear' | 'rework', { label: string; hint: string; missing: string; submit: string }> = {
  clear: { label: 'Why is this ticket not affected?', hint: 'The next person will read this instead of asking you.', missing: 'Say why this ticket is not affected.', submit: 'Mark not affected' },
  rework: { label: 'What changed in this ticket?', hint: 'Say what it does now instead.', missing: 'Say what changed in this ticket.', submit: 'Mark reworked' },
};

/**
 * Buttons plus the short form behind them. `issueId` is left out in the ticket sidebar, where
 * the server takes the ticket from Jira's own context.
 */
export function AnswerForm(props: { recallId: string; issueId?: string; view: ViewState; label: string; onDone: (view: ViewState) => void; stamp?: boolean }) {
  const [open, setOpen] = useState<'clear' | 'rework'>();
  const [note, setNote] = useState('');
  const [requestId, setRequestId] = useState(newRequestId);
  const [busy, setBusy] = useState<AnswerAction>();
  const [error, setError] = useState<string>();
  const look = props.stamp ? 'stamp' : 'plain';

  const send = async (action: AnswerAction, text = '') => {
    setBusy(action);
    setError(undefined);
    try {
      const { view } = await call('answer', { recallId: props.recallId, action, note: text, requestId, ...(props.issueId ? { issueId: props.issueId } : {}) });
      setOpen(undefined);
      setNote('');
      setRequestId(newRequestId());
      props.onDone(view);
    } catch (e) {
      // The id stays the same, so a retry of an answer that did arrive changes nothing.
      setError(messageOf(e));
    } finally {
      setBusy(undefined);
    }
  };

  const problem = error && (
    <p className="field-error" role="alert">
      {error}
    </p>
  );

  if (open) {
    const copy = COPY[open];
    return (
      <form
        className="answer-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy) return;
          if (note.trim()) void send(open, note.trim());
          else setError(copy.missing);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !busy) setOpen(undefined);
        }}
      >
        <Field label={copy.label} hint={copy.hint} value={note} onChange={setNote} error={error} rows={2} autoFocus />
        <div className="actions">
          <Button type="submit" look={props.stamp ? 'stamp' : 'primary'} busy={busy !== undefined}>
            {busy ? 'Saving…' : copy.submit}
          </Button>
          <Button look="quiet" onClick={() => setOpen(undefined)} disabled={busy !== undefined}>
            Cancel
          </Button>
        </div>
      </form>
    );
  }

  const choose = (action: 'clear' | 'rework') => {
    setError(undefined);
    setRequestId(newRequestId());
    setOpen(action);
  };
  const about = (text: string) => ({ 'aria-label': `${text}: ${props.label}` });

  return (
    <div>
      <div className="actions">
        {(props.view === 'HELD' || props.view === 'ESCAPED') && (
          <>
            <Button look={look} onClick={() => choose('clear')} {...about('Not affected')}>
              Not affected
            </Button>
            <Button look={look} onClick={() => choose('rework')} {...about('Reworked')}>
              Reworked
            </Button>
          </>
        )}
        {props.view === 'SUSPECT' && (
          <>
            <Button look={look} busy={busy === 'confirm'} disabled={busy !== undefined} onClick={() => void send('confirm')} {...about('It is built on this')}>
              It is built on this
            </Button>
            <Button look={look} busy={busy === 'dismiss'} disabled={busy !== undefined} onClick={() => void send('dismiss')} {...about('Not related')}>
              Not related
            </Button>
          </>
        )}
        {(props.view === 'CLEARED' || props.view === 'REWORKED' || props.view === 'DISMISSED') && (
          <Button look="quiet" busy={busy === 'hold'} onClick={() => void send('hold')} {...about('Put back on hold')}>
            Put back on hold
          </Button>
        )}
      </div>
      {problem}
    </div>
  );
}
