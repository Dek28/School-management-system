import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Dialog } from '../../components/ui/Dialog.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { FilterBar, Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { EntityDialog } from '../academics/forms.jsx';
import {
  INVOICE_STATE,
  LinkButton,
  StudentPicker,
  Table,
  money,
  title,
  useAction,
  useStudents,
} from './common.jsx';

export function InvoicesTab({ setup, academics }) {
  const { me } = useAuth();
  const manage = me.permissions.includes('finance.manage');
  const students = useStudents();
  const [state, setState] = useState('');
  const [studentId, setStudentId] = useState('');
  const [openId, setOpenId] = useState(null);
  const [dialog, setDialog] = useState(null);
  const [result, setResult] = useState(null);
  const query = new URLSearchParams({
    ...(state && { state }),
    ...(studentId && { studentId }),
  }).toString();
  const list = useApi(`/finance/invoices${query ? `?${query}` : ''}`);
  const detail = useApi(openId ? `/finance/invoices/${openId}` : null);
  const action = useAction(list.reload, detail.reload);
  const invoice = openId && detail.data?.id === openId ? detail.data : null;
  const categories = (setup?.categories ?? [])
    .filter((c) => !c.archived)
    .map((c) => ({ value: c.id, label: c.name }));
  const year = academics.years.find((y) => y.status === 'ACTIVE');
  const terms = academics.terms.filter((t) => t.academicYearId === year?.id);
  const classes = academics.classes.filter((c) => c.academicYearId === year?.id);
  const send = (path, body) => action.run(path, { method: 'POST', body });
  const fee = {
    name: 'feeCategoryId',
    label: 'Fee',
    type: 'select',
    required: true,
    emptyLabel: 'Choose',
    options: categories,
  };

  async function preview(values) {
    const body = { academicYearId: year.id, termId: null, classId: null, ...values };
    const data = await send('/finance/invoices/generate', { ...body, preview: true });
    setResult({ ...data, body });
  }
  async function generate() {
    const data = await send('/finance/invoices/generate', result.body);
    setResult({ ...data, body: result.body });
  }

  return (
    <div className="space-y-3">
      <FilterBar>
        <Select
          aria-label="Filter by state"
          className="w-auto!"
          value={state}
          onChange={(e) => setState(e.target.value)}
        >
          <option value="">All invoices</option>
          <option value="OPEN">Still to pay</option>
          <option value="OVERDUE">Overdue</option>
          <option value="PAID">Paid</option>
          <option value="CANCELLED">Cancelled</option>
        </Select>
        {manage && (
          <>
            <Button size="sm" onClick={() => setDialog('generate')} disabled={!year}>
              Raise invoices
            </Button>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => setDialog('single')}
              disabled={!year}
            >
              One invoice
            </Button>
          </>
        )}
      </FilterBar>
      <StudentPicker students={students} value={studentId} onChange={setStudentId} />
      <Alert>{action.error || list.error?.message}</Alert>
      {result && (
        <Panel title={result.preview ? 'Check before raising' : 'Invoices raised'}>
          <p role="status" className="text-sm">
            {result.created} invoice(s) totalling {money(result.total, result.currency)};{' '}
            {result.skipped} student(s) have nothing new to be billed.
          </p>
          <div className="mt-2 flex gap-2">
            {result.preview && result.created > 0 && (
              <Button size="sm" busy={action.busy} onClick={() => generate().catch(() => {})}>
                Raise {result.created} invoice(s)
              </Button>
            )}
            <Button size="sm" variant="secondary" onClick={() => setResult(null)}>
              Close
            </Button>
          </div>
        </Panel>
      )}
      <Panel title="Invoices" bodyClassName="p-0">
        <Table
          head={[
            { label: 'Number' },
            { label: 'Student' },
            { label: 'Due' },
            { label: 'Total', end: true },
            { label: 'Balance', end: true },
            { label: 'State' },
          ]}
          empty={list.loading ? 'Loading…' : 'No invoices.'}
          rows={(list.data ?? []).map((i) => ({
            key: i.id,
            cells: [
              <LinkButton key="n" onClick={() => setOpenId(i.id)}>
                {i.number}
              </LinkButton>,
              i.student?.name,
              i.dueDate,
              money(i.total),
              money(i.balance),
              <StatusBadge key="s" {...INVOICE_STATE[i.state]} />,
            ],
          }))}
        />
      </Panel>

      <Dialog
        open={Boolean(openId) && !dialog}
        onClose={() => setOpenId(null)}
        size="lg"
        title={invoice ? `${invoice.number} · ${invoice.student?.name}` : 'Invoice'}
        description={invoice && `Due ${invoice.dueDate}`}
      >
        {invoice && (
          <>
            <Table
              head={[{ label: 'Item' }, { label: 'Type' }, { label: 'Amount', end: true }]}
              rows={invoice.lines.map((l) => ({
                key: l.id,
                cells: [
                  l.description,
                  title(l.lineType),
                  `${l.lineType === 'FEE' ? '' : '−'}${money(l.amount)}`,
                ],
              }))}
            />
            <p className="mt-3 text-end text-sm font-semibold">
              Total {money(invoice.total, invoice.currency)} · paid {money(invoice.paid)} · to pay{' '}
              {money(invoice.balance)}
            </p>
            {invoice.cancelReason && (
              <p className="text-sm text-muted">Cancelled: {invoice.cancelReason}</p>
            )}
            {manage && invoice.state !== 'CANCELLED' && (
              <div className="mt-3 flex gap-2">
                <Button size="sm" variant="secondary" onClick={() => setDialog('line')}>
                  Add charge or reduction
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setDialog('cancel')}>
                  Cancel invoice
                </Button>
              </div>
            )}
          </>
        )}
      </Dialog>

      <EntityDialog
        open={dialog === 'generate'}
        title="Raise invoices"
        description="Each student is billed the fees set for their class that they have not been billed yet."
        submitLabel="Preview"
        fields={[
          {
            name: 'termId',
            label: 'Term',
            type: 'select',
            nullable: true,
            emptyLabel: 'Whole year and one-off fees',
            options: terms.map((t) => ({ value: t.id, label: t.name })),
          },
          {
            name: 'classId',
            label: 'Class',
            type: 'select',
            nullable: true,
            emptyLabel: 'All classes',
            options: classes.map((c) => ({ value: c.id, label: c.name })),
          },
          { name: 'dueDate', label: 'Pay by', type: 'date', required: true },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={preview}
      />
      <EntityDialog
        open={dialog === 'single'}
        title="One invoice"
        description={
          studentId
            ? students.find((s) => s.id === studentId)?.name
            : 'Choose the student above first.'
        }
        fields={[
          fee,
          { name: 'amount', label: 'Amount', required: true },
          { name: 'dueDate', label: 'Pay by', type: 'date', required: true },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async ({ dueDate, ...line }) => {
          if (!studentId) throw new Error('Choose the student first');
          await send('/finance/invoices', {
            studentId,
            academicYearId: year.id,
            dueDate,
            lines: [line],
          });
        }}
      />
      <EntityDialog
        open={dialog === 'line'}
        title="Add to the invoice"
        description="Existing lines are never changed."
        fields={[
          {
            name: 'lineType',
            label: 'Type',
            type: 'select',
            required: true,
            emptyLabel: 'Choose',
            options: ['FEE', 'DISCOUNT', 'SCHOLARSHIP', 'WAIVER'].map((v) => ({
              value: v,
              label: v === 'FEE' ? 'Extra charge' : title(v),
            })),
          },
          fee,
          { name: 'amount', label: 'Amount', required: true },
          { name: 'description', label: 'Reason', required: true, maxLength: 150 },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={(body) => send(`/finance/invoices/${openId}/lines`, body)}
      />
      <EntityDialog
        open={dialog === 'cancel'}
        title="Cancel invoice"
        submitLabel="Cancel invoice"
        fields={[{ name: 'reason', label: 'Reason', required: true, maxLength: 300 }]}
        onClose={() => setDialog(null)}
        onSubmit={(body) =>
          send(`/finance/invoices/${openId}/cancel`, { ...body, version: invoice.version })
        }
      />
    </div>
  );
}
