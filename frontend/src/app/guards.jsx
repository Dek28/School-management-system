import { Link } from 'react-router';
import { ShieldOff } from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { EmptyState } from '../components/ui/States.jsx';

/**
 * Hides a page the user is not allowed to see. This is a convenience only: the API enforces every
 * permission itself, so a bypassed guard yields 403s, never data.
 */
export function RequirePermission({ permission, platform, children }) {
  const { me, can } = useAuth();
  const ok = platform
    ? me.platformPermissions.includes(platform)
    : // A list means any one of them.
      Boolean(me.activeSchool) && [permission].flat().some(can);
  return ok ? children : <NoAccess />;
}

export function NoAccess() {
  return (
    <EmptyState
      icon={ShieldOff}
      title="You do not have access to this page"
      action={
        <Link to="/" className="text-sm font-medium text-primary hover:underline">
          Go to dashboard
        </Link>
      }
    >
      Ask an administrator if you need it.
    </EmptyState>
  );
}

export function NotFound() {
  return (
    <EmptyState
      title="Page not found"
      action={
        <Link to="/" className="text-sm font-medium text-primary hover:underline">
          Go to dashboard
        </Link>
      }
    >
      This page does not exist or has not been built yet.
    </EmptyState>
  );
}
