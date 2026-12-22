import { router } from '@forge/bridge';
import { useState } from 'react';
import type { ViewState } from '../../../src/core/types';
import type { PanelTag } from '../../../src/shared';
import { AnswerForm, TEAR_MS } from './AnswerForm';
import { call, useLoad } from './api';
import { Button, Evidence, Problem, Skeleton, TicketLink, When, plural } from './parts';
import { StartFlow } from './StartFlow';

const STAMP: Record<ViewState, string> = {
  HELD: 'Held',
  ESCAPED: 'Escaped',
  SUSPECT: 'Check',
  CLEARED: 'Cleared',
  REWORKED: 'Reworked',
  DISMISSED: 'Cleared',
  DELETED: 'Deleted',
};

function openRecall(path: string | null) {
  if (path) void router.open(path);
}

function RecallLink({ path, children }: { path: string | null; children: string }) {
  if (!path) return <p className="small">Open the Red Tag tab in this project to see the whole recall.</p>;
  return (
    <Button look="link" onClick={() => openRecall(path)}>
      {children}
    </Button>
  );
}

function HangTag({ tag, ticketKey, canEdit, onAnswered }: { tag: PanelTag; ticketKey: string; canEdit: boolean; onAnswered: () => void }) {
  const [torn, setTorn] = useState<ViewState>();
  const view = torn ?? tag.view;
  const answered = view === 'CLEARED' || view === 'REWORKED';
  const decision = tag.decision;

  return (
    <article className={`tag tag-${view.toLowerCase()}${torn ? ' tag-torn' : ''}`} aria-label={`Red tag on ${ticketKey}: ${STAMP[view]}`}>
      <svg className="string" viewBox="0 0 60 46" aria-hidden="true">
        <path d="M30 40C10 30 4 12 22 3M30 40C42 26 46 12 35 2" />
      </svg>
      <div className="tag-body">
        <div className="tag-head">
          <span className="hole" aria-hidden="true" />
          <p className="stamp">{STAMP[view]}</p>
          <p className="tag-lead">
            {view === 'SUSPECT' ? 'Mentions ' : 'Built on '}
            {decision ? (
              <>
                <TicketLink ticketKey={decision.key} />, recalled by {tag.startedBy}
              </>
            ) : (
              <>a recalled decision you cannot see. {tag.startedBy} started the recall and can tell you more</>
            )}
            .
          </p>
          {view === 'ESCAPED' && <p className="tag-lead">This ticket was finished before anyone answered for it.</p>}
        </div>
        <div className="tag-card">
          {decision && (
            <dl>
              <dt>What was wrong</dt>
              <dd>{decision.wrong}</dd>
              <dt>Do this instead</dt>
              <dd>{decision.instead}</dd>
            </dl>
          )}
          <h3>Why this ticket is here</h3>
          <Evidence sourceKey={tag.sourceKey} path={tag.path} />
          {tag.late && <p className="small">Caught later, by a rescan after the recall began.</p>}
          {answered && tag.answer && !torn && (
            <>
              <h3>{view === 'CLEARED' ? 'Why it is not affected' : 'What changed'}</h3>
              <p className="wrap">{tag.answer.note}</p>
              <p className="small">
                {tag.answer.by}, <When at={tag.answer.at} />
              </p>
            </>
          )}
        </div>
      </div>
      {(!answered || torn) && (
        <div className="stub">
          {!canEdit ? (
            <p>You need permission to edit this ticket to answer for it.</p>
          ) : (
            <AnswerForm
              recallId={tag.recallId}
              view={tag.view}
              label={ticketKey}
              stamp
              onDone={(next) => {
                if (next === 'CLEARED' || next === 'REWORKED') {
                  setTorn(next);
                  setTimeout(onAnswered, TEAR_MS);
                } else onAnswered();
              }}
            />
          )}
        </div>
      )}
      {tag.recallPath && (
        <div className="tag-foot">
          <RecallLink path={tag.recallPath}>See the whole recall</RecallLink>
        </div>
      )}
    </article>
  );
}

export function IssuePanel() {
  const panel = useLoad('panel', () => call('getPanel', {}));
  const [starting, setStarting] = useState(false);
  const [message, setMessage] = useState('');

  if (!panel.data) {
    if (panel.error) return <Problem message={panel.error} onRetry={() => void panel.reload()} />;
    return <Skeleton lines={4} label="Checking this ticket for open recalls" />;
  }
  const { issue, tags, ownRecall, canEdit } = panel.data;

  if (starting) {
    return (
      <main className="panel">
        <StartFlow
          compact
          source={issue}
          onCancel={() => setStarting(false)}
          onStarted={(_, path) => {
            setStarting(false);
            setMessage(path ? 'Recall started.' : 'Recall started. Open the Red Tag tab in this project to work through it.');
            void panel.reload();
          }}
        />
      </main>
    );
  }

  return (
    <main className="panel">
      <p className="sr" role="status">
        {message}
      </p>
      {panel.error && <Problem message={panel.error} onRetry={() => void panel.reload()} />}
      {ownRecall && (
        <section className="own">
          <h2>This decision has been recalled</h2>
          <p>
            {ownRecall.answered} of {plural(ownRecall.total, 'ticket')} answered. Do not build anything new on {issue.key}.
          </p>
          <RecallLink path={ownRecall.recallPath}>Open the recall</RecallLink>
        </section>
      )}
      {tags.map((tag) => (
        <HangTag
          key={`${tag.recallId}-${tag.view}`}
          tag={tag}
          ticketKey={issue.key}
          canEdit={canEdit}
          onAnswered={() => {
            setMessage(`Saved. ${issue.key} now has an answer.`);
            void panel.reload();
          }}
        />
      ))}
      {!ownRecall && (
        <section className={tags.length ? 'start-more' : 'clean'}>
          {tags.length === 0 && <p>No open recall touches this ticket.</p>}
          {canEdit && (
            <Button look={tags.length ? 'link' : 'plain'} onClick={() => setStarting(true)}>
              Start a recall from this ticket
            </Button>
          )}
        </section>
      )}
    </main>
  );
}
