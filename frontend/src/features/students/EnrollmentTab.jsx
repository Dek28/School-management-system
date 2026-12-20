import { useState } from 'react';
import { ArrowRightLeft, GraduationCap, Repeat, TrendingUp } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { ENTRY_LABEL, OUTCOME_LABEL, fmtDay } from './common.js';
import { PlacementDialog } from './PlacementDialog.jsx';

export function EnrollmentTab({ ctx }) {
  const { student, history, years, canEnroll, reload } = ctx;
  const [mode, setMode] = useState(null);
  const placement = student.placement;
  const active = student.status === 'ACTIVE' && !student.archivedAt;

  const columns = [
    { key: 'year', header: 'Academic year', cell: (e) => e.academicYear },
    {
      key: 'class',
      header: 'Class',
      cell: (e) => (
        <span className="font-medium">
          {e.className}
          {e.sectionName ? ` (${e.sectionName})` : ''}
        </span>
      ),
    },
    { key: 'entry', header: 'Started as', hideBelow: 'md', cell: (e) => ENTRY_LABEL[e.entryType] },
    { key: 'from', header: 'From', hideBelow: 'sm', cell: (e) => fmtDay(e.startDate) },
    {
      key: 'to',
      header: 'To',
      hideBelow: 'sm',
      cell: (e) => (e.endDate ? fmtDay(e.endDate) : '—'),
    },
    {
      key: 'outcome',
      header: 'Result',
      cell: (e) =>
        e.endDate ? OUTCOME_LABEL[e.outcome] : <StatusBadge tone="success" label="Current" />,
    },
  ];

  return (
    <div className="space-y-4">
      <Panel
        title="Current placement"
        description="Moving a student ends this record and opens a new one; earlier records are never changed."
        actions={
          canEnroll &&
          active && (
            <>
              {placement ? (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={TrendingUp}
                    onClick={() => setMode('PROMOTE')}
                  >
                    Promote
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={Repeat}
                    onClick={() => setMode('REPEAT')}
                  >
                    Repeat grade
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={ArrowRightLeft}
                    onClick={() => setMode('TRANSFER_CLASS')}
                  >
                    Change class
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setMode('SECTION')}>
                    Change section
                  </Button>
                </>
              ) : (
                <Button size="sm" icon={GraduationCap} onClick={() => setMode('ENROL')}>
                  Enrol in a class
                </Button>
              )}
            </>
          )
        }
      >
        {placement ? (
          <p className="text-sm">
            <span className="font-medium">{placement.className}</span>
            {placement.sectionName ? ` · section ${placement.sectionName}` : ''} ·{' '}
            {placement.academicYear}
            <span className="text-muted"> · since {fmtDay(placement.since)}</span>
          </p>
        ) : (
          <p className="text-sm text-muted">
            {active ? 'Not placed in a class.' : 'This student is not currently enrolled.'}
          </p>
        )}
      </Panel>

      <Panel title="Enrollment history" bodyClassName="p-0">
        <DataTable
          caption="Enrollment history"
          columns={columns}
          rows={history}
          empty={<p className="px-4 py-6 text-center text-sm text-muted">No enrollments yet.</p>}
        />
      </Panel>

      <PlacementDialog
        open={Boolean(mode)}
        mode={mode}
        student={student}
        years={years}
        current={placement}
        onClose={() => setMode(null)}
        onDone={() => reload('Enrollment saved.')}
      />
    </div>
  );
}
