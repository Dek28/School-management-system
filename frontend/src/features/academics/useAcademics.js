import { useCallback, useEffect, useRef, useState } from 'react';
import { api, isUnreachable } from '../../services/apiClient.js';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { readSnapshot, saveSnapshot } from '../../offline/schoolDb.js';
import { readLocalStructure } from './localStructure.js';

const MEMBERS_KEY = 'academics.members';

/**
 * The academic structure for one year. Online it comes from the API; when the server cannot be
 * reached (or in an offline session) it is rebuilt from the records the sync engine keeps on this
 * device, and `asOf` says when that copy was last brought up to date.
 */
export function useAcademics(yearId) {
  const { me } = useAuth();
  const { db, sync } = useOffline();
  const offlineSession = Boolean(me?.offlineSession);
  const [state, setState] = useState({ data: null, error: null, loading: true, asOf: null });
  const seq = useRef(0);
  // A response arriving after unmount is stale too.
  useEffect(() => () => void (seq.current += 1), []);

  const fromDevice = useCallback(
    async (error) => {
      const members = db
        ? ((await readSnapshot(db, MEMBERS_KEY).catch(() => null))?.data ?? [])
        : [];
      const data = db ? await readLocalStructure(db, yearId, members).catch(() => null) : null;
      if (!data) {
        return {
          data: null,
          loading: false,
          asOf: null,
          error:
            error ??
            new Error(
              'The academic structure has not been downloaded to this device yet. Connect and press "Synchronise now".',
            ),
        };
      }
      return { data, error: null, loading: false, asOf: sync.lastSyncAt ?? Date.now() };
    },
    [db, yearId, sync.lastSyncAt],
  );

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    let next;
    if (offlineSession) {
      next = await fromDevice();
    } else {
      try {
        const res = await api(`/academics/structure${yearId ? `?academicYearId=${yearId}` : ''}`);
        if (db) await saveSnapshot(db, MEMBERS_KEY, res.data.members).catch(() => {});
        next = { data: res.data, error: null, loading: false, asOf: null };
      } catch (error) {
        next = isUnreachable(error)
          ? await fromDevice(error)
          : { data: null, error, loading: false, asOf: null };
      }
    }
    if (mine === seq.current) setState(next);
  }, [offlineSession, fromDevice, db, yearId]);

  useEffect(() => {
    load();
  }, [load]);

  // A request that finishes after the page is gone must not update it.
  useEffect(
    () => () => {
      seq.current += 1;
    },
    [],
  );

  return { ...state, reload: load };
}
