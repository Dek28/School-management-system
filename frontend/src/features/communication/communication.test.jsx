import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import App from '../../App.jsx';
import { deviceDb } from '../../offline/deviceDb.js';
import { deleteSchoolDb, openSchoolDb } from '../../offline/schoolDb.js';
import { CONNECTIVITY, __setConnectivityForTests } from '../../offline/connectivity.js';

const SCHOOL = { id: 's1', code: 'SCH-A', name: 'School A', status: 'ACTIVE' };
const me = (permissions) => ({
  user: { id: 'u1', email: 't@a.test', fullName: 'Teacher' },
  isPlatformAdmin: false,
  platformPermissions: [],
  activeSchool: SCHOOL,
  roles: [{ key: 'TEACHER', name: 'Teacher' }],
  permissions: ['school.read', 'announcements.read', ...permissions],
  schools: [SCHOOL],
});
const json = (status, body) =>
  Promise.resolve({ ok: status < 400, status, json: async () => body });
const ok = (data) => json(200, { success: true, data });

let posts;
function open(path, permissions) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url, init) => {
      const p = String(url).replace(/^.*\/api\/v1/, '');
      if (p === '/auth/refresh') return ok({ accessToken: 't', expiresIn: 900 });
      if (p === '/auth/me') return ok(me(permissions));
      if (p === '/communication/announcements') {
        if (init.method === 'POST') posts.push(JSON.parse(init.body));
        return ok(init.method === 'POST' ? {} : []);
      }
      if (p === '/communication/notifications') return ok({ unread: 3, items: [] });
      if (p.startsWith('/communication/deliveries')) return ok({ counts: {}, items: [] });
      return json(503, { success: false, error: { code: 'SERVICE_UNAVAILABLE', message: 'x' } });
    }),
  );
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  );
}

beforeEach(async () => {
  posts = [];
  await deviceDb.profiles.clear();
  await deviceDb.flags.clear();
  await deleteSchoolDb('s1', 'u1');
  __setConnectivityForTests({ network: CONNECTIVITY.ONLINE, authExpired: false });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('communication', () => {
  it('gives a reader no writing or delivery tools, and shows the unread count', async () => {
    open('/communication', []);
    expect(await screen.findByRole('tab', { name: 'Announcements' })).toBeTruthy();
    expect(screen.queryByText('Write an announcement')).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Delivery' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Notifications, 3 unread' })).toBeTruthy();
  });

  it('lets a teacher write to a class only, and sends nothing without one', async () => {
    open('/communication', ['announcements.class']);
    expect(await screen.findByText('Write an announcement')).toBeTruthy();
    const audience = screen.getByLabelText('Audience');
    expect([...audience.options].map((o) => o.value)).toEqual(['CLASS']);
    fireEvent.change(screen.getByLabelText(/Title/), { target: { value: 'Trip' } });
    fireEvent.change(screen.getByLabelText(/Message/), { target: { value: 'Bring a hat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    // The required class field stops the form.
    expect(screen.getByLabelText(/^Class/).validity.valid).toBe(false);
    expect(posts).toHaveLength(0);
  });

  it('publishes a manager’s announcement and says the server accepted it', async () => {
    open('/communication', ['announcements.manage', 'notifications.manage']);
    fireEvent.change(await screen.findByLabelText(/Title/), { target: { value: 'Trip' } });
    fireEvent.change(screen.getByLabelText(/Message/), { target: { value: 'Bring a hat' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await screen.findByText('Accepted by the server.')).toBeTruthy();
    expect(posts).toEqual([
      {
        title: 'Trip',
        body: 'Bring a hat',
        audience: 'EVERYONE',
        classId: null,
        publishAt: null,
        draft: false,
      },
    ]);
    expect(screen.getByRole('tab', { name: 'Delivery' })).toBeTruthy();
  });

  it('lists only what still waits on the device as queued', async () => {
    await openSchoolDb('s1', 'u1').announcementsQueued.bulkPut([
      { id: 'w1', title: 'Still waiting', _syncState: 'PENDING' },
      { id: 'w2', title: 'Already accepted', _syncState: 'CONFIRMED' },
    ]);
    open('/communication', ['announcements.manage']);
    expect(await screen.findByText('Still waiting')).toBeTruthy();
    expect(screen.queryByText('Already accepted')).toBeNull();
  });
});
