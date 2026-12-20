import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { localToday, Table, title } from '../finance/common.jsx';
import { MiniForm, useLookups } from '../hr/shared.jsx';

const post = (path, body) => api(path, { method: 'POST', body });
const options = (rows) => (rows ?? []).map((r) => ({ value: r.id, label: r.name }));
const words = (values) => values.map((v) => ({ value: v, label: title(v) }));
const CONDITIONS = words(['NEW', 'GOOD', 'FAIR', 'POOR', 'BROKEN']);
const STATE = {
  IN_USE: { tone: 'success', label: 'In use' },
  MAINTENANCE: { tone: 'warning', label: 'In maintenance' },
  DISPOSED: { tone: 'neutral', label: 'Disposed' },
};
const describe = (e) => {
  const d = e.details;
  const place = (p) => [p.location, p.department, p.custodian].filter(Boolean).join(', ') || '—';
  if (e.kind === 'TRANSFER') return `${place(d.from)} → ${place(d.to)}`;
  if (e.kind === 'CONDITION') return `${title(d.from)} → ${title(d.to)}`;
  if (e.kind === 'DISPOSAL') return `${title(d.method)}: ${d.reason}`;
  return d.note ?? title(d.condition ?? '');
};

function Asset({ asset, departments, staff, onChanged }) {
  const { me } = useAuth();
  const can = (p) => me.permissions.includes(p);
  const history = useApi(`/assets/${asset.id}/history`);
  const act = (path, build) => async (v) => {
    await post(`/assets/${asset.id}/${path}`, { version: asset.version, ...build(v) });
    history.reload();
    onChanged();
  };
  const live = asset.status !== 'DISPOSED';
  return (
    <Panel title={`${asset.assetNo} · ${asset.name}`}>
      <div className="space-y-4">
        {live && can('assets.manage') && (
          <>
            <MiniForm
              fields={[
                { name: 'location', label: 'New location', initial: asset.location ?? '' },
                {
                  name: 'departmentId',
                  label: 'Department',
                  options: departments,
                  initial: asset.departmentId ?? '',
                },
                {
                  name: 'custodianId',
                  label: 'Responsible person',
                  options: staff,
                  initial: asset.custodianId ?? '',
                },
              ]}
              submit="Transfer"
              onSubmit={act('transfer', (v) => ({
                location: v.location,
                departmentId: v.departmentId || null,
                custodianId: v.custodianId || null,
              }))}
            />
            <MiniForm
              fields={[
                { name: 'condition', label: 'Condition now', options: CONDITIONS },
                { name: 'note', label: 'Condition note' },
              ]}
              submit="Save condition"
              onSubmit={act('condition', (v) => v)}
            />
            <MiniForm
              fields={[
                { name: 'note', label: 'Maintenance note' },
                { name: 'cost', label: 'Cost (optional)' },
              ]}
              submit={asset.status === 'MAINTENANCE' ? 'Back in use' : 'Send to maintenance'}
              onSubmit={act('maintenance', (v) => ({
                action: asset.status === 'MAINTENANCE' ? 'END' : 'START',
                note: v.note,
                cost: v.cost || null,
              }))}
            />
          </>
        )}
        {live && can('assets.dispose') && (
          <MiniForm
            fields={[
              {
                name: 'method',
                label: 'Dispose as',
                options: words(['SOLD', 'DONATED', 'SCRAPPED', 'LOST', 'OTHER']),
              },
              { name: 'reason', label: 'Disposal reason' },
              { name: 'onDate', label: 'Disposal date', type: 'date', initial: localToday() },
            ]}
            submit="Dispose (permanent)"
            onSubmit={act('dispose', (v) => v)}
          />
        )}
        <Table
          head={[{ label: 'Date' }, { label: 'What' }, { label: 'Details' }, { label: 'Cost' }]}
          rows={(history.data ?? []).map((e) => ({
            key: e.id,
            cells: [e.onDate, title(e.kind), describe(e), e.cost ?? '—'],
          }))}
        />
      </div>
    </Panel>
  );
}

export function Assets() {
  const { me } = useAuth();
  const manage = me.permissions.includes('assets.manage');
  const assets = useApi('/assets');
  const categories = useApi('/assets/categories');
  const { staff, departments } = useLookups(manage ? '/assets/lookups' : null);
  const [openId, setOpenId] = useState(null);
  const open = assets.data?.find((a) => a.id === openId);
  return (
    <div className="space-y-3">
      <Panel title="Asset register" bodyClassName="p-0">
        <Table
          empty="No assets registered."
          head={[
            { label: 'Number' },
            { label: 'Name' },
            { label: 'Where' },
            { label: 'Responsible' },
            { label: 'Condition' },
            { label: 'State' },
          ]}
          rows={(assets.data ?? []).map((a) => ({
            key: a.id,
            cells: [
              <button
                key="n"
                type="button"
                className="text-primary underline"
                onClick={() => setOpenId(a.id)}
              >
                {a.assetNo}
              </button>,
              a.name,
              [a.location, a.department].filter(Boolean).join(', ') || '—',
              a.custodian ?? '—',
              title(a.condition),
              <StatusBadge key="s" {...STATE[a.status]} />,
            ],
          }))}
        />
      </Panel>
      {open && (
        <Asset
          key={`${open.id}-${open.version}`}
          asset={open}
          departments={departments}
          staff={staff}
          onChanged={assets.reload}
        />
      )}
      {manage && (
        <>
          <Panel title="Register an asset">
            <MiniForm
              fields={[
                { name: 'name', label: 'Asset name' },
                { name: 'categoryId', label: 'Category', options: options(categories.data) },
                { name: 'condition', label: 'Condition', options: CONDITIONS, initial: 'GOOD' },
                { name: 'serialNumber', label: 'Serial number' },
                { name: 'location', label: 'Location' },
                { name: 'departmentId', label: 'Department', options: departments },
                { name: 'custodianId', label: 'Responsible person', options: staff },
                { name: 'acquiredOn', label: 'Acquired on', type: 'date' },
                { name: 'cost', label: 'Cost' },
              ]}
              submit="Register"
              onSubmit={async (v) => {
                await post(
                  '/assets',
                  Object.fromEntries(Object.entries(v).filter(([, x]) => x !== '')),
                );
                assets.reload();
              }}
            />
          </Panel>
          <Panel title="Asset categories">
            <p className="mb-2 text-sm">
              {(categories.data ?? []).map((c) => c.name).join(', ') || 'None yet.'}
            </p>
            <MiniForm
              fields={[{ name: 'name', label: 'Category name' }]}
              submit="Add category"
              onSubmit={async (v) => {
                await post('/assets/categories', v);
                categories.reload();
              }}
            />
          </Panel>
        </>
      )}
    </div>
  );
}
