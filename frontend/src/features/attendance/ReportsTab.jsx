import { useState } from 'react';
import { Link } from 'react-router';
import { Download, Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { Checkbox, Input, Select } from '../../components/ui/Field.jsx';
import { FilterBar, Panel, PrintLayout, StatCard } from '../../components/ui/Panel.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api, apiDownload } from '../../services/apiClient.js';
import { useApi } from '../../hooks/useApi.js';
import { qs } from '../students/common.js';
import { percent, period, today } from './common.js';

const countColumns = [
  ['PRESENT', 'Present'],
  ['ABSENT', 'Absent'],
  ['LATE', 'Late'],
  ['EXCUSED', 'Excused'],
].map(([key, header]) => ({ key, header, cell: (r) => r.counts[key] ?? 0 }));

export function ReportsTab({ setup }) {
  const { me } = useAuth();
  const can = (p) => me.permissions.includes(p);
  const all = can('attendance.review');
  const [classId, setClassId] = useState('');
  const [kind, setKind] = useState('month');
  const [day, setDay] = useState(today);
  const [lowOnly, setLowOnly] = useState(false);
  const [message, setMessage] = useState({ kind: 'success', text: '' });
  // Without school-wide review, a report is always about one of the user's classes.
  const selected = classId || (all ? '' : (setup.classes[0]?.id ?? ''));
  const range = period(kind, day, setup.weekStartsOn);
  const path =
    all || selected ? `/attendance/reports/summary${qs({ ...range, classId: selected })}` : null;
  const state = useApi(path);

  async function notify() {
    setMessage({ kind: 'success', text: '' });
    try {
      const { data } = await api('/attendance/notifications', {
        method: 'POST',
        body: { date: day },
      });
      setMessage({
        kind: 'success',
        text: `Messages sent: ${data.sent}. Not sendable: ${data.skipped}. Failed: ${data.failed}.`,
      });
    } catch (err) {
      setMessage({ kind: 'error', text: err.message });
    }
  }

  return (
    <>
      <FilterBar>
        <Select
          aria-label="Report period"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
          className="!w-36"
        >
          <option value="day">Daily</option>
          <option value="week">Weekly</option>
          <option value="month">Monthly</option>
        </Select>
        <Input
          type="date"
          aria-label="Report date"
          value={day}
          onChange={(e) => e.target.value && setDay(e.target.value)}
          className="!w-44"
        />
        <Select
          aria-label="Report class"
          value={selected}
          onChange={(e) => setClassId(e.target.value)}
          className="!w-48"
        >
          {all && <option value="">All classes</option>}
          {setup.classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Checkbox
          label="Only low attendance"
          checked={lowOnly}
          onChange={(e) => setLowOnly(e.target.checked)}
        />
        {can('reports.export') && path && (
          <Button
            size="sm"
            variant="secondary"
            icon={Download}
            onClick={() =>
              apiDownload(`${path}&format=xlsx`, `attendance-${range.from}.xlsx`).catch((err) =>
                setMessage({ kind: 'error', text: err.message }),
              )
            }
          >
            Excel
          </Button>
        )}
        <Button size="sm" variant="secondary" icon={Printer} onClick={() => window.print()}>
          Print
        </Button>
        {all && kind === 'day' && (
          <Button size="sm" onClick={notify}>
            Notify parents
          </Button>
        )}
      </FilterBar>
      {message.text && (
        <div className="mb-3">
          <Alert kind={message.kind}>{message.text}</Alert>
        </div>
      )}
      <AsyncContent state={state}>
        {(r) =>
          r && (
            <PrintLayout
              title={`Attendance ${r.from} to ${r.to}`}
              schoolName={me.activeSchool?.name}
            >
              <div className="mb-4 grid gap-3 sm:grid-cols-4">
                <StatCard
                  label="Attendance"
                  value={percent(r.rate)}
                  hint={`${r.from} to ${r.to}`}
                />
                <StatCard label="Marks recorded" value={r.marked} />
                <StatCard label="Absences" value={r.totals.ABSENT ?? 0} tone="danger" />
                <StatCard label="Late arrivals" value={r.totals.LATE ?? 0} tone="warning" />
              </div>
              <p className="mb-3 text-xs text-muted">
                Late {r.rules.lateCountsAsPresent ? 'counts' : 'does not count'} as attended.
                Excused is{' '}
                {
                  {
                    EXCLUDE: 'left out of the percentage',
                    PRESENT: 'counted as attended',
                    ABSENT: 'counted as absent',
                  }[r.rules.excusedRule]
                }
                . Low attendance means below {r.rules.lowThreshold}%.
                {r.awaitingApproval > 0 && ` ${r.awaitingApproval} mark(s) await approval.`}
              </p>
              <Panel title="By student" bodyClassName="p-0">
                <DataTable
                  caption="Attendance by student"
                  rows={r.students
                    .filter((s) => !lowOnly || s.belowThreshold)
                    .map((s) => ({ ...s, id: s.studentId }))}
                  columns={[
                    {
                      key: 'name',
                      header: 'Student',
                      cell: (s) => (
                        <Link className="text-primary hover:underline" to={`/students/${s.id}`}>
                          {s.fullName}
                        </Link>
                      ),
                    },
                    { key: 'class', header: 'Class', hideBelow: 'md', cell: (s) => s.className },
                    ...countColumns,
                    {
                      key: 'rate',
                      header: 'Attendance',
                      cell: (s) =>
                        s.belowThreshold ? (
                          <StatusBadge tone="danger" label={percent(s.rate)} />
                        ) : (
                          percent(s.rate)
                        ),
                    },
                  ]}
                  empty={<p className="p-4 text-sm text-muted">No students to show.</p>}
                />
              </Panel>
              {r.days.length > 1 && (
                <Panel title="By day" className="mt-4" bodyClassName="p-0">
                  <DataTable
                    caption="Attendance by day"
                    rows={r.days.map((d) => ({ ...d, id: d.date }))}
                    columns={[
                      { key: 'date', header: 'Date', cell: (d) => d.date },
                      ...countColumns,
                      { key: 'rate', header: 'Attendance', cell: (d) => percent(d.rate) },
                    ]}
                  />
                </Panel>
              )}
            </PrintLayout>
          )
        }
      </AsyncContent>
    </>
  );
}
