import { Link } from 'react-router';
import {
  AlertTriangle,
  CalendarRange,
  CheckCircle2,
  ChevronRight,
  Clock,
  CloudOff,
  KeyRound,
  Loader2,
  LockKeyhole,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Search,
  UserRound,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useState } from 'react';
import { IconButton } from '../components/ui/Button.jsx';
import { Dropdown, MenuItem } from '../components/ui/Dropdown.jsx';
import { CONNECTIVITY, currentStatus, useConnectivity } from '../offline/connectivity.js';
import { useOffline } from '../offline/OfflineContext.jsx';
import { SYNC_STATUS } from '../offline/syncManager.js';
import { GlobalSearch } from './GlobalSearch.jsx';
import { NotificationsMenu } from '../features/communication/NotificationsMenu.jsx';

const CONNECTION = {
  [CONNECTIVITY.ONLINE]: { icon: Wifi, label: 'Online', cls: 'text-success-ink' },
  [CONNECTIVITY.OFFLINE]: { icon: WifiOff, label: 'Offline', cls: 'text-danger-ink' },
  [CONNECTIVITY.SERVER_UNAVAILABLE]: {
    icon: CloudOff,
    label: 'Server unavailable',
    cls: 'text-warning-ink',
  },
  [CONNECTIVITY.AUTH_EXPIRED]: {
    icon: LockKeyhole,
    label: 'Sign-in expired',
    cls: 'text-warning-ink',
  },
};

/** Connection state: icon + text (never colour alone). */
export function ConnectionIndicator() {
  const status = currentStatus(useConnectivity());
  const { icon: Icon, label, cls } = CONNECTION[status];
  return (
    <span
      role="status"
      className={`inline-flex items-center gap-1.5 text-xs font-medium ${cls}`}
      title={`Connection: ${label}`}
    >
      <Icon className="size-4" aria-hidden="true" />
      <span className="hidden xl:inline">{label}</span>
      <span className="sr-only xl:hidden">{label}</span>
    </span>
  );
}

const ago = (t) => {
  if (!t) return 'never';
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return new Date(t).toLocaleDateString();
};

/**
 * Synchronisation state, with the number of changes saved on this device but not yet accepted by
 * the server. Links to the Offline and sync page (details, Sync now, export).
 */
export function SyncIndicator() {
  const { enabled, sync, pendingCount, conflictCount } = useOffline();
  if (!enabled) return null;
  let view;
  if (sync.status === SYNC_STATUS.SYNCING) {
    view = { icon: Loader2, label: 'Synchronising…', cls: 'text-primary', spin: true };
  } else if (conflictCount > 0) {
    view = { icon: AlertTriangle, label: `${conflictCount} conflict(s)`, cls: 'text-warning-ink' };
  } else if (pendingCount > 0) {
    view = { icon: Clock, label: `${pendingCount} not synchronised`, cls: 'text-warning-ink' };
  } else if (sync.status === SYNC_STATUS.SYNC_FAILED) {
    view = { icon: RefreshCw, label: 'Sync failed', cls: 'text-danger-ink' };
  } else if (sync.status === SYNC_STATUS.SYNC_COMPLETE) {
    view = { icon: CheckCircle2, label: 'Synchronised', cls: 'text-success-ink' };
  } else {
    view = { icon: RefreshCw, label: 'Not synchronised yet', cls: 'text-muted' };
  }
  const { icon: Icon, label, cls, spin } = view;
  const title = `${label}. Last successful sync: ${ago(sync.lastSyncAt)}.`;
  return (
    <Link
      to="/offline"
      className={`inline-flex items-center gap-1.5 rounded text-xs font-medium hover:underline ${cls}`}
      title={title}
    >
      <Icon
        className={`size-4 ${spin ? 'animate-spin motion-reduce:animate-none' : ''}`}
        aria-hidden="true"
      />
      <span className="hidden xl:inline">{label}</span>
      <span className="sr-only xl:hidden">{title}</span>
    </Link>
  );
}

/**
 * Academic year and term selectors. Academic years are created in the academic structure module; until then the controls
 * are visible but disabled with an honest label rather than invented years.
 */
function PeriodSelectors() {
  return (
    <div
      className="hidden items-center gap-2 xl:flex"
      title="Academic years and terms are set up under Academics."
    >
      <CalendarRange className="size-4 text-muted" aria-hidden="true" />
      <select
        aria-label="Academic year"
        disabled
        className="h-8 rounded-md border border-line bg-surface px-2 text-xs text-muted"
      >
        <option>No academic year yet</option>
      </select>
      <select
        aria-label="Term"
        disabled
        className="h-8 rounded-md border border-line bg-surface px-2 text-xs text-muted"
      >
        <option>No term yet</option>
      </select>
    </div>
  );
}

function ProfileMenu({ me, onLogout }) {
  const initials = me.user.fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();
  return (
    <Dropdown
      label="Account"
      width="w-64"
      trigger={(p) => (
        <button
          type="button"
          aria-label="Account menu"
          className="flex items-center gap-2 rounded-md p-1 hover:bg-surface focus-visible:outline-2 focus-visible:outline-primary"
          {...p}
        >
          <span className="flex size-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white">
            {initials}
          </span>
          <span className="hidden max-w-[10rem] truncate text-sm font-medium lg:inline">
            {me.user.fullName}
          </span>
        </button>
      )}
    >
      {(close) => (
        <>
          <div className="border-b border-line px-3 py-2">
            <p className="truncate text-sm font-semibold">{me.user.fullName}</p>
            <p className="truncate text-xs text-muted">{me.user.email}</p>
            {me.roles.length > 0 && (
              <p className="mt-1 truncate text-xs text-muted">
                {me.roles.map((r) => r.name).join(', ')}
              </p>
            )}
          </div>
          <MenuItem as={Link} to="/account" icon={UserRound} onClick={close}>
            My account
          </MenuItem>
          <MenuItem as={Link} to="/account#password" icon={KeyRound} onClick={close}>
            Change password
          </MenuItem>
          <MenuItem icon={LogOut} onClick={onLogout}>
            Sign out
          </MenuItem>
        </>
      )}
    </Dropdown>
  );
}

export function Breadcrumbs({ trail }) {
  return (
    <nav aria-label="Breadcrumb" className="min-w-0">
      <ol className="flex items-center gap-1 text-sm">
        {trail.map((c, i) => {
          const last = i === trail.length - 1;
          return (
            <li key={c.label} className="flex min-w-0 items-center gap-1">
              {i > 0 && (
                <ChevronRight
                  className="size-4 shrink-0 text-slate-400 rtl:rotate-180"
                  aria-hidden="true"
                />
              )}
              {last || !c.to ? (
                <span
                  className={`truncate ${last ? 'font-medium text-ink' : 'text-muted'}`}
                  aria-current={last ? 'page' : undefined}
                >
                  {c.label}
                </span>
              ) : (
                <Link to={c.to} className="truncate text-muted hover:text-ink">
                  {c.label}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function TopBar({
  me,
  trail,
  links,
  collapsed,
  onToggleCollapse,
  onOpenMobile,
  onLogout,
  canCollapse,
}) {
  const [mobileSearch, setMobileSearch] = useState(false);
  const canSearchUsers = me.permissions.includes('users.read');
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-card print:hidden">
      <div className="flex h-14 items-center gap-2 px-3 sm:px-4">
        <IconButton
          icon={Menu}
          label="Open navigation"
          className="text-muted sm:hidden"
          onClick={onOpenMobile}
        />
        {canCollapse && (
          <IconButton
            icon={collapsed ? PanelLeftOpen : PanelLeftClose}
            label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden text-muted lg:inline-flex rtl:-scale-x-100"
            onClick={onToggleCollapse}
          />
        )}
        <div className="hidden min-w-0 flex-1 md:block">
          <Breadcrumbs trail={trail} />
        </div>
        <div className="min-w-0 flex-1 md:hidden">
          <p className="truncate text-sm font-medium">{trail[trail.length - 1]?.label}</p>
        </div>
        <GlobalSearch
          links={links}
          canSearchUsers={canSearchUsers}
          className="hidden w-64 md:block lg:w-72"
        />
        <IconButton
          icon={Search}
          label="Search"
          className="text-muted md:hidden"
          onClick={() => setMobileSearch((v) => !v)}
        />
        <PeriodSelectors />
        <div className="flex items-center gap-3 px-1">
          <ConnectionIndicator />
          <SyncIndicator />
        </div>
        <NotificationsMenu />
        <ProfileMenu me={me} onLogout={onLogout} />
      </div>
      {mobileSearch && (
        <div className="border-t border-line p-2 md:hidden">
          <GlobalSearch links={links} canSearchUsers={canSearchUsers} />
        </div>
      )}
    </header>
  );
}
