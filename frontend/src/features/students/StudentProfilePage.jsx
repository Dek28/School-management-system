import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api } from '../../services/apiClient.js';
import { useApi } from '../../hooks/useApi.js';
import { AcademicHistoryTab } from './AcademicHistoryTab.jsx';
import { DocumentsTab } from './DocumentsTab.jsx';
import { EnrollmentTab } from './EnrollmentTab.jsx';
import { GuardiansTab } from './GuardiansTab.jsx';
import { PersonalTab } from './PersonalTab.jsx';
import { StudentAccountTab } from './StudentAccountTab.jsx';
import { StudentAttendanceTab } from '../attendance/StudentAttendanceTab.jsx';
import { StudentPhoto } from './StudentPhoto.jsx';
import { STATUS_BADGE } from './common.js';

function Later({ title, text }) {
  return (
    <Panel title={title}>
      <p className="text-sm text-muted">{text}</p>
    </Panel>
  );
}

const TABS = [
  { key: 'personal', label: 'Personal information', View: PersonalTab },
  { key: 'guardians', label: 'Parents and guardians', View: GuardiansTab, contacts: true },
  { key: 'enrollment', label: 'Enrollment history', View: EnrollmentTab },
  { key: 'attendance', label: 'Attendance', View: StudentAttendanceTab },
  {
    key: 'exams',
    label: 'Examinations and results',
    View: () => (
      <Later
        title="Examinations and results"
        text="Marks and report cards will appear here once the examinations module is available."
      />
    ),
  },
  {
    key: 'finance',
    label: 'Financial records',
    View: () => (
      <Later
        title="Financial records"
        text="Fees and payments will appear here once the finance module is available."
      />
    ),
  },
  { key: 'documents', label: 'Documents', View: DocumentsTab },
  {
    key: 'account',
    label: 'Student login',
    View: StudentAccountTab,
    permission: 'students.accounts',
  },
  { key: 'history', label: 'Academic history', View: AcademicHistoryTab },
];

/** One student: personal data, guardians, enrollment history, documents and academic history. */
export function StudentProfilePage() {
  const { id } = useParams();
  const { me } = useAuth();
  const state = useApi(`/students/${id}`);
  const [tab, setTab] = useState('personal');
  const [history, setHistory] = useState([]);
  const [years, setYears] = useState([]);
  const [notice, setNotice] = useState('');
  const [photoVersion, setPhotoVersion] = useState(0);
  const has = (p) => me.permissions.includes(p);
  const { reload: reloadStudent } = state;

  const loadHistory = useCallback(async () => {
    try {
      setHistory((await api(`/students/${id}/enrollments`)).data);
    } catch {
      setHistory([]);
    }
  }, [id]);
  useEffect(() => {
    loadHistory();
    if (has('students.enroll') && has('academics.read')) {
      api('/academics/years')
        .then((r) => setYears(r.data))
        .catch(() => setYears([]));
    }
    // Permissions do not change while the page is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, loadHistory]);

  const reload = (message) => {
    setNotice(message ?? '');
    reloadStudent();
    loadHistory();
  };

  return (
    <>
      <Link
        to="/students"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink print:hidden"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All students
      </Link>
      <AsyncContent state={state}>
        {(s) =>
          s && (
            <>
              <PageHeader
                title={
                  <span className="flex items-center gap-3">
                    <StudentPhoto student={s} version={photoVersion} />
                    <span>
                      {s.fullName}
                      <span className="block text-sm font-normal text-muted">
                        {s.admissionNo} ·{' '}
                        {s.placement
                          ? `${s.placement.className}, ${s.placement.academicYear}`
                          : 'Not placed in a class'}{' '}
                        <StatusBadge
                          tone={STATUS_BADGE[s.status]?.tone}
                          label={STATUS_BADGE[s.status]?.label ?? s.status}
                        />
                      </span>
                    </span>
                  </span>
                }
              />
              {notice && (
                <div className="mb-3">
                  <Alert kind="success">{notice}</Alert>
                </div>
              )}
              <div
                role="tablist"
                aria-label="Student profile"
                className="mb-3 flex flex-wrap gap-1 border-b border-line print:hidden"
              >
                {TABS.filter(
                  (t) => (!t.contacts || s.guardians) && (!t.permission || has(t.permission)),
                ).map((t) => (
                  <button
                    key={t.key}
                    id={`ptab-${t.key}`}
                    role="tab"
                    type="button"
                    aria-selected={tab === t.key}
                    aria-controls="profile-panel"
                    onClick={() => setTab(t.key)}
                    className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-primary ${
                      tab === t.key
                        ? 'border-primary text-primary'
                        : 'border-transparent text-muted hover:text-ink'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div id="profile-panel" role="tabpanel" aria-labelledby={`ptab-${tab}`}>
                {(() => {
                  const { View } = TABS.find((t) => t.key === tab) ?? TABS[0];
                  return (
                    <View
                      ctx={{
                        student: s,
                        history,
                        years,
                        reload,
                        bumpPhoto: () => setPhotoVersion((v) => v + 1),
                        canUpdate: has('students.update'),
                        canEnroll: has('students.enroll'),
                        canArchive: has('students.archive'),
                        canContacts: has('students.contacts.read'),
                        canDocuments: has('students.documents'),
                      }}
                    />
                  );
                })()}
              </div>
            </>
          )
        }
      </AsyncContent>
    </>
  );
}
