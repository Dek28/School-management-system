import { useState } from 'react';
import { ADJUSTMENT_KINDS, FEE_KINDS } from '@sms/shared';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { EntityDialog } from '../academics/forms.jsx';
import {
  LinkButton,
  StudentPicker,
  Table,
  money,
  title,
  useAction,
  useStudents,
} from './common.jsx';

const options = (rows) => rows.map((r) => ({ value: r.id, label: r.name }));
const choose = (name, label, opts, extra = {}) => ({
  name,
  label,
  type: 'select',
  required: true,
  emptyLabel: 'Choose',
  options: opts,
  ...extra,
});
const optional = (emptyLabel) => ({ required: false, nullable: true, emptyLabel });

export function FeesTab({ setup, reloadSetup, academics }) {
  const { me } = useAuth();
  const manage = me.permissions.includes('finance.manage');
  const students = useStudents();
  const [dialog, setDialog] = useState(null);
  const [studentId, setStudentId] = useState('');
  const year = academics.years.find((y) => y.status === 'ACTIVE');
  const structures = useApi(year ? `/finance/structures?academicYearId=${year.id}` : null);
  const adjustments = useApi('/finance/adjustments');
  const action = useAction(structures.reload, adjustments.reload, reloadSetup);
  const post = (path, body) => action.run(path, { method: 'POST', body });
  const patch = (path, body) => action.run(path, { method: 'PATCH', body }).catch(() => {});
  const categories = (setup?.categories ?? []).filter((c) => !c.archived);
  const add = (kind, label, disabled) =>
    manage && (
      <Button size="sm" onClick={() => setDialog(kind)} disabled={disabled}>
        {label}
      </Button>
    );
  const remove = (label, onClick) =>
    manage && (
      <LinkButton danger onClick={onClick}>
        {label}
      </LinkButton>
    );

  return (
    <div className="space-y-3">
      <Alert>{action.error}</Alert>
      <Panel title="Fee categories" actions={add('category', 'Add category')} bodyClassName="p-0">
        <Table
          head={[{ label: 'Name' }, { label: 'Kind' }, { label: 'Actions' }]}
          rows={categories.map((c) => ({
            key: c.id,
            cells: [
              c.name,
              title(c.kind),
              remove('Archive', () =>
                patch(`/finance/categories/${c.id}`, { version: c.version, archived: true }),
              ),
            ],
          }))}
        />
      </Panel>
      <Panel
        title={`Fees${year ? ` for ${year.name}` : ''}`}
        description="A class price wins over a grade price, which wins over the school-wide price."
        actions={add('structure', 'Set a fee', !year || !categories.length)}
        bodyClassName="p-0"
      >
        <Table
          head={[
            { label: 'Fee' },
            { label: 'For' },
            { label: 'Term' },
            { label: 'Amount', end: true },
            { label: 'Actions' },
          ]}
          rows={(structures.data ?? [])
            .filter((s) => !s.archived)
            .map((s) => ({
              key: s.id,
              cells: [
                s.category,
                s.target,
                s.term ?? 'Whole year / one-off',
                money(s.amount, setup?.currency),
                remove('Remove', () =>
                  patch(`/finance/structures/${s.id}`, { version: s.version, archived: true }),
                ),
              ],
            }))}
        />
      </Panel>
      <Panel
        title="Discounts, scholarships, waivers and extra charges"
        description="Applied when the next invoices are raised."
        actions={add('adjustment', 'Add for a student', !year)}
        bodyClassName="p-0"
      >
        {manage && (
          <div className="border-b border-line p-4">
            <StudentPicker students={students} value={studentId} onChange={setStudentId} />
          </div>
        )}
        <Table
          head={[
            { label: 'Student' },
            { label: 'Type' },
            { label: 'Value', end: true },
            { label: 'Reason' },
            { label: 'Actions' },
          ]}
          rows={(adjustments.data ?? [])
            .filter((a) => !a.ended)
            .map((a) => ({
              key: a.id,
              cells: [
                a.student?.name,
                `${title(a.kind)}${a.category ? ` · ${a.category}` : ''}`,
                a.method === 'PERCENT' ? `${a.value}%` : money(a.value),
                a.reason,
                remove('End', () =>
                  post(`/finance/adjustments/${a.id}/end`, { version: a.version }).catch(() => {}),
                ),
              ],
            }))}
        />
      </Panel>

      <EntityDialog
        open={dialog === 'category'}
        title="Fee category"
        fields={[
          { name: 'name', label: 'Name', required: true, maxLength: 80 },
          choose(
            'kind',
            'Kind',
            FEE_KINDS.map((k) => ({ value: k, label: title(k) })),
          ),
        ]}
        onClose={() => setDialog(null)}
        onSubmit={(body) => post('/finance/categories', body)}
      />
      <EntityDialog
        open={dialog === 'structure'}
        title="Set a fee"
        description="Leave grade and class empty to charge every student."
        fields={[
          choose('feeCategoryId', 'Fee', options(categories)),
          choose(
            'termId',
            'Term',
            options(academics.terms.filter((t) => t.academicYearId === year?.id)),
            optional('Whole year / one-off'),
          ),
          choose('gradeLevelId', 'Grade level', options(academics.grades), optional('Any')),
          choose(
            'classId',
            'Class',
            options(academics.classes.filter((c) => c.academicYearId === year?.id)),
            optional('Any'),
          ),
          { name: 'amount', label: `Amount (${setup?.currency ?? ''})`, required: true },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={(body) => post('/finance/structures', { academicYearId: year.id, ...body })}
      />
      <EntityDialog
        open={dialog === 'adjustment'}
        title="Adjust a student’s fees"
        description={
          studentId
            ? students.find((s) => s.id === studentId)?.name
            : 'Choose the student in this section first.'
        }
        fields={[
          choose(
            'kind',
            'Type',
            ADJUSTMENT_KINDS.map((k) => ({ value: k, label: title(k) })),
          ),
          choose('feeCategoryId', 'Fee', options(categories), optional('All fees')),
          choose(
            'method',
            'Given as',
            [
              { value: 'PERCENT', label: 'Percentage' },
              { value: 'AMOUNT', label: 'Fixed amount' },
            ],
            { emptyLabel: undefined, default: 'PERCENT' },
          ),
          { name: 'value', label: 'Value', required: true },
          { name: 'reason', label: 'Reason', required: true, maxLength: 300 },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async (body) => {
          if (!studentId) throw new Error('Choose the student first');
          await post('/finance/adjustments', { studentId, academicYearId: year.id, ...body });
        }}
      />
    </div>
  );
}
