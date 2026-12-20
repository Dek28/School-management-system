import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const me = (permissions) => ({
  user: { id: 'u1', email: 'l@a.test', fullName: 'Lee' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'LIBRARIAN', name: 'Librarian' }],
  permissions: ['school.read', 'library.read', ...permissions],
  schools: [SCHOOL],
});
const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });

function open(permissions) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url) => {
      const p = String(url).replace(/^.*\/api\/v1/, '');
      if (p === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
      if (p === '/auth/me') return ok(me(permissions));
      if (p === '/library/books') {
        return ok([{ id: 'b1', title: 'Atlas', authors: ['A. Writer'], copies: 3, available: 2 }]);
      }
      if (p.startsWith('/library/loans') || p === '/library/circulation') return ok([]);
      return json(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'x' } });
    }),
  );
  render(
    <MemoryRouter initialEntries={['/library']}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  await deviceDb.profiles.clear();
  await deviceDb.flags.clear();
  await deleteSchoolDb('s1', 'u1');
  __setConnectivityForTests({ network: CONNECTIVITY.ONLINE, authExpired: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('library', () => {
  it('shows a reader the catalogue only', async () => {
    open([]);
    expect(await screen.findByRole('button', { name: 'Atlas' })).toBeTruthy();
    expect(screen.getByText('2 of 3')).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Lend and return' })).toBeNull();
    expect(screen.queryByText('Add a book')).toBeNull();
  });

  it('gives a librarian the desk, and will not lend without a borrower', async () => {
    open(['library.circulate', 'library.manage']);
    expect(await screen.findByRole('tab', { name: 'Lend and return' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Lend' }));
    expect(await screen.findByText('Enter the copy and choose a borrower')).toBeTruthy();
  });
});
