import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { FilterBar, PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState, ErrorState, LoadingBlock } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { Card as ReportCard } from '../exams/ResultsPage.jsx';
import { show } from '../exams/common.js';
import { StatementPanel } from '../finance/MyFeesPage.jsx';
import { money } from '../finance/common.jsx';
import { Receipt } from '../finance/Receipt.jsx';

const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

const ATTENDANCE_TONE = {
  PRESENT: 'success',
  LATE: 'warning',
  ABSENT: 'danger',
  EXCUSED: 'neutral',
};

function Facts({ items }) {
  return (
    <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt className="text-xs text-muted">{label}</dt>
          <dd>{value ?? '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

function AttendanceSummary({ data }) {
  const entries = Object.entries(data.counts);
  return (
    <p className="text-sm">
      {data.rate === null ? 'No attendance recorded yet.' : `Attendance rate: ${show(data.rate)}%`}
      {entries.length > 0 && (
        <span className="text-muted">
          {' · '}
          {entries.map(([k, n]) => `${n} ${k.toLowerCase()}`).join(', ')}
        </span>
      )}
    </p>
  );
}

function Overview({ person }) {
  const overview = useApi(`/portal/students/${person.studentId}/overview`);
  const fees = useApi(`/finance/students/${person.studentId}/statement`);
  return (
    <div className="space-y-3">
      <Panel title="At a glance">
        <Facts
          items={[
            ['Class', person.className],
            ['Section', person.sectionName],
            ['Academic year', person.academicYear],
            ['Admission number', person.admissionNo],
          ]}
        />
      </Panel>
      <Panel title="Attendance, last 30 days">
        {overview.data ? <AttendanceSummary data={overview.data.attendance} /> : <LoadingBlock />}
      </Panel>
      <Panel title="School fees">
        {fees.data ? (
          <p className="text-sm">
            To pay: <strong>{money(fees.data.totals.due, fees.data.currency)}</strong>
            <span className="text-muted">
              {' · '}billed {money(fees.data.totals.billed)} · paid {money(fees.data.totals.paid)}
            </span>
          </p>
        ) : (
          <LoadingBlock />
        )}
      </Panel>
      <Panel title="Coming up">
        {!overview.data ? (
          <LoadingBlock />
        ) : overview.data.events.length === 0 ? (
          <p className="text-sm text-muted">Nothing on the school calendar.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {overview.data.events.map((e) => (
              <li key={e.id}>
                <strong>{e.startDate}</strong> · {e.title}
                {e.location && <span className="text-muted"> · {e.location}</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-sm">
          <Link className="text-primary underline" to="/timetable">
            Class timetable
          </Link>
          {' · '}
          <Link className="text-primary underline" to="/calendar">
            School calendar
          </Link>
          <span className="text-muted"> (both also work without a connection)</span>
        </p>
      </Panel>
      <Panel title="Announcements">
        <p className="text-sm">
          <Link className="text-primary underline" to="/communication">
            Read the school’s announcements
          </Link>
        </p>
        <p className="mt-1 text-xs text-muted">
          Learning resources and messages to teachers are not available yet.
        </p>
      </Panel>
    </div>
  );
}

function Profile({ profile }) {
  if (!profile) return <LoadingBlock />;
  return (
    <Panel title="Student profile">
      <Facts
        items={[
          ['Name', profile.fullName],
          ['Admission number', profile.admissionNo],
          ['Date of birth', profile.dateOfBirth],
          ['Gender', profile.gender],
          ['Admitted on', profile.admissionDate],
          ['Class', profile.className],
          ['Section', profile.sectionName],
          ['Academic year', profile.academicYear],
          [
            'Parents and guardians',
            profile.guardians.map((g) => `${g.fullName} (${g.relationship})`).join(', ') || null,
          ],
        ]}
      />
      <p className="mt-3 text-xs text-muted">
        To correct anything here, ask the school office. Contact details are not shown in the
        portal.
      </p>
    </Panel>
  );
}

const RANGES = [
  { key: '30', label: 'Last 30 days' },
  { key: '90', label: 'Last 90 days' },
  { key: '365', label: 'Last 12 months' },
];

function Attendance({ person }) {
  const [days, setDays] = useState('30');
  const data = useApi(
    `/portal/students/${person.studentId}/attendance?from=${day(-Number(days))}&to=${day(0)}`,
  );
  return (
    <>
      <FilterBar>
        <Select
          aria-label="Period"
          value={days}
          onChange={(e) => setDays(e.target.value)}
          className="w-auto!"
        >
          {RANGES.map((r) => (
            <option key={r.key} value={r.key}>
              {r.label}
            </option>
          ))}
        </Select>
      </FilterBar>
      {data.error && <ErrorState error={data.error} onRetry={data.reload} />}
      {!data.data && !data.error && <LoadingBlock />}
      {data.data && (
        <Panel title="Attendance" description={`${data.data.from} to ${data.data.to}`}>
          <AttendanceSummary data={data.data} />
          {data.data.records.length === 0 ? (
            <p className="mt-2 text-sm text-muted">No records in this period.</p>
          ) : (
            <table className="mt-3 w-full text-sm">
              <thead className="border-b border-line text-xs text-muted">
                <tr>
                  <th className="px-3 py-1.5 text-start">Date</th>
                  <th className="px-3 py-1.5 text-start">Period</th>
                  <th className="px-3 py-1.5 text-start">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/60">
                {data.data.records.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-1.5">{r.date}</td>
                    <td className="px-3 py-1.5">{r.session === 0 ? 'Day' : r.session}</td>
                    <td className="px-3 py-1.5">
                      <StatusBadge
                        tone={ATTENDANCE_TONE[r.status]}
                        label={r.status.toLowerCase()}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      )}
    </>
  );
}

function Results({ person }) {
  const id = person.studentId;
  const card = useApi(`/exams/reports/student/${id}`);
  const progress = useApi(`/exams/reports/progress/${id}`);
  const transcript = useApi(`/exams/reports/transcript/${id}`);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Only published results are shown.</p>
      {card.error ? (
        <Alert>{card.error.message}</Alert>
      ) : !card.data ? (
        <LoadingBlock />
      ) : card.data.result.subjects.every((x) => x.percent === null) ? (
        <EmptyState title="No published results yet">
          Results appear once the school publishes them.
        </EmptyState>
      ) : (
        <ReportCard card={card.data} />
      )}
      {progress.data?.terms?.length > 0 && (
        <Panel title="Progress by term">
          <ul className="space-y-1 text-sm">
            {progress.data.terms.map((t) => (
              <li key={t.termId}>
                {t.term}: {show(t.average)}
                {t.grade && ` (${t.grade.letter})`}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {transcript.data?.years?.length > 0 && (
        <Panel title="Transcript">
          {transcript.data.years.map((y) => (
            <div key={y.year} className="mb-3 text-sm">
              <h3 className="font-semibold">
                {y.year} · {y.class} · average {show(y.average)} {y.grade && `(${y.grade})`}
              </h3>
              <ul>
                {y.subjects.map((s) => (
                  <li key={s.name}>
                    {s.name}: {s.percent} {s.grade && `(${s.grade})`}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Panel>
      )}
      <button
        type="button"
        className="text-sm text-primary underline print:hidden"
        onClick={() => window.print()}
      >
        Print
      </button>
    </div>
  );
}

function Fees({ person }) {
  const { me } = useAuth();
  const statement = useApi(`/finance/students/${person.studentId}/statement`);
  const [receipt, setReceipt] = useState(null);
  return (
    <>
      {statement.error && <ErrorState error={statement.error} onRetry={statement.reload} />}
      {!statement.data && !statement.error && <LoadingBlock />}
      {statement.data && <StatementPanel statement={statement.data} onReceipt={setReceipt} />}
      <Receipt
        payment={receipt}
        schoolName={me.activeSchool?.name}
        onClose={() => setReceipt(null)}
      />
    </>
  );
}

const TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'profile', label: 'Profile' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'results', label: 'Results' },
  { key: 'fees', label: 'Fees' },
];

/** The student portal and parent portal: one page, the people the signed-in user may see. */
export function PortalPage() {
  const people = useApi('/portal/people');
  const [chosen, setChosen] = useState('');
  const [tab, setTab] = useState('overview');
  const person = people.data?.find((p) => p.studentId === chosen) ?? people.data?.[0];
  const loaded = useApi(person ? `/portal/students/${person.studentId}/profile` : null);
  const profile = loaded.data?.studentId === person?.studentId ? loaded.data : null;
  const isParent = people.data?.some((p) => p.kind === 'CHILD');

  return (
    <>
      <PageHeader
        title={person?.kind === 'SELF' ? 'My portal' : 'Family portal'}
        description="Shows only your own record, or your children whose link the school has verified. Nothing here is saved on this device."
      />
      {people.loading && !people.data && <LoadingBlock />}
      {people.error && <ErrorState error={people.error} onRetry={people.reload} />}
      {people.data?.length === 0 && (
        <EmptyState title="Nothing to show yet">
          The school has not linked your account to a student. Ask the school office.
        </EmptyState>
      )}
      {person && (
        <>
          {isParent && (
            <FilterBar>
              <Select
                aria-label="Child"
                value={person.studentId}
                onChange={(e) => setChosen(e.target.value)}
                className="w-auto!"
              >
                {people.data.map((p) => (
                  <option key={p.studentId} value={p.studentId}>
                    {p.fullName}
                  </option>
                ))}
              </Select>
            </FilterBar>
          )}
          <div
            role="tablist"
            className="mb-3 flex flex-wrap gap-1 border-b border-line print:hidden"
          >
            {TABS.map((t) => (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={tab === t.key}
                onClick={() => setTab(t.key)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
                  tab === t.key ? 'border-primary text-primary' : 'border-transparent text-muted'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
          {/* Keyed by student: switching child never shows the previous child's data. */}
          <div key={`${person.studentId}-${tab}`}>
            {tab === 'overview' && <Overview person={person} />}
            {tab === 'profile' && <Profile profile={profile} />}
            {tab === 'attendance' && <Attendance person={person} />}
            {tab === 'results' && <Results person={person} />}
            {tab === 'fees' && <Fees person={person} />}
          </div>
        </>
      )}
    </>
  );
}
