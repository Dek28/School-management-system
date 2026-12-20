import { useMemo, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { useAuth } from '../context/AuthContext.jsx';
import { useMediaQuery } from '../hooks/useMediaQuery.js';
import { PLATFORM_NAV, flatLinks, visibleNav } from './navigation.js';
import { SchoolProvider, useSchool } from './SchoolContext.jsx';
import { Sidebar } from './Sidebar.jsx';
import { TopBar } from './TopBar.jsx';
import { ErrorBoundary } from '../components/ui/ErrorBoundary.jsx';
import { OfflineProvider, useOffline } from '../offline/OfflineContext.jsx';
import { SubscriptionNotice } from '../features/subscriptions/Notice.jsx';
import { OfflineBanners, SignOutDialog } from '../features/offline/OfflineShell.jsx';

// Pages that are not in the sidebar but need a breadcrumb.
const EXTRA = [
  { to: '/account', label: 'My account' },
  { to: '/offline', label: 'Offline and sync' },
];

function trailFor(pathname, links, isSchool) {
  const home = isSchool ? { to: '/', label: 'Dashboard' } : { to: '/platform', label: 'Platform' };
  if (pathname === '/' || pathname === '/platform') return [{ label: home.label }];
  const match = [...links, ...EXTRA]
    .filter((l) => l.to !== '/' && (pathname === l.to || pathname.startsWith(`${l.to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0];
  if (!match) return [home, { label: 'Page' }];
  return [home, ...(match.parent ? [{ label: match.parent }] : []), { label: match.label }];
}

const PREF_KEY = 'sms.sidebarCollapsed';

function Shell() {
  const { me, logout } = useAuth();
  const { pendingCount } = useOffline();
  const [signOutOpen, setSignOutOpen] = useState(false);
  const school = useSchool();
  const { pathname } = useLocation();
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  // UI preference only (no personal data), so localStorage is fine here.
  const [prefCollapsed, setPrefCollapsed] = useState(() => localStorage.getItem(PREF_KEY) === '1');
  const [mobileOpen, setMobileOpen] = useState(false);

  const schoolNav = useMemo(() => visibleNav(me), [me]);
  const platformNav = useMemo(() => visibleNav(me, PLATFORM_NAV), [me]);
  const links = useMemo(() => flatLinks([...schoolNav, ...platformNav]), [schoolNav, platformNav]);
  const trail = trailFor(pathname, links, Boolean(me.activeSchool));
  const collapsed = !isDesktop || prefCollapsed;

  const toggle = () => {
    setPrefCollapsed((v) => {
      localStorage.setItem(PREF_KEY, v ? '0' : '1');
      return !v;
    });
  };

  // Nothing unsynchronised: sign out and erase this school's local copy. Otherwise ask first.
  const requestSignOut = () =>
    pendingCount > 0 ? setSignOutOpen(true) : logout({ eraseLocal: true });

  return (
    <div className="flex min-h-screen">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:start-2 focus:top-2 focus:z-50 focus:rounded focus:bg-card focus:px-3 focus:py-2"
      >
        Skip to content
      </a>
      <Sidebar
        school={school}
        schoolNav={schoolNav}
        platformNav={platformNav}
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopBar
          me={me}
          trail={trail}
          links={links}
          collapsed={collapsed}
          canCollapse={isDesktop}
          onToggleCollapse={toggle}
          onOpenMobile={() => setMobileOpen(true)}
          onLogout={requestSignOut}
        />
        <main
          id="main"
          tabIndex={-1}
          className="mx-auto w-full max-w-7xl flex-1 p-4 outline-none sm:p-6 print:max-w-none print:p-0"
        >
          <OfflineBanners />
          <ErrorBoundary key={pathname}>
            <SubscriptionNotice subscription={me.subscription} />
            <Outlet />
          </ErrorBoundary>
        </main>
      </div>
      <SignOutDialog open={signOutOpen} onClose={() => setSignOutOpen(false)} />
    </div>
  );
}

/**
 * Signed-in layout. Remounts local data and school data whenever the active school or user
 * changes, so one school's local database is never shown under another.
 */
export function AppShell() {
  const { me } = useAuth();
  const key = `${me.activeSchool?.id ?? 'none'}::${me.user?.id}`;
  return (
    <OfflineProvider key={key}>
      <SchoolProvider key={me.activeSchool?.id ?? 'none'}>
        <Shell />
      </SchoolProvider>
    </OfflineProvider>
  );
}
