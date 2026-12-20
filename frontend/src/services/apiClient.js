import { API_PREFIX } from '@sms/shared';

const BASE = import.meta.env?.VITE_API_BASE_URL ?? '';
// When the API has its own address (production: app.* and api.* of one domain) the browser only
// sends the sign-in cookie if asked to.
const CREDENTIALS = BASE ? 'include' : 'same-origin';

// The access token lives in memory only (never localStorage), so injected scripts cannot lift it
// from storage and it disappears when the tab closes. The refresh token is an httpOnly cookie the
// browser sends only to /api/v1/auth.
let accessToken = null;
export const setAccessToken = (token) => {
  accessToken = token ?? null;
};

let onSessionLost = () => {};
export const setSessionLostHandler = (fn) => {
  onSessionLost = fn;
};

function apiError(message, status, code, details) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  err.details = details;
  return err;
}

async function rawRequest(
  path,
  { method = 'GET', body, signal, auth = true, headers: extra } = {},
) {
  const headers = { ...extra, Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  let res;
  try {
    res = await fetch(`${BASE}${API_PREFIX}${path}`, {
      method,
      signal,
      headers,
      credentials: CREDENTIALS,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (cause) {
    const err = apiError('Cannot reach the server', 0, 'NETWORK_ERROR');
    err.cause = cause;
    throw err;
  }
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON response */
  }
  if (!res.ok || !payload?.success) {
    throw apiError(
      payload?.error?.message ?? `Request failed (${res.status})`,
      res.status,
      payload?.error?.code ?? 'HTTP_ERROR',
      payload?.error?.details,
    );
  }
  return payload;
}

/** True for errors that mean "could not reach a working server" rather than "the server said no". */
export const isUnreachable = (err) => !err?.status || err.status >= 500;

// One refresh at a time: parallel 401s wait for the same refresh instead of racing the rotation.
// Resolves to { ok: true } or { ok: false, reason: 'auth' | 'unreachable' }. Only 'auth' means
// the session is really gone; 'unreachable' (offline, server down) must not sign anyone out.
let refreshing = null;
export function tryRefresh() {
  refreshing ??= rawRequest('/auth/refresh', { method: 'POST', auth: false })
    .then((r) => {
      setAccessToken(r.data.accessToken);
      return { ok: true };
    })
    .catch((err) => {
      if (isUnreachable(err)) return { ok: false, reason: 'unreachable' };
      setAccessToken(null);
      return { ok: false, reason: 'auth' };
    })
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

export const refreshSession = async () => (await tryRefresh()).ok;

/** Authenticated request; on an expired/invalid access token it refreshes once and retries. */
export async function api(path, options = {}) {
  try {
    return await rawRequest(path, options);
  } catch (err) {
    if (err.status !== 401 || options.auth === false || options.retried) throw err;
    const outcome = await tryRefresh();
    if (!outcome.ok) {
      if (outcome.reason === 'auth') onSessionLost();
      throw err;
    }
    return rawRequest(path, { ...options, retried: true });
  }
}

/**
 * Authenticated file download (CSV exports). The bearer token cannot ride on a plain link, so the
 * file is fetched and handed to the browser as a temporary object URL.
 */
export async function apiDownload(path, filename) {
  const get = () =>
    fetch(`${BASE}${API_PREFIX}${path}`, {
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
      },
      credentials: CREDENTIALS,
    });
  let res = await get();
  if (res.status === 401 && (await refreshSession())) res = await get();
  if (!res.ok) {
    let message = `Download failed (${res.status})`;
    try {
      message = (await res.json())?.error?.message ?? message;
    } catch {
      /* non-JSON */
    }
    throw apiError(message, res.status, 'HTTP_ERROR');
  }
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function authedFetch(path, init) {
  const send = () =>
    fetch(`${BASE}${API_PREFIX}${path}`, {
      credentials: CREDENTIALS,
      ...init,
      headers: {
        'X-Requested-With': 'XMLHttpRequest',
        ...init.headers,
        ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
      },
    });
  let res;
  try {
    res = await send();
    if (res.status === 401 && (await refreshSession())) res = await send();
  } catch (cause) {
    const err = apiError('Cannot reach the server', 0, 'NETWORK_ERROR');
    err.cause = cause;
    throw err;
  }
  return res;
}

async function failure(res) {
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    /* non-JSON */
  }
  return apiError(
    payload?.error?.message ?? `Request failed (${res.status})`,
    res.status,
    payload?.error?.code ?? 'HTTP_ERROR',
    payload?.error?.details,
  );
}

/** Sends a file as the raw request body (photographs, documents, Excel workbooks). */
export async function apiUpload(path, { method = 'POST', body }) {
  const res = await authedFetch(path, {
    method,
    body,
    headers: { Accept: 'application/json', 'Content-Type': 'application/octet-stream' },
  });
  if (!res.ok) throw await failure(res);
  return res.json();
}

/** Fetches a protected file as a Blob (the bearer token cannot ride on an <img> tag). */
export async function apiBlob(path) {
  const res = await authedFetch(path, { headers: {} });
  if (!res.ok) throw await failure(res);
  return res.blob();
}

/** Unauthenticated GET (health checks). */
export const apiGet = (path, { signal } = {}) => rawRequest(path, { signal, auth: false });
