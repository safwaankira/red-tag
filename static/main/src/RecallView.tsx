import { useState } from 'react';
import type { ViewState } from '../../../src/core/types';
import type { HistoryItem, RecallItem, RecallView as Recall } from '../../../src/shared';
import { AnswerForm, TEAR_MS } from './AnswerForm';
import { call, messageOf, newRequestId, useLoad } from './api';
import { Button, CutNotice, Evidence, Headline, Notice, Problem, Skeleton, StateTag, Status, TicketLink, Title, UnknownNotice, When, plural } from './parts';

const GROUPS: Array<{ view: ViewState; title: string; about: string }> = [
  { view: 'ESCAPED', title: 'Escaped', about: 'Finished on the old decision, and nobody has answered for it.' },
  { view: 'HELD', title: 'Held', about: 'Built on the old decision. Someone needs to clear or rework it.' },
  { view: 'SUSPECT', title: 'Suspect', about: 'Not linked, but the text mentions a tagged ticket. Someone needs to check.' },
  { view: 'REWORKED', title: 'Reworked', about: 'Changed to follow the new direction.' },
  { view: 'CLEARED', title: 'Cleared', about: 'Checked and not affected.' },
  { view: 'DISMISSED', title: 'Not related', about: 'Mentioned it, but is not built on it.' },
  { view: 'DELETED', title: 'Deleted in Jira', about: 'Gone, so there is nothing left to answer.' },
];

const ANSWERED: ViewState[] = ['REWORKED', 'CLEARED', 'DISMISSED', 'DELETED'];

function what(event: HistoryItem): string {
  const ticket = event.ticketKey ?? (event.aboutHidden ? 'a ticket you cannot see' : 'a ticket');
  switch (event.type) {
    case 'started':
      return `started the recall and tagged ${plural(event.count ?? 0, 'ticket')}`;
    case 'clear':
      return `marked ${ticket} not affected`;
    case 'rework':
      return `marked ${ticket} reworked`;
    case 'hold':
      return `put ${ticket} back on hold`;
    case 'confirm':
      return `confirmed ${ticket} is built on this`;
    case 'dismiss':
      return `marked ${ticket} not related`;
    case 'rescanned':
      return event.count ? `rescanned and caught ${event.count} more` : 'rescanned and found nothing new';
    case 'closed':
      return 'closed the recall';
    case 'deleted':
      return `reported ${ticket === 'a ticket you cannot see' ? 'a ticket' : ticket} deleted`;
  }
}

function Row({ item, recall, onChanged }: { item: RecallItem; recall: Recall; onChanged: (view: ViewState, key: string) => void }) {
  const [torn, setTorn] = useState<ViewState>();
  const ticket = item.ticket;
  if (!ticket) return null;
  const active = recall.status === 'open' && recall.canEdit;
  return (
    <li className={`row${torn ? ' row-torn' : ''}`}>
      <div className="row-main">
        <p className="row-title">
          <StateTag state={torn ?? item.view} /> <TicketLink ticketKey={ticket.key} /> <span>{ticket.title}</span> <Status ticket={ticket} />
          {item.late && <span className="late">Caught later</span>}
        </p>
        <Evidence sourceKey={recall.source.key} path={item.path} />
        {item.answer?.note && (
          <p className="answer">
            <q>{item.answer.note}</q>{' '}
            <span className="small">
              {item.answer.by}, <When at={item.answer.at} />
            </span>
          </p>
        )}
      </div>
      {active && item.view !== 'DELETED' && (
        <div className="row-stub">
          <AnswerForm
            recallId={recall.id}
            issueId={item.issueId}
            view={item.view}
            label={ticket.key}
            onDone={(view) => {
              if (ANSWERED.includes(view)) {
                setTorn(view);
                setTimeout(() => onChanged(view, ticket.key), TEAR_MS);
              } else onChanged(view, ticket.key);
            }}
          />
        </div>
      )}
    </li>
  );
}

export function RecallView({ recallId, onBack }: { recallId: string; onBack: () => void }) {
  const recall = useLoad(`recall:${recallId}`, () => call('getRecall', { recallId }));
  const counts = useLoad(`counts:${recallId}`, () => call('getCounts', { recallId }));
  const [busy, setBusy] = useState<'rescan' | 'close'>();
  const [error, setError] = useState<string>();
  const [message, setMessage] = useState('');
  const [requestId, setRequestId] = useState(newRequestId);

  const back = (
    <Button look="link" onClick={onBack}>
      Back to all recalls
    </Button>
  );
  if (!recall.data) {
    return (
      <>
        {back}
        {recall.error ? <Problem message={recall.error} onRetry={() => void recall.reload()} /> : <Skeleton lines={6} label="Loading the recall" />}
      </>
    );
  }
  const data = recall.data;
  const open = data.status === 'open';
  const answered = data.items.filter((i) => ANSWERED.includes(i.view)).length;

  const run = async (kind: 'rescan' | 'close') => {
    setBusy(kind);
    setError(undefined);
    try {
      if (kind === 'rescan') {
        const { added } = await call('rescan', { recallId, requestId });
        setRequestId(newRequestId());
        setMessage(added ? `The rescan caught ${plural(added, 'more ticket')}.` : 'The rescan found nothing new.');
      } else {
        await call('closeRecall', { recallId });
        setMessage('Recall closed.');
      }
    } catch (e) {
      setMessage('');
      setError(messageOf(e));
    }
    // Reload after a refusal too: the last check may have caught more tickets.
    await Promise.all([recall.reload(), counts.reload()]);
    setBusy(undefined);
  };

  return (
    <>
      {back}
      <header className="recall-head">
        <Title>{data.source.title}</Title>
        <p className="small">
          <TicketLink ticketKey={data.source.key} /> <Status ticket={data.source} /> Recalled by {data.startedBy}, <When at={data.startedAt} />
        </p>
      </header>

      {!open && (
        <Notice>
          <strong>{data.closedReason === 'decision-deleted' ? 'Closed because the decision ticket was deleted in Jira.' : `Closed by ${data.closedBy ?? 'someone'}.`}</strong> {data.closedAt && <When at={data.closedAt} />}
        </Notice>
      )}

      <div className="live" aria-live="polite">
        {counts.data ? (
          <Headline linked={counts.data.linked} found={counts.data.found} atLeast={counts.data.truncated.issues || counts.data.truncated.depth} />
        ) : counts.error ? (
          <Problem message={`The live count did not load. ${counts.error}`} onRetry={() => void counts.reload()} />
        ) : (
          <p className="headline headline-wait">Counting tickets in Jira…</p>
        )}
      </div>

      <dl className="why">
        <div>
          <dt>What was wrong</dt>
          <dd>{data.wrong}</dd>
        </div>
        <div>
          <dt>Do this instead</dt>
          <dd>{data.instead}</dd>
        </div>
      </dl>

      <CutNotice truncated={data.truncated} />
      <UnknownNotice count={data.unknownCount} />
      {open && counts.data && counts.data.untracked > 0 && (
        <Notice tone="warning">
          <strong>{plural(counts.data.untracked, 'ticket was', 'tickets were')} connected since the last scan.</strong> Rescan to tag {counts.data.untracked === 1 ? 'it' : 'them'}.
        </Notice>
      )}

      <section className="control" aria-label="Progress">
        <div className="progress-text">
          <strong>
            {answered} of {data.items.length} answered
          </strong>
          <span className="small">
            Last scan <When at={data.lastScanAt} />
          </span>
        </div>
        <progress value={answered} max={Math.max(1, data.items.length)} aria-label="Tickets answered" />
        {open && data.canEdit && (
          <div className="actions">
            <Button busy={busy === 'rescan'} disabled={busy !== undefined} onClick={() => void run('rescan')}>
              {busy === 'rescan' ? 'Rescanning…' : 'Rescan'}
            </Button>
            <Button look="primary" busy={busy === 'close'} disabled={busy !== undefined || !data.gate.ok} aria-describedby="gate" onClick={() => void run('close')}>
              {busy === 'close' ? 'Checking once more…' : 'Close recall'}
            </Button>
            <p id="gate" className="small gate">
              {data.gate.message}
            </p>
          </div>
        )}
        {open && !data.canEdit && <p className="small">You can read this recall. You need permission to edit tickets in this project to change it.</p>}
        {error && <Problem message={error} />}
        <p className={message ? 'done-message' : 'sr'} role="status">
          {message}
        </p>
      </section>

      {recall.error && <Problem message={recall.error} onRetry={() => void recall.reload()} />}
      {data.items.length === 0 && <Notice>Nothing is connected to this decision yet. Rescan after links are added.</Notice>}
      {GROUPS.map((group) => {
        const items = data.items.filter((i) => i.view === group.view);
        if (items.length === 0) return null;
        const hidden = items.filter((i) => !i.ticket).length;
        return (
          <section key={group.view} className={`group group-${group.view.toLowerCase()}`}>
            <h2>
              {group.title} <span className="count">{items.length}</span>
            </h2>
            <p className="small">{group.about}</p>
            <ul className="rows">
              {items.map((item) => (
                <Row
                  key={item.issueId || item.view}
                  item={item}
                  recall={data}
                  onChanged={(_, key) => {
                    setMessage(`Saved your answer for ${key}.`);
                    void recall.reload();
                  }}
                />
              ))}
            </ul>
            {hidden > 0 && <p className="hidden-row">{plural(hidden, 'more ticket')} here that you cannot see.</p>}
          </section>
        );
      })}

      <details className="history">
        <summary>History ({data.history.length})</summary>
        <ol>
          {data.history.map((e) => (
            <li key={e.id}>
              <p>
                <strong>{e.by}</strong> {what(e)}
              </p>
              {e.note && <p className="wrap">{e.note}</p>}
              <p className="small">
                <When at={e.at} />
              </p>
            </li>
          ))}
        </ol>
        {data.historyMore && <p className="small">Only the first 1,000 entries are shown.</p>}
      </details>
    </>
  );
}
