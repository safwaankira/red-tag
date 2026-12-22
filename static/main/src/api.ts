import { invoke } from '@forge/bridge';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Api, Result } from '../../../src/shared';

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** Once the site's daily limit is reached, stop calling until the next UTC day: each call costs. */
let limited: { until: number; message: string } | undefined;
const DAY_MS = 86_400_000;

export async function call<K extends keyof Api>(name: K, payload: Api[K]['in']): Promise<Api[K]['out']> {
  if (limited && Date.now() < limited.until) throw new ApiError('daily_limit', limited.message);
  let result: Result<Api[K]['out']>;
  try {
    result = (await invoke(name, payload as Record<string, unknown>)) as unknown as Result<Api[K]['out']>;
  } catch {
    throw new ApiError('offline', 'Red Tag could not reach Jira. Check your connection and try again.');
  }
  if (!result.ok && result.error.code === 'daily_limit') limited = { until: (Math.floor(Date.now() / DAY_MS) + 1) * DAY_MS, message: result.error.message };
  if (!result.ok) throw new ApiError(result.error.code, result.error.message);
  return result.data;
}

export const messageOf = (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong. Try again.');

export interface Loaded<T> {
  data: T | undefined;
  error: string | undefined;
  loading: boolean;
  reload: () => Promise<void>;
}

/** Loads on mount and whenever `key` changes. Late answers to an old key are dropped. */
export function useLoad<T>(key: string, load: () => Promise<T>): Loaded<T> {
  const [state, setState] = useState<{ key: string; data?: T; error?: string; loading: boolean }>({ key, loading: true });
  const run = useRef(0);
  const latest = useRef(load);
  latest.current = load;

  const reload = useCallback(async () => {
    const mine = (run.current += 1);
    setState((s) => ({ key, loading: true, ...(s.key === key && s.data !== undefined ? { data: s.data } : {}) }));
    try {
      const data = await latest.current();
      if (mine === run.current) setState({ key, data, loading: false });
    } catch (error) {
      if (mine === run.current) setState((s) => ({ key, loading: false, error: messageOf(error), ...(s.data !== undefined ? { data: s.data } : {}) }));
    }
  }, [key]);

  useEffect(() => {
    void reload();
    return () => {
      run.current += 1;
    };
  }, [reload]);

  const current = state.key === key;
  return { data: current ? state.data : undefined, error: current ? state.error : undefined, loading: current ? state.loading : true, reload };
}

export const newRequestId = () => crypto.randomUUID();
