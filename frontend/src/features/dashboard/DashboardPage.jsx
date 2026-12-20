import { Navigate } from 'react-router';
import { Building } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState } from '../../components/ui/States.jsx';
import { SchoolDashboard } from './SchoolDashboard.jsx';
import { SchoolSwitcher } from './SchoolSwitcher.jsx';

/** "/" picks the view: the active school's dashboard, the platform overview, or a school chooser. */
export function DashboardPage() {
  const { me } = useAuth();
  if (me.activeSchool) return <SchoolDashboard />;
  if (me.platformPermissions.includes('platform.schools.read'))
    return <Navigate to="/platform" replace />;
  const usable = me.schools.filter((s) => s.status === 'ACTIVE');
  return (
    <>
      <PageHeader title="Welcome" />
      <Panel>
        {usable.length ? (
          <div className="max-w-sm space-y-3">
            <p className="text-sm text-slate-600">Choose the school you want to work in.</p>
            <SchoolSwitcher />
          </div>
        ) : (
          <EmptyState icon={Building} title="No active school">
            Your account is not a member of an active school. Contact your school administrator.
          </EmptyState>
        )}
      </Panel>
    </>
  );
}
