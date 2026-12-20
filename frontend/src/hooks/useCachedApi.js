import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isUnreachable } from '../services/apiClient.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useOffline } from '../offline/OfflineContext.jsx';
import { readSnapshot, saveSnapshot } from '../offline/schoolDb.js';

/**
 * Like useApi, but keeps the last successful answer in the local database (snapshots store) and
 * shows it when the server cannot be reached. `asOf` is set (a timestamp) whenever the data
 * shown is that saved copy, so screens can label it. Only for authorised views of the active
 * school; the service worker never caches API responses.
 */
export function useCachedApi(path, key) {
  const { me } = useAuth();
  const { db } = useOffline();
  const offline = Boolean(me?.offlineSession);
  const [state, setState] = useState({
    data: null,
    error: null,
    loading: Boolean(path),
    asOf: null,
  });
  const seq = useRef(0);
  // A response arriving after unmount is stale too.
  useEffect(() => () => void (seq.current += 1), []);

  const fromSnapshot = useCallback(
    async (error) => {
      // The database may have been erased meanwhile (sign-out); that is "no saved copy".
      const snap = db ? await readSnapshot(db, key).catch(() => null) : null;
      return snap
        ? { data: snap.data, error: null, loading: false, asOf: snap.savedAt }
        : {
            data: null,
            error: error ?? new Error('No saved copy on this device yet'),
            loading: false,
            asOf: null,
          };
    },
    [db, key],
  );

  const load = useCallback(async () => {
    if (!path) return;
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    if (offline) {
      const next = await fromSnapshot(
        Object.assign(new Error('Offline: this view has not been downloaded on this device yet'), {
          status: 0,
        }),
      );
      if (mine === seq.current) setState(next);
      return;
    }
    try {
      const res = await api(path);
      if (db) await saveSnapshot(db, key, res.data).catch(() => {});
      if (mine === seq.current)
        setState({ data: res.data, error: null, loading: false, asOf: null });
    } catch (error) {
      const next = isUnreachable(error)
        ? await fromSnapshot(error)
        : { data: null, error, loading: false, asOf: null };
      if (mine === seq.current) setState(next);
    }
  }, [path, offline, db, key, fromSnapshot]);

  useEffect(() => {
    load();
  }, [load]);

  return { ...state, reload: load };
}
