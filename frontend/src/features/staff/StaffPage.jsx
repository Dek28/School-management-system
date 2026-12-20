import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable, Pagination } from '../../components/ui/DataTable.jsx';
import { SearchInput, Select } from '../../components/ui/Field.jsx';
import { FilterBar, PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api } from '../../services/apiClient.js';
import { useApi, useDebounced } from '../../hooks/useApi.js';
import { EntityDialog } from '../academics/forms.jsx';
import { qs } from '../students/common.js';
import { CATEGORY_LABEL, CONTRACT_LABEL, STAFF_STATUS, options } from './common.js';

function Departments({ departments, canCreate }) {
  const [adding, setAdding] = useState(false);
  return (
    <Panel
      className="mt-4"
      title="Departments"
      actions={
        canCreate && (
          <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
            Add department
          </Button>
        )
      }
    >
      {departments.data?.length ? (
        <ul className="flex flex-wrap gap-2 text-sm">
          {departments.data
            .filter((d) => !d.archivedAt)
            .map((d) => (
              <li key={d.id} className="rounded-md border border-line px-3 py-1">
                {d.name} <span className="text-muted">· {d.staffCount}</span>
              </li>
            ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No departments yet.</p>
      )}
      <EntityDialog
        open={adding}
        title="Add department"
        fields={[
          { name: 'code', label: 'Code', required: true, maxLength: 20 },
          { name: 'name', label: 'Name', required: true, maxLength: 100 },
        ]}
        onClose={() => setAdding(false)}
        onSubmit={async (b) => {
          await api('/staff/departments', { method: 'POST', body: b });
          departments.reload();
        }}
      />
    </Panel>
  );
}

export function StaffPage() {
  const { me } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [filters, setFilters] = useState({ category: '', status: '', departmentId: '' });
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState('');
  const can = (p) => me.permissions.includes(p);
  const state = useApi(`/staff${qs({ q, ...filters, page })}`);
  const departments = useApi('/staff/departments');
  const deptOptions = (departments.data ?? [])
    .filter((d) => !d.archivedAt)
    .map((d) => ({ value: d.id, label: d.name }));

  const set = (patch) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  const columns = [
    { key: 'no', header: 'Employee no.', cell: (s) => s.employeeNo },
    {
      key: 'name',
      header: 'Name',
      cell: (s) => (
        <Link className="font-medium text-primary hover:underline" to={`/staff/${s.id}`}>
          {s.fullName}
        </Link>
      ),
    },
    { key: 'cat', header: 'Category', hideBelow: 'sm', cell: (s) => CATEGORY_LABEL[s.category] },
    { key: 'dep', header: 'Department', hideBelow: 'md', cell: (s) => s.department?.name ?? '—' },
    {
      key: 'status',
      header: 'Status',
      cell: (s) => (
        <StatusBadge tone={STAFF_STATUS[s.status].tone} label={STAFF_STATUS[s.status].label} />
      ),
    },
  ];

  const fields = [
    { name: 'firstName', label: 'First name', required: true, maxLength: 100 },
    { name: 'lastName', label: 'Last name', required: true, maxLength: 100 },
    {
      name: 'gender',
      label: 'Gender',
      type: 'select',
      required: true,
      emptyLabel: 'Choose…',
      options: options({ FEMALE: 'Female', MALE: 'Male', OTHER: 'Other' }),
    },
    {
      name: 'category',
      label: 'Category',
      type: 'select',
      required: true,
      emptyLabel: 'Choose…',
      options: options(CATEGORY_LABEL),
    },
    { name: 'employmentDate', label: 'Employment date', type: 'date', required: true },
    {
      name: 'contractType',
      label: 'Contract',
      type: 'select',
      required: true,
      default: 'PERMANENT',
      options: options(CONTRACT_LABEL),
    },
    { name: 'jobTitle', label: 'Job title', maxLength: 100 },
    {
      name: 'departmentId',
      label: 'Department',
      type: 'select',
      emptyLabel: 'None',
      options: deptOptions,
    },
    { name: 'specialization', label: 'Specialization', maxLength: 200 },
    ...(can('staff.contacts.read')
      ? [
          { name: 'phone', label: 'Phone', maxLength: 30 },
          { name: 'email', label: 'E-mail', maxLength: 254 },
        ]
      : []),
  ];

  async function register({ phone, email, ...b }) {
    const contact = { ...(phone && { phone }), ...(email && { email }) };
    const res = await api('/staff', {
      method: 'POST',
      body: { ...b, ...(Object.keys(contact).length && { contact }) },
    });
    setNotice(`Registered ${res.data.fullName} – employee number ${res.data.employeeNo}.`);
    state.reload();
    departments.reload();
  }

  return (
    <>
      <PageHeader
        title="Teachers and Staff"
        description="Employment records, qualifications, accounts and teaching assignments."
        actions={
          can('staff.create') && (
            <Button icon={UserPlus} onClick={() => setAdding(true)}>
              Register staff member
            </Button>
          )
        }
      />
      {notice && (
        <div className="mb-3">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}
      <FilterBar>
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          label="Search staff"
          placeholder="Name or employee number"
          className="w-64"
        />
        <Select
          aria-label="Category"
          value={filters.category}
          onChange={(e) => set({ category: e.target.value })}
          className="!w-48"
        >
          <option value="">All categories</option>
          {options(CATEGORY_LABEL).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Status"
          value={filters.status}
          onChange={(e) => set({ status: e.target.value })}
          className="!w-40"
        >
          <option value="">All statuses</option>
          {options(STAFF_STATUS).map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        {deptOptions.length > 0 && (
          <Select
            aria-label="Department"
            value={filters.departmentId}
            onChange={(e) => set({ departmentId: e.target.value })}
            className="!w-48"
          >
            <option value="">All departments</option>
            {deptOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        )}
      </FilterBar>
      <Panel bodyClassName="p-0">
        <DataTable
          caption="Staff"
          columns={columns}
          rows={state.data ?? []}
          loading={state.loading}
          error={state.error}
          onRetry={state.reload}
          onRowClick={(s) => navigate(`/staff/${s.id}`)}
          empty={<p className="px-4 py-8 text-center text-sm text-muted">No staff found.</p>}
        />
        {state.meta?.total > 0 && (
          <Pagination
            page={state.meta.page}
            pageSize={state.meta.pageSize}
            total={state.meta.total}
            onPage={setPage}
          />
        )}
      </Panel>
      <Departments departments={departments} canCreate={can('staff.create')} />
      <EntityDialog
        open={adding}
        title="Register staff member"
        description="The employee number is issued by the system."
        fields={fields}
        submitLabel="Register"
        onClose={() => setAdding(false)}
        onSubmit={register}
      />
    </>
  );
}
