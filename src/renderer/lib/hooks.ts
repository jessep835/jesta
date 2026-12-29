import { useCallback, useEffect, useRef, useState } from 'react';
import { on } from './api';
import type { EventName } from '@shared/ipc';

/** Load data and reload it when any of the given events fire. */
export function useLive<T>(load: () => Promise<T>, events: EventName[], deps: unknown[] = []): { data: T | undefined; reload: () => void; loading: boolean } {
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(true);
  const seq = useRef(0);
  const reload = useCallback(() => {
    const id = ++seq.current;
    load()
      .then((d) => id === seq.current && setData(d))
      .catch(() => undefined)
      .finally(() => id === seq.current && setLoading(false));
    // `load` is recreated every render; callers list what it depends on in `deps`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    reload();
    let t: number | null = null;
    const debounced = () => {
      if (t) clearTimeout(t);
      t = window.setTimeout(reload, 150);
    };
    const offs = events.map((e) => on(e, debounced));
    return () => {
      offs.forEach((o) => o());
      if (t) clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);
  return { data, reload, loading };
}

export function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
