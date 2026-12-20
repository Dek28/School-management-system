import { Routes, Route, Navigate } from 'react-router';
import { useApiStatus } from './hooks/useApiStatus.js';
import { AuthProvider, useAuth } from './context/AuthContext.jsx';
import {
  AcceptInvitationPage,
  ForgotPasswordPage,
  LoginPage,
  ResetPasswordPage,
} from './features/auth/AuthPages.jsx';
import { AppShell } from './app/AppShell.jsx';
import { NotFound, RequirePermission } from './app/guards.jsx';
import { DashboardPage } from './features/dashboard/DashboardPage.jsx';
import { PlatformDashboard } from './features/dashboard/PlatformDashboard.jsx';
import { AccountPage } from './features/account/AccountPage.jsx';
import { UsersPage } from './features/settings/UsersPage.jsx';
import { RolesPage } from './features/settings/RolesPage.jsx';
import { AuditLogPage } from './features/settings/AuditLogPage.jsx';
import { SchoolAccountPage } from './features/subscriptions/SchoolAccountPage.jsx';
import { BillingPage } from './features/subscriptions/BillingPage.jsx';
import { LocalServerPage } from './features/localserver/LocalServerPage.jsx';
import { AssistantPage } from './features/assistant/AssistantPage.jsx';
import { SchoolsPage } from './features/platform/SchoolsPage.jsx';
import { OfflineBlocked, RequireOnline } from './features/offline/OfflineShell.jsx';
import { OfflinePage } from './features/offline/OfflinePage.jsx';
import { StudentsPage } from './features/students/StudentsPage.jsx';
import { StudentProfilePage } from './features/students/StudentProfilePage.jsx';
import { ImportPage } from './features/students/ImportPage.jsx';
import { ReportsPage } from './features/students/ReportsPage.jsx';
import { AdmissionLetterPage, IdCardPage } from './features/students/PrintPages.jsx';
import { AttendancePage } from './features/attendance/AttendancePage.jsx';
import { TimetablePage } from './features/timetable/TimetablePage.jsx';
import { FinancePage } from './features/finance/FinancePage.jsx';
import { CommunicationPage } from './features/communication/CommunicationPage.jsx';
import { InventoryPage } from './features/inventory/InventoryPage.jsx';
import { TransportPage } from './features/transport/TransportPage.jsx';
import { ReportsCentre } from './features/reports/ReportsCentre.jsx';
import { HrPage } from './features/hr/HrPage.jsx';
import { LibraryPage } from './features/library/LibraryPage.jsx';
import { PortalPage } from './features/portal/PortalPage.jsx';
import { MyFeesPage } from './features/finance/MyFeesPage.jsx';
import { ExamsPage } from './features/exams/ExamsPage.jsx';
import { ResultsPage } from './features/exams/ResultsPage.jsx';
import { CalendarPage } from './features/timetable/CalendarPage.jsx';
import { StaffPage } from './features/staff/StaffPage.jsx';
import { StaffProfilePage } from './features/staff/StaffProfilePage.jsx';
import { GuardiansPage } from './features/guardians/GuardiansPage.jsx';
import { GuardianProfilePage } from './features/guardians/GuardianProfilePage.jsx';
import { AcademicsPage } from './features/academics/AcademicsPage.jsx';
import { UpdatePrompt } from './pwa/UpdatePrompt.jsx';

const LABEL = { up: 'Connected', down: 'Unavailable', unknown: 'Unknown' };
const COLOR = { up: 'bg-success', down: 'bg-danger', unknown: 'bg-muted' };

function StatusRow({ name, value }) {
  return (
    <li className="flex items-center justify-between py-2">
      <span className="text-muted">{name}</span>
      <span className="flex items-center gap-2 font-medium">
        <span className={`h-2 w-2 rounded-full ${COLOR[value]}`} aria-hidden="true" />
        {LABEL[value]}
      </span>
    </li>
  );
}

export function StatusPage() {
  const { loading, api, database, error } = useApiStatus();
  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center px-4">
      <section className="w-full rounded-lg border border-slate-200 bg-card p-6 shadow-sm">
        <h1 className="text-xl font-semibold">School Management System</h1>
        <p className="mt-1 text-sm text-muted">Connection check</p>
        {loading ? (
          <p className="mt-4 text-sm text-muted" role="status">
            Checking services…
          </p>
        ) : (
          <>
            <ul className="mt-4 divide-y divide-slate-100" aria-label="Service status">
              <StatusRow name="API" value={api} />
              <StatusRow name="Database" value={database} />
            </ul>
            {error && (
              <p className="mt-3 text-sm text-danger" role="alert">
                {error}
              </p>
            )}
          </>
        )}
      </section>
    </main>
  );
}

function RequireAuth({ children }) {
  const { status } = useAuth();
  if (status === 'loading') {
    return (
      <p role="status" className="p-6 text-sm text-muted">
        Loading…
      </p>
    );
  }
  if (status === 'offline-blocked') return <OfflineBlocked />;
  return status === 'authenticated' ? children : <Navigate to="/login" replace />;
}

export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/status" element={<StatusPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        <Route path="/accept-invitation" element={<AcceptInvitationPage />} />
        <Route
          element={
            <RequireAuth>
              <AppShell />
            </RequireAuth>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route
            path="account"
            element={
              <RequireOnline>
                <AccountPage />
              </RequireOnline>
            }
          />
          <Route path="offline" element={<OfflinePage />} />
          <Route
            path="students"
            element={
              <RequirePermission permission="students.read">
                <StudentsPage />
              </RequirePermission>
            }
          />
          <Route
            path="students/import"
            element={
              <RequirePermission permission="students.import">
                <ImportPage />
              </RequirePermission>
            }
          />
          <Route
            path="students/classes"
            element={
              <RequirePermission permission="students.read">
                <ReportsPage />
              </RequirePermission>
            }
          />
          <Route
            path="students/:id"
            element={
              <RequirePermission permission="students.read">
                <StudentProfilePage />
              </RequirePermission>
            }
          />
          <Route
            path="students/:id/admission-letter"
            element={
              <RequirePermission permission="students.read">
                <AdmissionLetterPage />
              </RequirePermission>
            }
          />
          <Route
            path="students/:id/id-card"
            element={
              <RequirePermission permission="students.read">
                <IdCardPage />
              </RequirePermission>
            }
          />
          <Route
            path="staff"
            element={
              <RequirePermission permission="staff.read">
                <StaffPage />
              </RequirePermission>
            }
          />
          <Route
            path="staff/:id"
            element={
              <RequirePermission permission="staff.read">
                <StaffProfilePage />
              </RequirePermission>
            }
          />
          <Route
            path="guardians"
            element={
              <RequirePermission permission="guardians.read">
                <GuardiansPage />
              </RequirePermission>
            }
          />
          <Route
            path="guardians/:id"
            element={
              <RequirePermission permission="guardians.read">
                <GuardianProfilePage />
              </RequirePermission>
            }
          />
          <Route
            path="attendance"
            element={
              <RequirePermission
                permission={[
                  'attendance.mark',
                  'attendance.review',
                  'attendance.correct',
                  'attendance.staff.read',
                ]}
              >
                <AttendancePage />
              </RequirePermission>
            }
          />
          <Route
            path="timetable"
            element={
              <RequirePermission permission="timetable.read">
                <TimetablePage />
              </RequirePermission>
            }
          />
          <Route
            path="calendar"
            element={
              <RequirePermission permission="school.read">
                <CalendarPage />
              </RequirePermission>
            }
          />
          <Route
            path="exams"
            element={
              <RequirePermission permission={['results.read', 'results.enter']}>
                <ExamsPage />
              </RequirePermission>
            }
          />
          <Route
            path="finance"
            element={
              <RequirePermission
                permission={[
                  'finance.read',
                  'payments.create',
                  'expenses.record',
                  'expenses.approve',
                  'finance.reports.read',
                ]}
              >
                <FinancePage />
              </RequirePermission>
            }
          />
          <Route
            path="communication"
            element={
              <RequirePermission permission="announcements.read">
                <CommunicationPage />
              </RequirePermission>
            }
          />
          <Route path="hr" element={<HrPage />} />
          <Route path="reports" element={<ReportsCentre />} />
          <Route
            path="school-server"
            element={
              <RequirePermission permission="servers.read">
                <RequireOnline>
                  <LocalServerPage />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route
            path="assistant"
            element={
              <RequirePermission permission="ai.use">
                <RequireOnline>
                  <AssistantPage />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route path="inventory" element={<InventoryPage />} />
          <Route
            path="transport"
            element={
              <RequirePermission permission="transport.read">
                <TransportPage />
              </RequirePermission>
            }
          />
          <Route
            path="library"
            element={
              <RequirePermission permission="library.read">
                <LibraryPage />
              </RequirePermission>
            }
          />
          <Route
            path="portal"
            element={
              <RequirePermission permission="portal.view">
                <PortalPage />
              </RequirePermission>
            }
          />
          <Route
            path="fees"
            element={
              <RequirePermission permission="finance.view.own">
                <MyFeesPage />
              </RequirePermission>
            }
          />
          <Route
            path="results"
            element={
              <RequirePermission permission={['results.view.own', 'results.read']}>
                <ResultsPage />
              </RequirePermission>
            }
          />
          <Route
            path="academics"
            element={
              <RequirePermission permission="academics.read">
                <AcademicsPage />
              </RequirePermission>
            }
          />
          <Route
            path="settings/users"
            element={
              <RequirePermission permission="users.read">
                <RequireOnline>
                  <UsersPage />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route
            path="settings/roles"
            element={
              <RequirePermission permission="roles.read">
                <RequireOnline>
                  <RolesPage />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route
            path="settings/account"
            element={
              <RequirePermission permission="school.settings.manage">
                <RequireOnline>
                  <SchoolAccountPage />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route
            path="platform/billing"
            element={
              <RequirePermission platform="platform.schools.read">
                <RequireOnline>
                  <BillingPage />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route
            path="settings/audit-log"
            element={
              <RequirePermission permission="audit.read">
                <RequireOnline>
                  <AuditLogPage scope="school" />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route
            path="platform"
            element={
              <RequirePermission platform="platform.schools.read">
                <RequireOnline>
                  <PlatformDashboard />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route
            path="platform/schools"
            element={
              <RequirePermission platform="platform.schools.read">
                <RequireOnline>
                  <SchoolsPage />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route
            path="platform/audit-log"
            element={
              <RequirePermission platform="platform.audit.read">
                <RequireOnline>
                  <AuditLogPage key="platform" scope="platform" />
                </RequireOnline>
              </RequirePermission>
            }
          />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
      <UpdatePrompt />
    </AuthProvider>
  );
}
