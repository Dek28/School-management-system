import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable, Pagination } from '../../components/ui/DataTable.jsx';
import { Checkbox, SearchInput } from '../../components/ui/Field.jsx';
import { FilterBar, PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api } from '../../services/apiClient.js';
import { useApi, useDebounced } from '../../hooks/useApi.js';
import { EntityDialog } from '../academics/forms.jsx';
import { qs } from '../students/common.js';
import { guardianFields } from './fields.js';

export function GuardiansPage() {
  const { me } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim());
  const [unverified, setUnverified] = useState(false);
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const state = useApi(`/guardians${qs({ q, unverified, page })}`);
  const canManage = me.permissions.includes('guardians.manage');

  const columns = [
    {
      key: 'name',
      header: 'Name',
      cell: (g) => (
        <Link className="font-medium text-primary hover:underline" to={`/guardians/${g.id}`}>
          {g.fullName}
        </Link>
      ),
    },
    { key: 'phone', header: 'Phone', hideBelow: 'sm', cell: (g) => g.phone ?? '—' },
    { key: 'email', header: 'E-mail', hideBelow: 'md', cell: (g) => g.email ?? '—' },
    {
      key: 'children',
      header: 'Children',
      cell: (g) => (
        <span className="flex flex-wrap items-center gap-2">
          {g.children}
          {g.unverified > 0 && <StatusBadge tone="warning" label={`${g.unverified} unverified`} />}
        </span>
      ),
    },
    {
      key: 'account',
      header: 'Account',
      hideBelow: 'sm',
      cell: (g) => (g.hasAccount ? 'Yes' : 'No'),
    },
  ];

  return (
    <>
      <PageHeader
        title="Parents and Guardians"
        description="A guardian's account sees a child only after the school has verified the relationship."
        actions={
          canManage && (
            <Button icon={UserPlus} onClick={() => setAdding(true)}>
              Register guardian
            </Button>
          )
        }
      />
      <FilterBar>
        <SearchInput
          value={search}
          onChange={(v) => {
            setSearch(v);
            setPage(1);
          }}
          label="Search guardians"
          placeholder="Name, phone or e-mail"
          className="w-64"
        />
        <Checkbox
          label="Waiting for verification"
          checked={unverified}
          onChange={(e) => {
            setUnverified(e.target.checked);
            setPage(1);
          }}
        />
      </FilterBar>
      <Panel bodyClassName="p-0">
        <DataTable
          caption="Guardians"
          columns={columns}
          rows={state.data ?? []}
          loading={state.loading}
          error={state.error}
          onRetry={state.reload}
          onRowClick={(g) => navigate(`/guardians/${g.id}`)}
          empty={<p className="px-4 py-8 text-center text-sm text-muted">No guardians found.</p>}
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
      <EntityDialog
        open={adding}
        title="Register guardian"
        fields={guardianFields(false)}
        submitLabel="Register"
        onClose={() => setAdding(false)}
        onSubmit={async (b) => {
          const res = await api('/guardians', { method: 'POST', body: b });
          navigate(`/guardians/${res.data.id}`);
        }}
      />
    </>
  );
}
