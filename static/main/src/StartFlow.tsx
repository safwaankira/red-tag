import { useEffect, useId, useState } from 'react';
import type { Preview, PreviewItem, TicketView } from '../../../src/shared';
import { call, messageOf, useLoad } from './api';
import { Button, CutNotice, Evidence, Field, Headline, Notice, Problem, Skeleton, Status, TicketLink, Title, UnknownNotice, plural } from './parts';

/** Offered only when the decision is the sample one that this site just created. */
const SAMPLE_WORDS = {
  wrong: 'The security review found that any script on the page can read a session kept in localStorage.',
  instead: 'Keep the session in an httpOnly cookie set by the server.',
};

interface Props {
  source?: TicketView | undefined;
  isSample?: boolean;
  compact?: boolean;
  onCancel: () => void;
  onStarted: (recallId: string, recallPath: string | null) => void;
}

function Picker({ onPick, onCancel }: { onPick: (t: TicketView) => void; onCancel: () => void }) {
  const id = useId();
  const [text, setText] = useState('');
  const [query, setQuery] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setQuery(text.trim()), 300);
    return () => clearTimeout(timer);
  }, [text]);
  const found = useLoad(`search:${query}`, () => call('searchTickets', { query }));

  return (
    <div className="field">
      <label htmlFor={id}>Which decision was wrong?</label>
      <p className="hint" id={`${id}-hint`}>
        Search this project by key or by words in the title.
      </p>
      <div className="search">
        <input id={id} type="search" autoComplete="off" autoFocus value={text} aria-describedby={`${id}-hint`} onChange={(e) => setText(e.target.value)} />
        <Button look="quiet" onClick={onCancel}>
          Cancel
        </Button>
      </div>
      <div aria-live="polite" className="results">
        {found.error && <Problem message={found.error} onRetry={() => void found.reload()} />}
        {!found.data && !found.error && <Skeleton lines={3} label="Searching" />}
        {found.data?.length === 0 && <p className="small">{query ? `No ticket in this project matches "${query}".` : 'This project has no tickets yet.'}</p>}
        {found.data && found.data.length > 0 && (
          <>
            <p className="small">{query ? plural(found.data.length, 'match', 'matches') : 'Recently updated'}</p>
            <ul className="pick">
              {found.data.map((t) => (
                <li key={t.id}>
                  <button type="button" onClick={() => onPick(t)}>
                    <span className="key">{t.key}</span>
                    <span className="pick-title">{t.title}</span>
                    <Status ticket={t} />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}

function PreviewList({ items, sourceKey }: { items: PreviewItem[]; sourceKey: string }) {
  return (
    <ul className="rows">
      {items.map((item) => (
        <li key={item.id} className="row">
          <div className="row-main">
            <p className="row-title">
              <TicketLink ticketKey={item.key} /> <span>{item.title}</span> <Status ticket={item} />
            </p>
            <Evidence sourceKey={sourceKey} path={item.path} />
          </div>
        </li>
      ))}
    </ul>
  );
}

export function StartFlow({ source: given, isSample, compact, onCancel, onStarted }: Props) {
  const [source, setSource] = useState(given);
  const [wrong, setWrong] = useState(isSample ? SAMPLE_WORDS.wrong : '');
  const [instead, setInstead] = useState(isSample ? SAMPLE_WORDS.instead : '');
  const [missing, setMissing] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState<'trace' | 'start'>();
  const [error, setError] = useState<string>();

  const trace = async () => {
    if (!source) return;
    if (!wrong.trim() || !instead.trim()) return setMissing(true);
    setBusy('trace');
    setError(undefined);
    try {
      setPreview(await call('preview', compact ? {} : { sourceKey: source.key }));
    } catch (e) {
      setError(messageOf(e));
    }
    setBusy(undefined);
  };

  const start = async () => {
    if (!source) return;
    setBusy('start');
    setError(undefined);
    try {
      const { recallId, recallPath } = await call('startRecall', { wrong: wrong.trim(), instead: instead.trim(), ...(compact ? {} : { sourceKey: source.key }) });
      onStarted(recallId, recallPath);
    } catch (e) {
      setError(messageOf(e));
      setBusy(undefined);
    }
  };

  if (preview) {
    const total = preview.tagged.length;
    const finished = preview.tagged.filter((t) => t.done).length;
    const steps = [...new Set(preview.tagged.map((t) => t.depth))];
    return (
      <section className={compact ? 'flow compact' : 'flow'}>
        <Title>Check the trace</Title>
        <p className="lead">
          From <TicketLink ticketKey={preview.source.key} /> {preview.source.title}
        </p>
        <Headline linked={preview.directCount} found={total} atLeast={preview.truncated.issues || preview.truncated.depth} />
        {finished > 0 && <p>{plural(finished, 'ticket is', 'tickets are')} already finished and will show as escaped until someone answers.</p>}
        <CutNotice truncated={preview.truncated} />
        <UnknownNotice count={preview.unknownCount} />
        {total === 0 && (
          <Notice>
            <strong>Nothing is linked to this ticket.</strong>
            <p>You can still start the recall. Rescan after links are added and they will be caught.</p>
          </Notice>
        )}
        <div className="bar">
          {error && <Problem message={error} />}
          {preview.existingRecallId ? (
            <Notice>
              <strong>This decision already has an open recall.</strong>
              <div className="actions">
                <Button look="primary" onClick={() => onStarted(preview.existingRecallId as string, null)}>
                  Open it
                </Button>
              </div>
            </Notice>
          ) : preview.canStart ? (
            <p className="small">
              Starting puts a red tag on {plural(total, 'ticket')}
              {preview.suspects.length > 0 && ` and lists ${plural(preview.suspects.length, 'mention')} to check`}. It does not edit the tickets themselves.
            </p>
          ) : (
            <Notice tone="warning">You need permission to edit {preview.source.key} to start a recall.</Notice>
          )}
          <div className="actions">
            {!preview.existingRecallId && preview.canStart && (
              <Button look="primary" busy={busy === 'start'} onClick={() => void start()}>
                {busy === 'start' ? 'Starting…' : 'Start the recall'}
              </Button>
            )}
            <Button look="quiet" disabled={busy !== undefined} onClick={() => setPreview(undefined)}>
              Back
            </Button>
          </div>
        </div>
        {steps.map((depth) => {
          const items = preview.tagged.filter((t) => t.depth === depth);
          return (
            <section key={depth} className="group">
              <h2>
                {plural(depth, 'step')} from the decision <span className="count">{items.length}</span>
              </h2>
              <PreviewList items={items} sourceKey={preview.source.key} />
            </section>
          );
        })}
        {preview.suspects.length > 0 && (
          <section className="group">
            <h2>
              Only mention it <span className="count">{preview.suspects.length}</span>
            </h2>
            <p className="small">No link, but their text names one of these tickets. Someone checks each one during the recall.</p>
            <PreviewList items={preview.suspects} sourceKey={preview.source.key} />
          </section>
        )}
      </section>
    );
  }

  return (
    <section className={compact ? 'flow compact' : 'flow'}>
      <Title focus={!compact && source !== undefined}>Start a recall</Title>
      {!source ? (
        <Picker onPick={setSource} onCancel={onCancel} />
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!busy) void trace();
          }}
        >
          <div className="chosen">
            <p>
              <TicketLink ticketKey={source.key} /> {source.title}
            </p>
            {!given && (
              <Button look="quiet" onClick={() => setSource(undefined)}>
                Change
              </Button>
            )}
          </div>
          {isSample && <p className="small">These words come with the sample story. Change them if you like.</p>}
          <Field label="What was wrong?" value={wrong} onChange={setWrong} error={missing && !wrong.trim() ? 'Say what was wrong with the decision.' : undefined} autoFocus={compact === true} />
          <Field
            label="What should people do instead?"
            hint="Everyone holding an affected ticket will see this."
            value={instead}
            onChange={setInstead}
            error={missing && !instead.trim() ? 'Say what to do instead.' : undefined}
          />
          {error && <Problem message={error} />}
          <div className="actions">
            <Button type="submit" look="primary" busy={busy === 'trace'}>
              {busy === 'trace' ? 'Tracing links…' : 'Trace what is built on it'}
            </Button>
            <Button look="quiet" onClick={onCancel} disabled={busy !== undefined}>
              Cancel
            </Button>
          </div>
          <p className="small">Nothing is changed until you confirm on the next screen.</p>
        </form>
      )}
    </section>
  );
}
