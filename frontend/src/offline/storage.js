/**
 * Storage reliability helpers (docs/OFFLINE_ARCHITECTURE.md §9). Browsers may evict IndexedDB
 * (especially iOS Safari and low disk), so local data is never treated as a backup.
 */
export const STORAGE_WARN_RATIO = 0.8;
export const STORAGE_BLOCK_RATIO = 0.95;

const api = () => (typeof navigator !== 'undefined' ? navigator.storage : undefined);

/** Asks the browser to keep this site's data under storage pressure. Returns true/false/null. */
export async function requestPersistence() {
  const s = api();
  if (!s?.persist) return null; // not supported
  if (await s.persisted?.()) return true;
  try {
    return await s.persist();
  } catch {
    return false;
  }
}

export async function isPersisted() {
  const s = api();
  if (!s?.persisted) return null;
  try {
    return await s.persisted();
  } catch {
    return null;
  }
}

/**
 * { supported, usage, quota, ratio, level: 'ok' | 'warn' | 'block' }. At 'block' the app refuses
 * new large downloads (bootstrap) but still lets the user save and sync what is pending.
 */
export async function storageEstimate() {
  const s = api();
  if (!s?.estimate) return { supported: false, usage: null, quota: null, ratio: null, level: 'ok' };
  try {
    const { usage = 0, quota = 0 } = await s.estimate();
    const ratio = quota ? usage / quota : 0;
    const level =
      ratio >= STORAGE_BLOCK_RATIO ? 'block' : ratio >= STORAGE_WARN_RATIO ? 'warn' : 'ok';
    return { supported: true, usage, quota, ratio, level };
  } catch {
    return { supported: false, usage: null, quota: null, ratio: null, level: 'ok' };
  }
}

export function formatBytes(n) {
  if (n == null) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  return `${v.toFixed(v < 10 && i > 0 ? 1 : 0)} ${units[i]}`;
}
