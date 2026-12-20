import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../context/AuthContext.jsx';
import { isReachable, onRecovery } from './connectivity.js';
import { ensureProfile, getProfile } from './deviceDb.js';
import { openSchoolDb } from './schoolDb.js';
import { unsyncedCount } from './repository.js';
import { storageEstimate } from './storage.js';
import { SYNC_STATES } from '@sms/shared';
import { hasDueOperations, runSync, SYNC_STATUS } from './syncManager.js';

const OfflineContext = createContext(null);

/**
 * Local data for the active school and user: the Dexie database, this device's profile/grant,
 * sync status and progress, unsynchronised / failed / conflicted counts and storage state.
 * Sync triggers (brief §6.5): start, connection recovery, the tab becoming visible again, the
 * end of an offline session, a local save (shortly after), a due retry, and "Sync now". Mounted by the shell with
 * key={schoolId+userId}, so switching school or user swaps to a different database.
 * Platform users without a school get `enabled: false`.
 */
export function OfflineProvider({ children }) {
  const { me } = useAuth();
  const schoolId = me?.activeSchool?.id ?? null;
  const userId = me?.user?.id ?? null;
  const enabled = Boolean(schoolId && userId);
  const db = useMemo(
    () => (enabled ? openSchoolDb(schoolId, userId) : null),
    [enabled, schoolId, userId],
  );

  const [profile, setProfile] = useState(null);
  const [sync, setSync] = useState({
    status: SYNC_STATUS.IDLE,
    lastSyncAt: null,
    error: null,
    progress: null,
  });
  const [pendingCount, setPendingCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [failedCount, setFailedCount] = useState(0);
  const [storage, setStorage] = useState(null);
  const running = useRef(false);
  const again = useRef(false);
  const meRef = useRef(me);
  meRef.current = me;
  // A sync run can outlive the shell (sign-out, school switch): its results are then ignored.
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const reloadProfile = useCallback(async () => {
    if (!enabled) return null;
    const p = await ensureProfile(schoolId, userId);
    if (!alive.current) return p;
    setProfile(p);
    setSync((s) => ({ ...s, lastSyncAt: s.lastSyncAt ?? p.lastSyncAt }));
    return p;
  }, [enabled, schoolId, userId]);

  const refreshStorage = useCallback(async () => {
    const estimate = await storageEstimate();
    if (alive.current) setStorage(estimate);
  }, []);

  const syncNow = useCallback(async () => {
    if (!enabled) return;
    if (running.current) {
      // A change saved during a run is sent by one more run right after it.
      again.current = true;
      return;
    }
    running.current = true;
    try {
      do {
        again.current = false;
        setSync((s) => ({ ...s, status: SYNC_STATUS.SYNCING, error: null, progress: null }));
        const p = (await getProfile(schoolId, userId)) ?? (await reloadProfile());
        const result = await runSync({
          db,
          profile: p,
          me: meRef.current,
          onProgress: (progress) => alive.current && setSync((s) => ({ ...s, progress })),
        });
        if (!alive.current) return;
        setSync((s) => ({
          status: result.status,
          lastSyncAt: result.lastSyncAt ?? s.lastSyncAt,
          error: result.error ?? null,
          progress: null,
          pushed: result.pushed ?? 0,
          received: result.received ?? 0,
        }));
        await reloadProfile();
        await refreshStorage();
      } while (again.current && isReachable() && !meRef.current?.offlineSession);
    } finally {
      running.current = false;
    }
  }, [enabled, db, schoolId, userId, reloadProfile, refreshStorage]);

  // Start: load the profile; when online, sync right away.
  useEffect(() => {
    if (!enabled) return;
    reloadProfile().then(() => {
      if (!me.offlineSession && isReachable()) syncNow();
    });
    refreshStorage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);

  // Triggers: connection recovery and the tab becoming visible again.
  useEffect(() => {
    if (!enabled) return undefined;
    const off = onRecovery(() => {
      if (!meRef.current?.offlineSession) syncNow();
    });
    const onVisible = () => {
      if (
        document.visibilityState === 'visible' &&
        isReachable() &&
        !meRef.current?.offlineSession
      ) {
        syncNow();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    const t = setInterval(refreshStorage, 60_000);
    // Failed operations come back after their back-off delay.
    const retry = setInterval(async () => {
      if (db && isReachable() && !meRef.current?.offlineSession && (await hasDueOperations(db))) {
        syncNow();
      }
    }, 30_000);
    return () => {
      off();
      document.removeEventListener('visibilitychange', onVisible);
      clearInterval(t);
      clearInterval(retry);
    };
  }, [enabled, db, syncNow, refreshStorage]);

  // An offline session became an online one (server reachable again, session renewed).
  const wasOffline = useRef(Boolean(me?.offlineSession));
  useEffect(() => {
    const offline = Boolean(me?.offlineSession);
    if (wasOffline.current && !offline && enabled) syncNow();
    wasOffline.current = offline;
  }, [me?.offlineSession, enabled, syncNow]);

  // A local save is sent shortly after, when the server is reachable (no need to press a button).
  const lastPending = useRef(0);
  useEffect(() => {
    const grew = pendingCount > lastPending.current;
    lastPending.current = pendingCount;
    if (!grew || !enabled || me?.offlineSession || !isReachable()) return undefined;
    const t = setTimeout(syncNow, 1500);
    return () => clearTimeout(t);
  }, [pendingCount, enabled, me?.offlineSession, syncNow]);

  // Live count of unsynchronised changes (updates the moment anything is saved locally).
  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(async () => ({
      pending: await unsyncedCount(db),
      conflicts: await db.outbox.where('status').equals(SYNC_STATES.CONFLICTED).count(),
      failed: await db.outbox
        .where('status')
        .anyOf([SYNC_STATES.FAILED, SYNC_STATES.REJECTED])
        .count(),
    })).subscribe({
      next: ({ pending, conflicts, failed }) => {
        setPendingCount(pending);
        setConflictCount(conflicts);
        setFailedCount(failed);
      },
      error: () => {},
    });
    return () => sub.unsubscribe();
  }, [db]);

  const value = useMemo(
    () => ({
      enabled,
      db,
      profile,
      sync,
      syncNow,
      pendingCount,
      conflictCount,
      failedCount,
      storage,
      refreshStorage,
      reloadProfile,
    }),
    [
      failedCount,
      enabled,
      db,
      profile,
      sync,
      syncNow,
      pendingCount,
      conflictCount,
      storage,
      refreshStorage,
      reloadProfile,
    ],
  );
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

const DISABLED = {
  enabled: false,
  db: null,
  profile: null,
  sync: { status: SYNC_STATUS.IDLE, lastSyncAt: null, error: null, progress: null },
  syncNow: () => {},
  pendingCount: 0,
  conflictCount: 0,
  failedCount: 0,
  storage: null,
  refreshStorage: () => {},
  reloadProfile: () => {},
};

export const useOffline = () => useContext(OfflineContext) ?? DISABLED;
