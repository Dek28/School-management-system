import { useSyncExternalStore } from 'react';
import { apiGet } from '../services/apiClient.js';

/**
 * Connection monitor (docs/OFFLINE_ARCHITECTURE.md §6). `navigator.onLine` alone is unreliable
 * (captive portals, dead uplinks), so the browser's events are combined with a probe of
 * GET /api/v1/health that has a timeout, a jittered interval and back-off while failing.
 *
 *   ONLINE              browser online and the API answers
 *   OFFLINE             the browser reports no network
 *   SERVER_UNAVAILABLE  network present, API unreachable or answering 5xx
 *   AUTH_EXPIRED        API reachable but the session could not be renewed (set by AuthContext)
 */
export const CONNECTIVITY = Object.freeze({
  ONLINE: 'ONLINE',
  OFFLINE: 'OFFLINE',
  SERVER_UNAVAILABLE: 'SERVER_UNAVAILABLE',
  AUTH_EXPIRED: 'AUTH_EXPIRED',
});

const PROBE_TIMEOUT_MS = 5_000;
const ONLINE_INTERVAL_MS = 60_000;
const MAX_BACKOFF_MS = 120_000;

let state = {
  network:
    typeof navigator !== 'undefined' && navigator.onLine === false
      ? CONNECTIVITY.OFFLINE
      : CONNECTIVITY.ONLINE,
  authExpired: false,
  lastCheckedAt: null,
  lastOnlineAt: null,
};
const listeners = new Set();
const recoveryListeners = new Set();

function set(patch) {
  const wasReachable = state.network === CONNECTIVITY.ONLINE;
  state = { ...state, ...patch };
  for (const l of listeners) l();
  if (!wasReachable && state.network === CONNECTIVITY.ONLINE) {
    for (const l of recoveryListeners) l();
  }
}

/** The combined state shown to users. */
export function currentStatus(s = state) {
  if (s.network !== CONNECTIVITY.ONLINE) return s.network;
  return s.authExpired ? CONNECTIVITY.AUTH_EXPIRED : CONNECTIVITY.ONLINE;
}

export const isReachable = () => state.network === CONNECTIVITY.ONLINE;
export const getConnectivity = () => state;
export function setAuthExpired(value) {
  if (state.authExpired !== value) set({ authExpired: value });
}

/** Runs `fn` whenever the API becomes reachable again after being unreachable. */
export function onRecovery(fn) {
  recoveryListeners.add(fn);
  return () => recoveryListeners.delete(fn);
}

export function subscribe(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function probe() {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    set({ network: CONNECTIVITY.OFFLINE, lastCheckedAt: Date.now() });
    return state.network;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    await apiGet('/health', { signal: ctrl.signal });
    set({ network: CONNECTIVITY.ONLINE, lastCheckedAt: Date.now(), lastOnlineAt: Date.now() });
  } catch (err) {
    // Any HTTP answer below 500 proves the server is there (e.g. 404 from an old build).
    const reachable = err.status && err.status < 500;
    set({
      network: reachable
        ? CONNECTIVITY.ONLINE
        : navigator.onLine === false
          ? CONNECTIVITY.OFFLINE
          : CONNECTIVITY.SERVER_UNAVAILABLE,
      lastCheckedAt: Date.now(),
      ...(reachable && { lastOnlineAt: Date.now() }),
    });
  } finally {
    clearTimeout(timer);
  }
  return state.network;
}

let running = 0;
let timer = null;
let failures = 0;

function schedule() {
  clearTimeout(timer);
  const base = isReachable()
    ? ONLINE_INTERVAL_MS
    : Math.min(MAX_BACKOFF_MS, 5_000 * 2 ** Math.min(failures, 5));
  const jitter = base * (0.8 + Math.random() * 0.4);
  timer = setTimeout(tick, jitter);
}

async function tick() {
  const result = await probe();
  failures = result === CONNECTIVITY.ONLINE ? 0 : failures + 1;
  if (running) schedule();
}

const onOnline = () => {
  failures = 0;
  tick();
};
const onOffline = () => set({ network: CONNECTIVITY.OFFLINE, lastCheckedAt: Date.now() });
const onVisible = () => {
  if (document.visibilityState === 'visible') tick();
};

/** Starts the monitor (reference-counted); returns a stop function. */
export function startConnectivity() {
  running += 1;
  if (running === 1) {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisible);
    tick();
  }
  return () => {
    running -= 1;
    if (running === 0) {
      clearTimeout(timer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
      document.removeEventListener('visibilitychange', onVisible);
    }
  };
}

export function useConnectivity() {
  return useSyncExternalStore(subscribe, getConnectivity, getConnectivity);
}

/** Test helper: put the store into a known state. */
export function __setConnectivityForTests(patch) {
  set(patch);
}
