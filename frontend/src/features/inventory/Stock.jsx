import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { localToday, Table, useAction } from '../finance/common.jsx';
import { MiniForm, useLookups } from '../hr/shared.jsx';

const post = (path, body) => api(path, { method: 'POST', body });
const options = (rows, label = (r) => r.name) =>
  (rows ?? []).map((r) => ({ value: r.id, label: label(r) }));
/** Empty form fields are left out rather than sent as empty text. */
const filled = (v) => Object.fromEntries(Object.entries(v).filter(([, x]) => x !== ''));

export function Stock() {
  const { me } = useAuth();
  const can = (p) => me.permissions.includes(p);
  const items = useApi('/inventory/items');
  const held = useApi('/inventory/movements?status=HELD');
  const history = useApi('/inventory/movements?status=POSTED');
  const suppliers = useApi('/inventory/suppliers');
  const people = useLookups(can('inventory.manage') ? '/inventory/lookups' : null);
  const action = useAction(items.reload, held.reload, history.reload);
  const reload = () => {
    items.reload();
    held.reload();
    history.reload();
  };
  const itemOptions = options(items.data, (i) => `${i.name} (${i.onHand} ${i.unit})`);
  const low = (items.data ?? []).filter((i) => i.low);
  const decide = (m, decision) =>
    action
      .run(`/inventory/movements/${m.id}/decide`, {
        method: 'POST',
        body: { version: m.version, decision },
      })
      .catch(() => {});
  const move = (path, extra) => async (v) => {
    const { quantity, ...rest } = filled(v);
    await post(path, { ...rest, ...extra, quantity: Number(quantity) });
    reload();
  };

  return (
    <div className="space-y-3">
      {action.error && <Alert>{action.error}</Alert>}
      {low.length > 0 && (
        <Alert>Low stock: {low.map((i) => `${i.name} (${i.onHand} ${i.unit})`).join(', ')}</Alert>
      )}
      {(held.data ?? []).length > 0 && (
        <Panel title="Offline entries waiting for review" bodyClassName="p-0">
          <Table
            head={[{ label: 'Item' }, { label: 'Quantity' }, { label: 'Why' }, { label: '' }]}
            rows={held.data.map((m) => ({
              key: m.id,
              cells: [
                m.item,
                m.quantity,
                m.holdReason,
                can('inventory.adjust') && (
                  <span key="a" className="flex gap-2">
                    <Button size="sm" onClick={() => decide(m, 'POST')}>
                      Apply
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => decide(m, 'REJECT')}>
                      Reject
                    </Button>
                  </span>
                ),
              ],
            }))}
          />
        </Panel>
      )}
      <Panel title="Stock" bodyClassName="p-0">
        <Table
          empty="No items yet."
          head={[
            { label: 'Code' },
            { label: 'Item' },
            { label: 'In stock', end: true },
            { label: 'Minimum', end: true },
            { label: '' },
          ]}
          rows={(items.data ?? []).map((i) => ({
            key: i.id,
            cells: [
              i.code,
              i.name,
              `${i.onHand} ${i.unit}`,
              i.minStock,
              i.low && <StatusBadge key="l" tone="warning" label="Low" />,
            ],
          }))}
        />
      </Panel>
      {can('inventory.manage') && (
        <>
          <Panel title="Receive goods">
            <MiniForm
              fields={[
                { name: 'itemId', label: 'Item received', options: itemOptions },
                { name: 'quantity', label: 'Quantity received', type: 'number' },
                { name: 'supplierId', label: 'Supplier', options: options(suppliers.data) },
                { name: 'unitCost', label: 'Unit cost (optional)' },
                { name: 'reference', label: 'Delivery note (optional)' },
              ]}
              submit="Record receipt"
              onSubmit={move('/inventory/receipts')}
            />
          </Panel>
          <Panel title="Issue goods">
            <MiniForm
              fields={[
                { name: 'itemId', label: 'Item issued', options: itemOptions },
                { name: 'quantity', label: 'Quantity issued', type: 'number' },
                {
                  name: 'departmentId',
                  label: 'To department',
                  options: people.departments,
                },
                { name: 'staffId', label: 'Received by', options: people.staff },
                { name: 'reference', label: 'Note (optional)' },
              ]}
              submit="Record issue"
              onSubmit={move('/inventory/issues')}
            />
          </Panel>
        </>
      )}
      {can('inventory.adjust') && (
        <Panel title="Stock take" description="Enter what you counted; the difference is recorded.">
          <MiniForm
            fields={[
              { name: 'itemId', label: 'Item counted', options: itemOptions },
              { name: 'counted', label: 'Counted', type: 'number' },
              { name: 'reason', label: 'Reason' },
            ]}
            submit="Correct stock"
            onSubmit={async (v) => {
              const item = items.data.find((i) => i.id === v.itemId);
              await post('/inventory/adjustments', {
                itemId: v.itemId,
                counted: v.counted === '' ? undefined : Number(v.counted),
                reason: v.reason,
                version: item?.version,
              });
              reload();
            }}
          />
        </Panel>
      )}
      <Panel title="History" bodyClassName="p-0">
        <Table
          head={[
            { label: 'Date' },
            { label: 'Item' },
            { label: 'What' },
            { label: 'Quantity', end: true },
            { label: 'Details' },
          ]}
          rows={(history.data ?? []).map((m) => ({
            key: m.id,
            cells: [
              m.onDate,
              m.item,
              m.kind.toLowerCase(),
              m.quantity > 0 ? `+${m.quantity}` : m.quantity,
              [m.supplier, m.department, m.staffName, m.reference, m.reason]
                .filter(Boolean)
                .join(' · ') || '—',
            ],
          }))}
        />
      </Panel>
    </div>
  );
}

export function StockSetup() {
  const categories = useApi('/inventory/categories');
  const suppliers = useApi('/inventory/suppliers');
  return (
    <div className="space-y-3">
      <Panel title="New item">
        <MiniForm
          fields={[
            { name: 'code', label: 'Item code' },
            { name: 'name', label: 'Item name' },
            { name: 'unit', label: 'Unit (box, piece…)' },
            { name: 'minStock', label: 'Warn at or below', type: 'number', initial: '0' },
            { name: 'categoryId', label: 'Category', options: options(categories.data) },
          ]}
          submit="Add item"
          onSubmit={async (v) => {
            await post('/inventory/items', { ...filled(v), minStock: Number(v.minStock || 0) });
          }}
        />
      </Panel>
      <Panel title="Categories">
        <p className="mb-2 text-sm">
          {(categories.data ?? []).map((c) => c.name).join(', ') || 'None yet.'}
        </p>
        <MiniForm
          fields={[{ name: 'name', label: 'Category name' }]}
          submit="Add category"
          onSubmit={async (v) => {
            await post('/inventory/categories', v);
            categories.reload();
          }}
        />
      </Panel>
      <Panel title="Suppliers">
        <Table
          head={[{ label: 'Name' }, { label: 'Phone' }, { label: 'E-mail' }]}
          rows={(suppliers.data ?? []).map((s) => ({
            key: s.id,
            cells: [s.name, s.phone ?? '—', s.email ?? '—'],
          }))}
        />
        <MiniForm
          fields={[
            { name: 'name', label: 'Supplier name' },
            { name: 'phone', label: 'Phone' },
            { name: 'email', label: 'E-mail' },
          ]}
          submit="Add supplier"
          onSubmit={async (v) => {
            await post('/inventory/suppliers', v);
            suppliers.reload();
          }}
        />
      </Panel>
    </div>
  );
}

export function StockReport() {
  const [range, setRange] = useState({
    from: `${localToday().slice(0, 7)}-01`,
    to: localToday(),
  });
  const report = useApi(`/inventory/report?from=${range.from}&to=${range.to}`);
  return (
    <div className="space-y-3">
      <Panel title="Period">
        <MiniForm
          fields={[
            { name: 'from', label: 'From', type: 'date', initial: range.from },
            { name: 'to', label: 'To', type: 'date', initial: range.to },
          ]}
          submit="Show"
          onSubmit={async (v) => setRange(v)}
        />
      </Panel>
      <Panel title="Movement by item" bodyClassName="p-0">
        <Table
          head={[
            { label: 'Item' },
            { label: 'Received', end: true },
            { label: 'Issued', end: true },
            { label: 'Corrected', end: true },
            { label: 'In stock now', end: true },
          ]}
          rows={(report.data?.items ?? []).map((i) => ({
            key: i.id,
            cells: [i.name, i.received, i.issued, i.adjusted, i.onHand],
          }))}
        />
      </Panel>
      <Panel title="Issued by department" bodyClassName="p-0">
        <Table
          head={[{ label: 'Department' }, { label: 'Item' }, { label: 'Quantity', end: true }]}
          rows={(report.data?.issuedByDepartment ?? []).map((r) => ({
            key: `${r.department}-${r.item}`,
            cells: [r.department, r.item, r.quantity],
          }))}
        />
      </Panel>
    </div>
  );
}
