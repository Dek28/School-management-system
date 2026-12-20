import { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { Bell } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { IconButton } from '../../components/ui/Button.jsx';
import { Dropdown } from '../../components/ui/Dropdown.jsx';
import { EmptyState } from '../../components/ui/States.jsx';

/** The bell: the latest in-app messages, refreshed as the user moves around. */
export function NotificationsMenu() {
  const { me } = useAuth();
  const { key } = useLocation();
  const enabled = Boolean(me.activeSchool) && !me.offlineSession;
  const inbox = useApi(enabled ? '/communication/notifications' : null);
  const { reload } = inbox;
  useEffect(() => {
    reload();
  }, [key, reload]);

  const unread = inbox.data?.unread ?? 0;
  const items = inbox.data?.items.slice(0, 5) ?? [];
  const read = (n) => {
    if (!n.read) {
      api(`/communication/notifications/${n.id}/read`, { method: 'POST' })
        .then(reload)
        .catch(() => {});
    }
  };

  return (
    <Dropdown
      label="Notifications"
      width="w-80"
      trigger={(p) => (
        <span className="relative inline-block">
          <IconButton
            icon={Bell}
            label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
            className="text-muted"
            {...p}
          />
          {unread > 0 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute -end-0.5 -top-0.5 rounded-full bg-primary px-1 text-[10px] font-semibold text-white"
            >
              {unread > 99 ? '99+' : unread}
            </span>
          )}
        </span>
      )}
    >
      <p className="border-b border-line px-3 py-2 text-sm font-semibold">Notifications</p>
      {!enabled ? (
        <EmptyState title="Offline">Notifications need a connection.</EmptyState>
      ) : items.length === 0 ? (
        <EmptyState title="No notifications">Messages from the school appear here.</EmptyState>
      ) : (
        <ul className="divide-y divide-line/60">
          {items.map((n) => (
            <li key={n.id}>
              <Link
                to={n.link ?? '/communication'}
                onClick={() => read(n)}
                className="block px-3 py-2 text-sm hover:bg-page"
              >
                <span className={n.read ? 'text-muted' : 'font-semibold'}>{n.subject}</span>
                <span className="block truncate text-xs text-muted">{n.body}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      <p className="border-t border-line px-3 py-2 text-sm">
        <Link className="text-primary underline" to="/communication?tab=inbox">
          All messages
        </Link>
      </p>
    </Dropdown>
  );
}
