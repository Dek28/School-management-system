import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../services/apiClient.js';

/**
 * GET `path` (or skip when path is null). Returns { data, meta, error, loading, reload }.
 * Stale responses from an earlier path are ignored, so fast filter changes never show old rows.
 */
export function useApi(path) {
  const [state, setState] = useState({
    data: null,
    meta: null,
    error: null,
    loading: Boolean(path),
  });
  const seq = useRef(0);
  // A response arriving after unmount is stale too.
  useEffect(() => () => void (seq.current += 1), []);

  const load = useCallback(async () => {
    if (!path) return;
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    try {
      const res = await api(path);
      if (mine === seq.current)
        setState({ data: res.data, meta: res.meta ?? null, error: null, loading: false });
    } catch (error) {
      if (mine === seq.current) setState((s) => ({ ...s, error, loading: false }));
    }
  }, [path]);

  useEffect(() => {
    load();
  }, [load]);

  return { ...state, reload: load };
}

/** Value that only updates after `ms` without changes (search boxes). */
export function useDebounced(value, ms = 300) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
