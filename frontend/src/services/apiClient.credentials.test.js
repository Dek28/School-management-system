import { afterEach, describe, expect, it, vi } from 'vitest';

const credentialsUsed = async (base) => {
  vi.resetModules();
  vi.stubEnv('VITE_API_BASE_URL', base);
  const fetchMock = vi.fn(async () => ({
    ok: true,
    status: 200,
    json: async () => ({ success: true, data: {} }),
  }));
  vi.stubGlobal('fetch', fetchMock);
  const { api } = await import('./apiClient.js');
  await api('/auth/me');
  return fetchMock.mock.calls[0][1].credentials;
};

describe('the sign-in cookie', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('is sent to a separate API address when one is configured, and stays same-origin otherwise', async () => {
    expect(await credentialsUsed('https://api.example.test')).toBe('include');
    expect(await credentialsUsed('')).toBe('same-origin');
  });
});
