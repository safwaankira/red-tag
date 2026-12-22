import { view } from '@forge/bridge';
import { useEffect, useRef, useState } from 'react';
import type { PageView, RecallSummary, SamplePlan, SampleProgress, TicketView } from '../../../src/shared';
import { call, messageOf, useLoad } from './api';
import { Button, Notice, Problem, Skeleton, Title, When, plural } from './parts';
import { RecallView } from './RecallView';
import { StartFlow } from './StartFlow';

type Screen = { name: 'list' } | { name: 'start'; source?: TicketView } | { name: 'recall'; id: string };

const toPath = (s: Screen) => (s.name === 'recall' ? `/recall/${s.id}` : s.name === 'start' ? '/start' : '/');
function fromPath(path: string): Screen {
  const recall = /^\/recall\/([A-Za-z0-9-]{8,64})\/?$/.exec(path);
  if (recall) return { name: 'recall', id: recall[1] as string };
  return path.startsWith('/start') ? { name: 'start' } : { name: 'list' };
}

type History = Awaited<ReturnType<typeof view.createHistory>>;

/** Keeps the browser address in step, so a recall can be linked to and Back works. */
function useScreen(): [Screen | undefined, (s: Screen) => void] {
  const [screen, setScreen] = useState<Screen>();
  const history = useRef<History>(undefined);
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    view
      .createHistory()
      .then((h) => {
        if (gone) return;
        history.current = h;
        setScreen(fromPath(h.location.pathname));
        stop = h.listen((location, action) => {
          if (action === 'POP') setScreen(fromPath(location.pathname));
        });
      })
      // Without history the page still works; only the address does not change.
      .catch(() => !gone && setScreen({ name: 'list' }));
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
  return [
    screen,
    (next) => {
      setScreen(next);
      history.current?.push(toPath(next));
    },
  ];
}

function RecallRow({ recall, onOpen }: { recall: RecallSummary; onOpen: () => void }) {
  const left = recall.total - recall.answered;
  return (
    <li>
      <button type="button" className={`recall-row${recall.status === 'closed' ? ' is-closed' : ''}`} onClick={onOpen}>
        <span className="recall-hole" aria-hidden="true" />
        <span className="recall-text">
          <span className="recall-title">
            <span className="key">{recall.source.key}</span> {recall.source.title}
          </span>
          <span className="recall-wrong">{recall.wrong}</span>
          <span className="small">
            Started by {recall.startedBy}, <When at={recall.startedAt} />
          </span>
        </span>
        <span className="recall-numbers">
          {recall.status === 'closed' ? (
            <strong>Closed</strong>
          ) : (
            <strong>{left === 0 ? 'Ready to close' : `${left} left to answer`}</strong>
          )}
          <span className="small">
            {recall.answered} of {recall.total} answered
          </span>
          {recall.escaped > 0 && <span className="escaped-count">{recall.escaped} escaped</span>}
        </span>
      </button>
    </li>
  );
}

function SampleLoader({ onLoaded, onCancel }: { onLoaded: (p: SampleProgress) => void; onCancel: () => void }) {
  const plan = useLoad<SamplePlan>('plan', () => call('samplePlan', {}));
  const [progress, setProgress] = useState<SampleProgress>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  const load = async () => {
    setBusy(true);
    setError(undefined);
    try {
      // Each call creates what it has time for, so keep going until it reports done.
      for (let i = 0; i < 12; i += 1) {
        const next = await call('loadSample', {});
        setProgress(next);
        if (next.done) return onLoaded(next);
      }
      setError('Jira is slow right now. Press the button again to continue where it stopped.');
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(false);
  };

  if (!plan.data) return plan.error ? <Problem message={plan.error} onRetry={() => void plan.reload()} /> : <Skeleton lines={5} label="Loading the sample story" />;
  const { issues, projectKey, label } = plan.data;
  return (
    <section className="flow">
      <Title>Load a sample project story</Title>
      <p>
        This creates {issues.length} tickets in {projectKey}, in your name, labelled <code>{label}</code>. It links them and moves one to Done. Red Tag never deletes tickets, so remove them yourself when you are finished: search for the label.
      </p>
      {error && <Problem message={error} />}
      <div className="actions">
        <Button look="primary" busy={busy} onClick={() => void load()}>
          {busy ? (progress ? `Created ${progress.created} of ${progress.total}…` : 'Creating tickets…') : `Create ${issues.length} tickets in ${projectKey}`}
        </Button>
        <Button look="quiet" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <details>
        <summary>Show the {issues.length} tickets</summary>
        <ol className="plan">
          {issues.map((i) => (
            <li key={i.title}>
              {i.title} <span className="small">({i.note})</span>
            </li>
          ))}
        </ol>
      </details>
      <p className="sr" role="status">
        {progress ? `Created ${progress.created} of ${progress.total}` : ''}
      </p>
    </section>
  );
}

function List({ page, notes, onStart, onSample, onOpen }: { page: PageView; notes: string[]; onStart: (key?: string) => void; onSample: () => void; onOpen: (id: string) => void }) {
  const open = page.recalls.filter((r) => r.status === 'open');
  const closed = page.recalls.filter((r) => r.status === 'closed');
  const { sourceKey } = page.sample;
  return (
    <>
      <h2 className="sr">Recalls in {page.projectKey}</h2>
      {page.canEdit && page.recalls.length > 0 && (
        <div className="actions">
          <Button look="primary" onClick={() => onStart()}>
            Start a recall
          </Button>
        </div>
      )}
      {notes.map((n) => (
        <Notice key={n}>{n}</Notice>
      ))}
      {page.recalls.length === 0 && (
        <section className="empty">
          <svg className="blank-tag" viewBox="0 0 96 132" aria-hidden="true">
            <path className="blank-string" d="M48 34C26 26 20 10 40 2M48 34C62 22 64 10 54 1" />
            <path className="blank-shape" d="M22 20h52l16 16v92H6V36z" />
            <path className="blank-lines" d="M20 70h56M20 84h56M20 98h34" />
            <path className="blank-perf" d="M6 112h84" />
            <circle className="blank-ring" cx="48" cy="36" r="8" />
            <circle className="blank-hole" cx="48" cy="36" r="3.5" />
          </svg>
          <div>
            <h2>No recalls yet</h2>
            <p>When a decision turns out wrong, recall it. Red Tag finds every ticket built on it and keeps the recall open until each one is cleared or reworked.</p>
            {page.canEdit ? (
              <div className="actions">
                {sourceKey ? (
                  <Button look="primary" onClick={() => onStart(sourceKey)}>
                    Recall the sample decision, {sourceKey}
                  </Button>
                ) : (
                  <Button look="primary" onClick={() => onStart()}>
                    Start a recall
                  </Button>
                )}
                {sourceKey ? <Button onClick={() => onStart()}>Choose another decision</Button> : <Button onClick={onSample}>Load a sample project story</Button>}
              </div>
            ) : (
              <p className="small">You need permission to edit tickets in this project to start one.</p>
            )}
          </div>
        </section>
      )}
      {open.length > 0 && (
        <section className="group">
          <h2>
            Open <span className="count">{open.length}</span>
          </h2>
          <ul className="recalls">
            {open.map((r) => (
              <RecallRow key={r.id} recall={r} onOpen={() => onOpen(r.id)} />
            ))}
          </ul>
        </section>
      )}
      {closed.length > 0 && (
        <section className="group">
          <h2>
            Closed <span className="count">{closed.length}</span>
          </h2>
          <ul className="recalls">
            {closed.map((r) => (
              <RecallRow key={r.id} recall={r} onOpen={() => onOpen(r.id)} />
            ))}
          </ul>
        </section>
      )}
      {page.hiddenCount > 0 && <p className="small">{plural(page.hiddenCount, 'more recall')} for decisions you cannot see.</p>}
      {page.more && <p className="small">Only the first 500 recalls are listed.</p>}
    </>
  );
}

export function ProjectPage() {
  const [screen, go] = useScreen();
  const [sampling, setSampling] = useState(false);
  const [notes, setNotes] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const page = useLoad('page', () => call('getPage', {}));
  const { reload } = page;
  const name = screen?.name;
  const before = useRef(name);
  useEffect(() => {
    // Coming back to the list: numbers may have changed while a recall was open.
    if (name === 'list' && before.current && before.current !== 'list') void reload();
    before.current = name;
  }, [name, reload]);

  const start = async (key?: string) => {
    setError(undefined);
    if (!key) return go({ name: 'start' });
    try {
      const [source] = await call('searchTickets', { query: key });
      go({ name: 'start', ...(source ? { source } : {}) });
    } catch (e) {
      setError(messageOf(e));
    }
  };

  const body = () => {
    if (!screen) return <Skeleton lines={5} label="Loading recalls" />;
    if (screen.name === 'recall') return <RecallView recallId={screen.id} onBack={() => go({ name: 'list' })} />;
    if (!page.data) return page.error ? <Problem message={page.error} onRetry={() => void page.reload()} /> : <Skeleton lines={5} label="Loading recalls" />;
    if (screen.name === 'start') {
      return (
        <StartFlow
          key={screen.source?.key ?? 'search'}
          source={screen.source}
          isSample={screen.source !== undefined && screen.source.key === page.data.sample.sourceKey}
          onCancel={() => go({ name: 'list' })}
          onStarted={(id) => go({ name: 'recall', id })}
        />
      );
    }
    if (sampling) {
      return (
        <SampleLoader
          onCancel={() => setSampling(false)}
          onLoaded={(p) => {
            setNotes([`The sample story is in place: ${p.created} tickets.`, ...p.notes]);
            void page.reload().then(() => setSampling(false));
          }}
        />
      );
    }
    return <List page={page.data} notes={notes} onStart={(k) => void start(k)} onSample={() => setSampling(true)} onOpen={(id) => go({ name: 'recall', id })} />;
  };

  return (
    <main className="page">
      {error && <Problem message={error} />}
      {body()}
    </main>
  );
}
