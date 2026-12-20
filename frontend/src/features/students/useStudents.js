import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isUnreachable } from '../../services/apiClient.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { qs } from './common.js';
import { readLocalStudents } from './localStudents.js';

/**
 * One page of students. Online it comes from the API; when the server cannot be reached (or in an
 * offline session) it is read from this device, and `asOf` says how old that copy is.
 */
export function useStudentList(filters) {
  const { me } = useAuth();
  const { db, sync, pendingCount } = useOffline();
  const offlineSession = Boolean(me?.offlineSession);
  const [state, setState] = useState({ data: null, error: null, loading: true, asOf: null });
  const seq = useRef(0);
  // A response arriving after unmount is stale too.
  useEffect(() => () => void (seq.current += 1), []);
  const key = JSON.stringify(filters);

  const fromDevice = useCallback(
    async (error) => {
      const local = db ? await readLocalStudents(db, JSON.parse(key)).catch(() => null) : null;
      if (!local?.hasData) {
        return {
          data: null,
          loading: false,
          asOf: null,
          error:
            error ??
            new Error(
              'No students have been downloaded to this device yet. Connect and press "Synchronise now".',
            ),
        };
      }
      return { data: local, error: null, loading: false, asOf: sync.lastSyncAt ?? Date.now() };
    },
    // `pendingCount` makes a fresh registration appear in the list as soon as it is saved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [db, key, sync.lastSyncAt, pendingCount],
  );

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    let next;
    if (offlineSession) {
      next = await fromDevice();
    } else {
      try {
        const res = await api(`/students${qs(JSON.parse(key))}`);
        next = {
          data: { items: res.data, meta: res.meta },
          error: null,
          loading: false,
          asOf: null,
        };
      } catch (error) {
        next = isUnreachable(error)
          ? await fromDevice(error)
          : { data: null, error, loading: false, asOf: null };
      }
    }
    if (mine === seq.current) setState(next);
  }, [offlineSession, fromDevice, key]);

  useEffect(() => {
    load();
  }, [load]);

  return { ...state, reload: load };
}
