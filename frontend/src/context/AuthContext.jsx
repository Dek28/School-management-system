import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  api,
  isUnreachable,
  setAccessToken,
  setSessionLostHandler,
  tryRefresh,
} from '../services/apiClient.js';
import { onRecovery, setAuthExpired, startConnectivity } from '../offline/connectivity.js';
import {
  findOfflineProfile,
  grantIsValid,
  hasPendingLogout,
  setPendingLogout,
  updateProfile,
} from '../offline/deviceDb.js';
import { deleteSchoolDb } from '../offline/schoolDb.js';

const AuthContext = createContext(null);

/** `me` rebuilt from the offline grant: the minimum context the server allowed this device. */
function offlineMe(profile) {
  const { user, school, roles, permissions } = profile.context;
  const active = { ...school, status: 'ACTIVE' };
  return {
    user,
    isPlatformAdmin: false,
    platformPermissions: [],
    activeSchool: active,
    roles,
    permissions,
    schools: [active],
    offlineSession: true,
    offlineGrantExpiresAt: profile.grant.expiresAt,
  };
}

/**
 * Holds the signed-in user. On start it tries the refresh cookie, so a reload keeps the user
 * signed in without storing any token in the page. Permissions here only decide what to SHOW;
 * the API checks every request itself.
 *
 * Offline (docs/OFFLINE_ARCHITECTURE.md §7): when the server cannot be reached, the app reopens
 * the most recent profile on this device that holds an unexpired, unrevoked OFFLINE GRANT issued
 * by the server at an earlier online sign-in. No password is stored and there is no offline
 * password check. Statuses:
 *   loading | authenticated (me.offlineSession true/false) | anonymous | offline-blocked
 * `notice` explains why the user is at the sign-in page (e.g. AUTH_EXPIRED).
 */
export function AuthProvider({ children }) {
  const [state, setState] = useState({ status: 'loading', me: null, notice: null, reason: null });
  const meRef = useRef(null);
  meRef.current = state.me;

  const goAnonymous = useCallback((notice = null) => {
    setAccessToken(null);
    setState({ status: 'anonymous', me: null, notice, reason: null });
  }, []);

  const enterOffline = useCallback(async () => {
    const { profile, reason } = await findOfflineProfile();
    if (!reason) {
      await updateProfile(profile.schoolId, profile.userId, { lastUsedAt: Date.now() });
      setState({ status: 'authenticated', me: offlineMe(profile), notice: null, reason: null });
    } else {
      setState({ status: 'offline-blocked', me: null, notice: null, reason, profile });
    }
  }, []);

  const loadMe = useCallback(async () => {
    const res = await api('/auth/me');
    setAuthExpired(false);
    setState({ status: 'authenticated', me: res.data, notice: null, reason: null });
    return res.data;
  }, []);

  /** Online start or recovery: renew the session, then load the user. */
  const resume = useCallback(async () => {
    const outcome = await tryRefresh();
    if (outcome.ok) {
      if (await hasPendingLogout()) {
        // A sign-out made while offline: finish it now that the server can revoke the session.
        await api('/auth/logout', { method: 'POST', auth: false }).catch(() => {});
        await setPendingLogout(false);
        goAnonymous();
        return;
      }
      try {
        await loadMe();
      } catch (err) {
        if (isUnreachable(err)) await enterOffline();
        else goAnonymous();
      }
      return;
    }
    if (outcome.reason === 'unreachable') {
      await enterOffline();
      return;
    }
    // The server answered but the session is gone (expired or revoked). Local data stays.
    const { profile } = await findOfflineProfile();
    setAuthExpired(Boolean(profile?.context));
    goAnonymous(profile?.context ? 'AUTH_EXPIRED' : null);
  }, [enterOffline, goAnonymous, loadMe]);

  useEffect(() => {
    const stop = startConnectivity();
    setSessionLostHandler(() => {
      setAuthExpired(true);
      goAnonymous('AUTH_EXPIRED');
    });
    resume();
    return stop;
  }, [goAnonymous, resume]);

  // Back online while working offline: renew the session and switch to the live data.
  useEffect(
    () =>
      onRecovery(() => {
        if (meRef.current?.offlineSession) resume();
      }),
    [resume],
  );

  // An offline session ends when its grant expires.
  useEffect(() => {
    if (!state.me?.offlineSession) return undefined;
    const t = setInterval(async () => {
      const { profile } = await findOfflineProfile();
      if (!grantIsValid(profile)) enterOffline();
    }, 60_000);
    return () => clearInterval(t);
  }, [state.me, enterOffline]);

  const login = useCallback(async (email, password) => {
    const res = await api('/auth/login', {
      method: 'POST',
      body: { email, password },
      auth: false,
    });
    const { accessToken, expiresIn: _ignored, ...me } = res.data;
    setAccessToken(accessToken);
    setAuthExpired(false);
    await setPendingLogout(false);
    setState({ status: 'authenticated', me, notice: null, reason: null });
    return me;
  }, []);

  /**
   * Controlled sign-out. Always removes this device's offline grant (no offline re-entry until
   * the next online sign-in). `eraseLocal` also deletes this school's local database; callers
   * ask first when it holds unsynchronised changes (SignOutDialog).
   */
  const logout = useCallback(
    async ({ eraseLocal = false } = {}) => {
      const me = meRef.current;
      const schoolId = me?.activeSchool?.id;
      const userId = me?.user?.id;
      if (schoolId && userId) {
        await updateProfile(schoolId, userId, { grant: null }).catch(() => {});
        if (eraseLocal) await deleteSchoolDb(schoolId, userId).catch(() => {});
      }
      try {
        if (me?.offlineSession) throw Object.assign(new Error('offline'), { status: 0 });
        await api('/auth/logout', { method: 'POST', auth: false });
      } catch (err) {
        // Cannot reach the server: finish the server-side sign-out on next contact.
        if (isUnreachable(err)) await setPendingLogout(true);
      } finally {
        goAnonymous();
      }
    },
    [goAnonymous],
  );

  const switchSchool = useCallback(async (schoolId) => {
    const res = await api('/auth/switch-school', { method: 'POST', body: { schoolId } });
    const { accessToken, expiresIn: _ignored, ...me } = res.data;
    setAccessToken(accessToken);
    setState({ status: 'authenticated', me, notice: null, reason: null });
  }, []);

  const value = useMemo(
    () => ({
      ...state,
      login,
      logout,
      switchSchool,
      reload: loadMe,
      retry: resume,
      can: (permission) => Boolean(state.me?.permissions?.includes(permission)),
    }),
    [state, login, logout, switchSchool, loadMe, resume],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}
