import { useState } from 'react';
import { CalendarPlus, Plus } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { ConfirmDialog } from '../../components/ui/Dialog.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { EntityDialog } from './forms.jsx';
import { KIND_LABEL, YEAR_BADGE, fmtDay, patch, post } from './common.js';
import { ACTIONS_HEADER, Actions, ArchiveDialog } from './shared.jsx';

const YEAR_FIELDS = [
  { name: 'name', label: 'Name', required: true, maxLength: 100, hint: 'For example 2026/27' },
  { name: 'startDate', label: 'Starts', type: 'date', required: true },
  { name: 'endDate', label: 'Ends', type: 'date', required: true },
];

const PERIOD_FIELDS = [
  { name: 'name', label: 'Name', required: true, maxLength: 100 },
  {
    name: 'kind',
    label: 'Type',
    type: 'select',
    required: true,
    default: 'TERM',
    options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })),
  },
  { name: 'startDate', label: 'Starts', type: 'date', required: true },
  { name: 'endDate', label: 'Ends', type: 'date', required: true },
];

const ROLLOVER_FIELDS = [
  ...YEAR_FIELDS,
  {
    name: 'copyClasses',
    label: 'Copy classes',
    type: 'checkbox',
    default: true,
    hint: 'With their sections, subjects and teachers who are still active.',
  },
  {
    name: 'copyTerms',
    label: 'Copy the calendar',
    type: 'checkbox',
    hint: 'Dates move by the distance between the two start dates.',
  },
];

export function YearsTab({ ctx }) {
  const { data, year, canYears, canYearData } = ctx;
  const [dialog, setDialog] = useState(null); // { kind, row }
  const [confirm, setConfirm] = useState(null); // { kind: 'activate' | 'close', row }
  const [archive, setArchive] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const hasActive = data.years.some((y) => y.status === 'ACTIVE');

  const yearColumns = [
    {
      key: 'name',
      header: 'Academic year',
      cell: (y) => <span className="font-medium">{y.name}</span>,
    },
    { key: 'dates', header: 'Dates', cell: (y) => `${fmtDay(y.startDate)} – ${fmtDay(y.endDate)}` },
    {
      key: 'status',
      header: 'Status',
      cell: (y) => (
        <StatusBadge tone={YEAR_BADGE[y.status].tone} label={YEAR_BADGE[y.status].label} />
      ),
    },
    ...(canYears
      ? [
          {
            key: 'actions',
            header: ACTIONS_HEADER,
            cell: (y) => (
              <Actions>
                {y.status !== 'CLOSED' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setDialog({ kind: 'edit', row: y })}
                  >
                    Edit
                  </Button>
                )}
                {y.status === 'PLANNED' && !hasActive && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirm({ kind: 'activate', row: y })}
                  >
                    Activate
                  </Button>
                )}
                {y.status === 'ACTIVE' && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setConfirm({ kind: 'close', row: y })}
                  >
                    Close year
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDialog({ kind: 'rollover', row: y })}
                >
                  Roll over
                </Button>
              </Actions>
            ),
          },
        ]
      : []),
  ];

  const periodColumns = [
    { key: 'name', header: 'Period', cell: (t) => <span className="font-medium">{t.name}</span> },
    { key: 'kind', header: 'Type', cell: (t) => KIND_LABEL[t.kind] },
    { key: 'dates', header: 'Dates', cell: (t) => `${fmtDay(t.startDate)} – ${fmtDay(t.endDate)}` },
    ...(canYearData
      ? [
          {
            key: 'actions',
            header: ACTIONS_HEADER,
            cell: (t) => (
              <Actions>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setDialog({ kind: 'period', row: t })}
                >
                  Edit
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setArchive(t)}>
                  Archive
                </Button>
              </Actions>
            ),
          },
        ]
      : []),
  ];

  async function runConfirm() {
    setBusy(true);
    setError('');
    try {
      const { kind, row } = confirm;
      await post(`/years/${row.id}/${kind}`, { version: row.version });
      setConfirm(null);
      ctx.done(
        kind === 'activate'
          ? `${row.name} is now the active academic year.`
          : `${row.name} is closed.`,
      );
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const closing = confirm?.kind === 'close';
  return (
    <div className="space-y-4">
      <Panel
        title="Academic years"
        description="One year is active at a time. A closed year can be viewed but never changed."
        bodyClassName="p-0"
        actions={
          canYears && (
            <Button size="sm" icon={Plus} onClick={() => setDialog({ kind: 'new' })}>
              New academic year
            </Button>
          )
        }
      >
        <DataTable
          caption="Academic years"
          columns={yearColumns}
          rows={data.years}
          empty="No academic years yet."
        />
      </Panel>

      <Panel
        title={year ? `Calendar – ${year.name}` : 'Calendar'}
        description="Terms, semesters, examination periods and holidays of the selected year."
        bodyClassName="p-0"
        actions={
          canYearData && (
            <Button size="sm" icon={CalendarPlus} onClick={() => setDialog({ kind: 'period' })}>
              Add period
            </Button>
          )
        }
      >
        <DataTable
          caption="Calendar"
          columns={periodColumns}
          rows={data.terms}
          empty="No periods defined for this year."
        />
      </Panel>

      <EntityDialog
        open={dialog?.kind === 'new'}
        title="New academic year"
        description="Years of one school cannot overlap."
        fields={YEAR_FIELDS}
        submitLabel="Create year"
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await post('/years', b);
          ctx.done('Academic year created.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'edit'}
        title="Edit academic year"
        fields={YEAR_FIELDS}
        initial={dialog?.row}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await patch(`/years/${dialog.row.id}`, { ...b, version: dialog.row.version });
          ctx.done('Academic year updated.');
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'rollover'}
        title={`Roll over ${dialog?.row?.name ?? ''}`}
        description="Creates the next year as planned. The original year is not changed."
        fields={ROLLOVER_FIELDS}
        submitLabel="Create next year"
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          const res = await post(`/years/${dialog.row.id}/rollover`, b);
          const c = res.data.copied;
          ctx.done(
            `${b.name} created: ${c.classes} class(es), ${c.sections} section(s), ${c.periods} period(s) copied.`,
          );
        }}
      />
      <EntityDialog
        open={dialog?.kind === 'period'}
        title={dialog?.row ? 'Edit period' : 'Add period'}
        description={
          year
            ? `Must lie inside ${year.name} (${fmtDay(year.startDate)} – ${fmtDay(year.endDate)}).`
            : undefined
        }
        fields={PERIOD_FIELDS}
        initial={dialog?.row}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          if (dialog.row)
            await patch(`/terms/${dialog.row.id}`, { ...b, version: dialog.row.version });
          else await post('/terms', { ...b, academicYearId: year.id });
          ctx.done('Calendar saved.');
        }}
      />
      <ConfirmDialog
        open={Boolean(confirm)}
        busy={busy}
        error={error}
        danger={closing}
        title={closing ? 'Close academic year' : 'Activate academic year'}
        confirmLabel={closing ? 'Close year' : 'Activate'}
        onCancel={() => {
          setConfirm(null);
          setError('');
        }}
        onConfirm={runConfirm}
      >
        {closing ? (
          <>
            Close <strong>{confirm?.row.name}</strong>? Its classes, subjects, teachers and calendar
            become read-only and cannot be reopened.
          </>
        ) : (
          <>
            Make <strong>{confirm?.row.name}</strong> the active academic year?
          </>
        )}
      </ConfirmDialog>
      <ArchiveDialog
        target={archive}
        noun="period"
        path="terms"
        ctx={ctx}
        onClose={() => setArchive(null)}
      />
    </div>
  );
}
