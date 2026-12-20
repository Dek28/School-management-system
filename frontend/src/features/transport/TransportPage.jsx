import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { localToday, StudentPicker, Table, useAction, useStudents } from '../finance/common.jsx';
import { MiniForm, useLookups } from '../hr/shared.jsx';

const post = (path, body) => api(path, { method: 'POST', body });
const options = (rows, label = (r) => r.name) =>
  (rows ?? []).map((r) => ({ value: r.id, label: label(r) }));

function Riders({ route, onChanged }) {
  const { me } = useAuth();
  const manage = me.permissions.includes('transport.manage');
  const riders = useApi(`/transport/routes/${route.id}/students`);
  const students = useStudents();
  const action = useAction(riders.reload, onChanged);
  const [studentId, setStudentId] = useState('');
  const refresh = () => {
    riders.reload();
    onChanged();
  };
  return (
    <Panel title={`${route.name} · ${route.assigned} of ${route.capacity} seats`}>
      <div className="space-y-3">
        {action.error && <Alert>{action.error}</Alert>}
        <Table
          empty="No students on this route."
          head={[{ label: 'Student' }, { label: 'Pickup' }, { label: 'Since' }, { label: '' }]}
          rows={(riders.data ?? []).map((r) => ({
            key: r.id,
            cells: [
              `${r.studentName} (${r.admissionNo})`,
              r.pickup,
              r.startDate,
              manage && (
                <Button
                  key="e"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    action
                      .run(`/transport/assignments/${r.id}/end`, {
                        method: 'POST',
                        body: { version: r.version, endDate: localToday() },
                      })
                      .catch(() => {})
                  }
                >
                  Stop today
                </Button>
              ),
            ],
          }))}
        />
        {manage && (
          <>
            <StudentPicker students={students} value={studentId} onChange={setStudentId} />
            <MiniForm
              fields={[
                { name: 'pickupId', label: 'Pickup point', options: options(route.pickups) },
              ]}
              submit="Give a place"
              onSubmit={async (v) => {
                if (!studentId || !v.pickupId) throw new Error('Choose a student and a pickup');
                await post('/transport/assignments', { studentId, pickupId: v.pickupId });
                setStudentId('');
                refresh();
              }}
            />
            <MiniForm
              fields={[
                { name: 'name', label: 'New pickup point' },
                { name: 'pickupTime', label: 'Time', type: 'time' },
              ]}
              submit="Add pickup"
              onSubmit={async (v) => {
                await post(`/transport/routes/${route.id}/pickups`, {
                  name: v.name,
                  pickupTime: v.pickupTime || null,
                });
                onChanged();
              }}
            />
          </>
        )}
      </div>
    </Panel>
  );
}

function Routes() {
  const { me } = useAuth();
  const manage = me.permissions.includes('transport.manage');
  const routes = useApi('/transport/routes');
  const vehicles = useApi('/transport/vehicles');
  const drivers = useApi('/transport/drivers');
  const [openId, setOpenId] = useState(null);
  const open = routes.data?.find((r) => r.id === openId);
  const routeFields = [
    { name: 'vehicleId', label: 'Vehicle', options: options(vehicles.data, (v) => v.plate) },
    { name: 'driverId', label: 'Driver', options: options(drivers.data) },
    { name: 'fee', label: 'Fee a month', initial: '0' },
  ];
  const body = (v) => ({
    name: v.name,
    vehicleId: v.vehicleId || null,
    driverId: v.driverId || null,
    fee: v.fee || '0',
  });
  return (
    <div className="space-y-3">
      <Panel title="Routes" bodyClassName="p-0">
        <Table
          empty="No routes yet."
          head={[
            { label: 'Route' },
            { label: 'Vehicle' },
            { label: 'Driver' },
            { label: 'Seats taken', end: true },
            { label: 'Fee', end: true },
          ]}
          rows={(routes.data ?? []).map((r) => ({
            key: r.id,
            cells: [
              <button
                key="n"
                type="button"
                className="text-primary underline"
                onClick={() => setOpenId(r.id)}
              >
                {r.name}
              </button>,
              r.vehicle ?? '—',
              r.driver ?? '—',
              `${r.assigned} / ${r.capacity}`,
              r.fee,
            ],
          }))}
        />
      </Panel>
      {open && <Riders key={open.id} route={open} onChanged={routes.reload} />}
      {manage && (
        <>
          <Panel title="New route">
            <MiniForm
              fields={[{ name: 'name', label: 'Route name' }, ...routeFields]}
              submit="Add route"
              onSubmit={async (v) => {
                await post('/transport/routes', body(v));
                routes.reload();
              }}
            />
          </Panel>
          {open && (
            <Panel title={`Change ${open.name}`}>
              <MiniForm
                key={`${open.id}-${open.version}`}
                fields={routeFields.map((f) => ({
                  ...f,
                  label: `${f.label} for this route`,
                  initial: open[f.name] ?? '',
                }))}
                submit="Save route"
                onSubmit={async (v) => {
                  await api(`/transport/routes/${open.id}`, {
                    method: 'PATCH',
                    body: { ...body({ ...v, name: open.name }), version: open.version },
                  });
                  routes.reload();
                }}
              />
            </Panel>
          )}
        </>
      )}
    </div>
  );
}

function Fleet() {
  const { me } = useAuth();
  const manage = me.permissions.includes('transport.manage');
  const vehicles = useApi('/transport/vehicles');
  const drivers = useApi('/transport/drivers');
  const services = useApi('/transport/services');
  const { staff } = useLookups(manage ? '/transport/lookups' : null);
  const action = useAction(services.reload);
  return (
    <div className="space-y-3">
      <Panel title="Vehicles">
        <Table
          head={[{ label: 'Plate' }, { label: 'Name' }, { label: 'Seats', end: true }]}
          rows={(vehicles.data ?? []).map((v) => ({
            key: v.id,
            cells: [v.plate, v.name, v.capacity],
          }))}
        />
        {manage && (
          <MiniForm
            fields={[
              { name: 'plate', label: 'Plate number' },
              { name: 'name', label: 'Vehicle name' },
              { name: 'capacity', label: 'Seats', type: 'number' },
            ]}
            submit="Register vehicle"
            onSubmit={async (v) => {
              await post('/transport/vehicles', { ...v, capacity: Number(v.capacity) });
              vehicles.reload();
            }}
          />
        )}
      </Panel>
      <Panel title="Drivers">
        <Table
          head={[{ label: 'Name' }, { label: 'Licence' }, { label: 'Expires' }]}
          rows={(drivers.data ?? []).map((d) => ({
            key: d.id,
            cells: [
              d.name,
              d.licenceNo,
              d.expired ? (
                <StatusBadge key="x" tone="danger" label={`Expired ${d.licenceExpiry}`} />
              ) : (
                d.licenceExpiry
              ),
            ],
          }))}
        />
        {manage && (
          <MiniForm
            fields={[
              { name: 'name', label: 'Driver name' },
              { name: 'licenceNo', label: 'Licence number' },
              { name: 'licenceExpiry', label: 'Licence expires', type: 'date' },
              { name: 'phone', label: 'Phone' },
              { name: 'staffId', label: 'Staff record (optional)', options: staff },
            ]}
            submit="Register driver"
            onSubmit={async (v) => {
              await post('/transport/drivers', { ...v, staffId: v.staffId || null });
              drivers.reload();
            }}
          />
        )}
      </Panel>
      <Panel title="Vehicle maintenance">
        {action.error && <Alert>{action.error}</Alert>}
        <Table
          head={[{ label: 'Vehicle' }, { label: 'Work' }, { label: 'Due' }, { label: 'State' }]}
          rows={(services.data ?? []).map((s) => ({
            key: s.id,
            cells: [
              s.vehicle,
              s.title,
              s.dueOn,
              s.doneOn ? (
                `Done ${s.doneOn}`
              ) : (
                <span key="s" className="flex items-center gap-2">
                  {s.overdue && <StatusBadge tone="danger" label="Overdue" />}
                  {manage && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        action
                          .run(`/transport/services/${s.id}/done`, {
                            method: 'POST',
                            body: { version: s.version, doneOn: localToday() },
                          })
                          .catch(() => {})
                      }
                    >
                      Done today
                    </Button>
                  )}
                </span>
              ),
            ],
          }))}
        />
        {manage && (
          <MiniForm
            fields={[
              {
                name: 'vehicleId',
                label: 'Vehicle',
                options: options(vehicles.data, (v) => v.plate),
              },
              { name: 'title', label: 'Work to do' },
              { name: 'dueOn', label: 'Due on', type: 'date' },
            ]}
            submit="Schedule"
            onSubmit={async (v) => {
              await post('/transport/services', v);
              services.reload();
            }}
          />
        )}
      </Panel>
    </div>
  );
}

function Billing() {
  const years = useApi('/academics/years');
  const categories = useApi('/finance/categories');
  const [result, setResult] = useState('');
  return (
    <Panel
      title="Bill a month of transport"
      description="One invoice per rider. Running it again does not bill anyone twice."
    >
      <MiniForm
        fields={[
          { name: 'period', label: 'Month', type: 'month' },
          { name: 'academicYearId', label: 'School year', options: options(years.data) },
          { name: 'feeCategoryId', label: 'Fee category', options: options(categories.data) },
          { name: 'dueDate', label: 'Pay by', type: 'date' },
        ]}
        submit="Create invoices"
        onSubmit={async (v) => {
          setResult('');
          const { data } = await post('/transport/bill', v);
          setResult(`${data.created} invoice(s) created, ${data.skipped} skipped.`);
        }}
      />
      {result && <Alert kind="success">{result}</Alert>}
    </Panel>
  );
}

export function TransportPage() {
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = [
    { key: 'routes', label: 'Routes', View: Routes },
    { key: 'fleet', label: 'Vehicles and drivers', View: Fleet },
    ...(me.permissions.includes('finance.manage')
      ? [{ key: 'billing', label: 'Fees', View: Billing }]
      : []),
  ];
  const tab = tabs.find((t) => t.key === params.get('tab')) ?? tabs[0];

  if (me.offlineSession) {
    return <p className="text-sm text-muted">Transport needs a connection.</p>;
  }
  return (
    <>
      <PageHeader title="Transport" description="Routes, vehicles and riders." />
      <div role="tablist" className="mb-3 flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab.key === t.key}
            onClick={() => setParams({ tab: t.key })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              tab.key === t.key ? 'border-primary text-primary' : 'border-transparent text-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <tab.View />
    </>
  );
}
