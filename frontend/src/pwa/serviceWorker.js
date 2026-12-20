/**
 * Service-worker state shared with the UI. Registration happens only in production builds
 * (main.jsx); in development and tests this store simply stays idle.
 *
 * Update policy (docs/OFFLINE_ARCHITECTURE.md §2): `registerType: 'prompt'` – a new version waits
 * until the user applies it, and it is never applied while a sync run is writing local data.
 */
let state = { offlineReady: false, needRefresh: false, error: null };
let applyUpdate = null;
const listeners = new Set();

function set(patch) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

export const getSwState = () => state;
export function subscribeSw(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const { registerSW } = await import('virtual:pwa-register');
  applyUpdate = registerSW({
    immediate: true,
    onOfflineReady: () => set({ offlineReady: true }),
    onNeedRefresh: () => set({ needRefresh: true }),
    onRegisterError: (error) => set({ error: error?.message ?? 'Service worker failed' }),
  });
}

/** Activates the waiting version and reloads. Returns false when it must wait. */
export function updateNow({ canUpdate }) {
  if (!applyUpdate || !state.needRefresh) return false;
  if (!canUpdate()) return false;
  applyUpdate(true);
  return true;
}

export const dismissOfflineReady = () => set({ offlineReady: false });
export const __setSwStateForTests = (patch) => set(patch);
