import { router } from '@forge/bridge';
import { createContext, useContext, useEffect, useId, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { evidenceText, truncationNotes } from '../../../src/core/trace';
import type { Truncation, ViewState } from '../../../src/core/types';
import type { PathStep, TicketView } from '../../../src/shared';

export const SiteContext = createContext({ siteUrl: '', locale: 'en' });

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function When({ at }: { at: number }) {
  const { locale } = useContext(SiteContext);
  const date = new Date(at);
  let text: string;
  try {
    text = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date);
  } catch {
    text = date.toLocaleString();
  }
  return <time dateTime={date.toISOString()}>{text}</time>;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & { look?: 'primary' | 'plain' | 'quiet' | 'link' | 'stamp'; busy?: boolean };

export function Button({ look = 'plain', busy, disabled, children, ...rest }: ButtonProps) {
  return (
    <button type="button" {...rest} className={`btn btn-${look}`} disabled={disabled || busy} aria-busy={busy || undefined}>
      {children}
    </button>
  );
}

export function TicketLink({ ticketKey }: { ticketKey: string }) {
  const { siteUrl } = useContext(SiteContext);
  return (
    <a
      className="key"
      href={`${siteUrl}/browse/${ticketKey}`}
      target="_blank"
      rel="noreferrer"
      onClick={(e) => {
        e.preventDefault();
        void router.open(`/browse/${ticketKey}`);
      }}
    >
      {ticketKey}
    </a>
  );
}

export function Status({ ticket }: { ticket: Pick<TicketView, 'status' | 'done'> }) {
  return <span className={`status${ticket.done ? ' status-done' : ''}`}>{ticket.status}</span>;
}

export function Evidence({ sourceKey, path }: { sourceKey: string | null; path: PathStep[] }) {
  // Keys stay in one piece: "SHOP-" at the end of a line reads as a different ticket.
  const parts = evidenceText(sourceKey, path).split(/([A-Z][A-Z0-9_]*-\d+)/);
  return <p className="evidence">{parts.map((part, i) => (i % 2 ? <span key={i} className="nowrap">{part}</span> : part))}</p>;
}

export const STATE_WORD: Record<ViewState, string> = {
  ESCAPED: 'Escaped',
  HELD: 'Held',
  SUSPECT: 'Suspect',
  REWORKED: 'Reworked',
  CLEARED: 'Cleared',
  DISMISSED: 'Not related',
  DELETED: 'Deleted',
};

/** A miniature tag: shape and word carry the state, colour only supports them. */
export function StateTag({ state }: { state: ViewState }) {
  return <span className={`mini mini-${state.toLowerCase()}`}>{STATE_WORD[state]}</span>;
}

export function Notice({ tone = 'info', children }: { tone?: 'info' | 'warning'; children: ReactNode }) {
  return <div className={`notice notice-${tone}`}>{children}</div>;
}

export function Problem({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="notice notice-error" role="alert">
      <p>{message}</p>
      {onRetry && <Button onClick={onRetry}>Try again</Button>}
    </div>
  );
}

export function CutNotice({ truncated }: { truncated: Truncation }) {
  const notes = truncationNotes(truncated);
  if (notes.length === 0) return null;
  return (
    <Notice tone="warning">
      <strong>This trace is not complete.</strong>
      {notes.map((n) => (
        <p key={n}>{n}</p>
      ))}
    </Notice>
  );
}

export function UnknownNotice({ count }: { count: number }) {
  if (count === 0) return null;
  return (
    <Notice tone="warning">
      <strong>{plural(count, 'connected ticket')} you cannot see.</strong>
      <p>Red Tag cannot say more about {count === 1 ? 'it' : 'them'}. Ask someone with access to run the trace too.</p>
    </Notice>
  );
}

export function Skeleton({ lines, label }: { lines: number; label: string }) {
  return (
    <div className="skeleton" role="status">
      <span className="sr">{label}</span>
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="bone" aria-hidden="true" />
      ))}
    </div>
  );
}

/** The two live numbers. Both come from the trace; neither is stored. */
export function Headline({ linked, found, atLeast }: { linked: number; found: number; atLeast?: boolean }) {
  return (
    <p className="headline">
      Jira shows <b className="num">{linked}</b> linked {linked === 1 ? 'ticket' : 'tickets'}. <span className="nowrap">Red Tag found</span>{' '}
      <span className="nowrap">
        {atLeast && 'at least '}
        <b className="num num-red">{found}</b>.
      </span>
    </p>
  );
}

export function Field(props: { label: string; hint?: string; value: string; onChange: (v: string) => void; error?: string | undefined; rows?: number; autoFocus?: boolean }) {
  const id = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const { autoFocus } = props;
  useEffect(() => {
    if (autoFocus) ref.current?.focus();
  }, [autoFocus]);
  const described = [props.hint && `${id}-hint`, props.error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="field">
      <label htmlFor={id}>{props.label}</label>
      {props.hint && (
        <p className="hint" id={`${id}-hint`}>
          {props.hint}
        </p>
      )}
      <textarea
        id={id}
        ref={ref}
        rows={props.rows ?? 3}
        maxLength={1000}
        value={props.value}
        aria-invalid={props.error ? true : undefined}
        aria-describedby={described || undefined}
        onChange={(e) => props.onChange(e.target.value)}
      />
      {props.error && (
        <p className="field-error" id={`${id}-error`}>
          {props.error}
        </p>
      )}
    </div>
  );
}

/**
 * Jira prints "Red Tag" as the page title above the app, so this is one level below it.
 * A screen title that takes focus when the screen changes, so keyboard and screen reader users follow along.
 */
export function Title({ children, focus = true }: { children: ReactNode; focus?: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focus) ref.current?.focus({ preventScroll: false });
  }, [focus]);
  return (
    <h2 ref={ref} className="title" tabIndex={-1}>
      {children}
    </h2>
  );
}
