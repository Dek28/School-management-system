import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from './App.jsx';

const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderApp = (path = '/status') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );

describe('status page', () => {
  it('shows API and database as connected when both probes succeed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => json(200, { success: true, data: {} })),
    );
    renderApp();
    expect(await screen.findAllByText('Connected')).toHaveLength(2);
  });

  it('shows the database as unavailable when readiness fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn((url) =>
        String(url).endsWith('/ready')
          ? json(503, {
              success: false,
              error: { code: 'SERVICE_UNAVAILABLE', message: 'Service not ready' },
            })
          : json(200, { success: true, data: {} }),
      ),
    );
    renderApp();
    expect(await screen.findByText('Unavailable')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toContain('Service not ready');
  });

  it('shows an error when the API cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('network'))),
    );
    renderApp();
    expect((await screen.findByRole('alert')).textContent).toContain('Cannot reach the server');
  });
});

const ME = {
  user: { id: 'u1', email: 'admin@a.test', fullName: 'Amina Admin' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' },
  roles: [{ key: 'SCHOOL_ADMIN', name: 'School Administrator' }],
  permissions: ['users.read'],
  schools: [{ id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' }],
};

/** Fake API: no refresh cookie at start; login succeeds only with the right password. */
function fakeAuthApi() {
  return vi.fn((url, init = {}) => {
    const path = String(url);
    if (path.endsWith('/auth/refresh')) {
      return json(401, {
        success: false,
        error: { code: 'UNAUTHENTICATED', message: 'No refresh token' },
      });
    }
    if (path.endsWith('/auth/login')) {
      const body = JSON.parse(init.body);
      if (body.password !== 'right password!') {
        return json(401, {
          success: false,
          error: { code: 'INVALID_CREDENTIALS', message: 'Invalid e-mail or password' },
        });
      }
      return json(200, { success: true, data: { accessToken: 't', expiresIn: 900, ...ME } });
    }
    return json(404, { success: false, error: { code: 'NOT_FOUND', message: 'nope' } });
  });
}

describe('authentication screens', () => {
  it('sends anonymous visitors to the sign-in page', async () => {
    vi.stubGlobal('fetch', fakeAuthApi());
    renderApp('/');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeTruthy();
  });

  it('shows the API error for a failed sign-in', async () => {
    vi.stubGlobal('fetch', fakeAuthApi());
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'admin@a.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'wrong' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Invalid e-mail or password');
  });

  it('signs in into the app shell with permission-filtered navigation; sends the CSRF header', async () => {
    const fetchMock = fakeAuthApi();
    vi.stubGlobal('fetch', fetchMock);
    renderApp('/login');
    await screen.findByRole('heading', { name: 'Sign in' });
    fireEvent.change(screen.getByLabelText('E-mail'), { target: { value: 'admin@a.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'right password!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Amina Admin')).toBeTruthy();
    expect(screen.getAllByText('School A').length).toBeGreaterThan(0);
    // users.read only: the Settings group holds Users, but not Roles or Audit log.
    fireEvent.click(screen.getAllByRole('button', { name: 'Settings' })[0]);
    expect(screen.getAllByRole('link', { name: 'Users' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Roles and permissions' })).toBeNull();
    expect(screen.queryByRole('link', { name: 'Audit log' })).toBeNull();
    const loginCall = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/auth/login'));
    expect(loginCall[1].headers['X-Requested-With']).toBe('XMLHttpRequest');
    expect(loginCall[1].credentials).toBe('same-origin');
  });
});
