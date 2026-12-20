import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Download, MailPlus, Printer, RotateCcw, UserPlus, UserX } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useSchool } from '../../app/SchoolContext.jsx';
import { useApi, useDebounced } from '../../hooks/useApi.js';
import { api, apiDownload } from '../../services/apiClient.js';
import { Button } from '../../components/ui/Button.jsx';
import {
  Checkbox,
  FormField,
  Input,
  SearchInput,
  Select,
  Textarea,
  fieldErrors,
  formErrorText,
} from '../../components/ui/Field.jsx';
import { DataTable, Pagination } from '../../components/ui/DataTable.jsx';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog.jsx';
import { FilterBar, PageHeader, Panel, PrintLayout } from '../../components/ui/Panel.jsx';
import { EmptyState } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { errorText } from '../../components/ui/Card.jsx';

const PAGE_SIZE = 25;

function RolePicker({ roles, value, onChange, error }) {
  if (!roles) return <p className="text-sm text-muted">Loading roles…</p>;
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium text-ink">Roles</legend>
      <div className="grid max-h-56 gap-2 overflow-y-auto rounded-md border border-line p-3 sm:grid-cols-2">
        {roles.map((r) => (
          <Checkbox
            key={r.id}
            label={r.name}
            description={r.isSystem ? 'System role' : 'Custom role'}
            checked={value.includes(r.id)}
            onChange={(e) =>
              onChange(e.target.checked ? [...value, r.id] : value.filter((id) => id !== r.id))
            }
          />
        ))}
      </div>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </fieldset>
  );
}

function InviteDialog({ open, onClose, roles, onDone }) {
  const [form, setForm] = useState({ email: '', fullName: '', roleIds: [] });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setForm({ email: '', fullName: '', roleIds: [] });
      setErrors({});
      setError('');
    }
  }, [open]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    try {
      await api('/users/invite', { method: 'POST', body: form });
      onDone(`Invitation sent to ${form.email}.`);
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(formErrorText(err, ['email', 'fullName', 'roleIds']));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      title="Invite user"
      description="They receive an e-mail link to set their password. The link expires in 72 hours."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="invite-form" busy={busy} icon={MailPlus}>
            Send invitation
          </Button>
        </>
      }
    >
      <form id="invite-form" onSubmit={submit} className="space-y-4" noValidate>
        <FormField label="Full name" required error={errors.fullName}>
          {(a) => (
            <Input
              {...a}
              value={form.fullName}
              error={errors.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              autoComplete="off"
            />
          )}
        </FormField>
        <FormField label="E-mail" required error={errors.email}>
          {(a) => (
            <Input
              {...a}
              type="email"
              value={form.email}
              error={errors.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              autoComplete="off"
            />
          )}
        </FormField>
        <RolePicker
          roles={roles}
          value={form.roleIds}
          onChange={(roleIds) => setForm({ ...form, roleIds })}
          error={errors.roleIds}
        />
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

function UserDialog({ member, onClose, roles, canManage, isSelf, onChanged }) {
  const [roleIds, setRoleIds] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirm, setConfirm] = useState(null); // 'suspend' | 'reactivate'
  const [reason, setReason] = useState('');

  useEffect(() => {
    if (member) {
      setRoleIds(member.roles.map((r) => r.id));
      setError('');
      setConfirm(null);
      setReason('');
    }
  }, [member]);

  if (!member) return null;
  const dirty =
    roleIds.slice().sort().join() !==
    member.roles
      .map((r) => r.id)
      .sort()
      .join();

  async function run(fn, message) {
    setBusy(true);
    setError('');
    try {
      await fn();
      onChanged(message);
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  }

  const saveRoles = () =>
    run(
      () =>
        api(`/users/${member.id}/roles`, {
          method: 'PUT',
          body: { roleIds, version: member.version },
        }),
      'Roles updated.',
    );
  const changeStatus = (to) =>
    run(
      () =>
        api(`/users/${member.id}/${to}`, {
          method: 'POST',
          body: { version: member.version, ...(reason.trim() && { reason: reason.trim() }) },
        }),
      to === 'suspend' ? 'User suspended.' : 'User reactivated.',
    );
  const resend = () =>
    run(() => api(`/users/${member.id}/invitation`, { method: 'POST' }), 'Invitation re-sent.');

  return (
    <>
      <Dialog
        open={Boolean(member) && !confirm}
        onClose={busy ? undefined : onClose}
        title={member.fullName}
        description={member.email}
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={onClose} disabled={busy}>
              Close
            </Button>
            {canManage && (
              <Button onClick={saveRoles} busy={busy} disabled={!dirty || roleIds.length === 0}>
                Save roles
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-4">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            <div>
              <dt className="text-muted">Status</dt>
              <dd className="mt-0.5">
                <StatusBadge status={member.status} />
              </dd>
            </div>
            <div>
              <dt className="text-muted">Added</dt>
              <dd className="mt-0.5">{new Date(member.createdAt).toLocaleDateString()}</dd>
            </div>
          </dl>
          {canManage ? (
            <RolePicker roles={roles} value={roleIds} onChange={setRoleIds} />
          ) : (
            <p className="text-sm">
              <span className="text-muted">Roles: </span>
              {member.roles.map((r) => r.name).join(', ') || '—'}
            </p>
          )}
          {canManage && !isSelf && (
            <div className="flex flex-wrap gap-2 border-t border-line pt-4">
              {member.status === 'INVITED' && (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={MailPlus}
                  onClick={resend}
                  disabled={busy}
                >
                  Resend invitation
                </Button>
              )}
              {member.status !== 'SUSPENDED' ? (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={UserX}
                  onClick={() => setConfirm('suspend')}
                  disabled={busy}
                >
                  Suspend
                </Button>
              ) : (
                <Button
                  variant="secondary"
                  size="sm"
                  icon={RotateCcw}
                  onClick={() => setConfirm('reactivate')}
                  disabled={busy}
                >
                  Reactivate
                </Button>
              )}
            </div>
          )}
          {isSelf && canManage && (
            <p className="text-xs text-muted">You cannot suspend your own account.</p>
          )}
          {error && !confirm && (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          )}
        </div>
      </Dialog>
      <ConfirmDialog
        open={Boolean(confirm)}
        title={
          confirm === 'suspend' ? `Suspend ${member.fullName}?` : `Reactivate ${member.fullName}?`
        }
        confirmLabel={confirm === 'suspend' ? 'Suspend user' : 'Reactivate user'}
        danger={confirm === 'suspend'}
        busy={busy}
        error={error}
        onCancel={() => setConfirm(null)}
        onConfirm={() => changeStatus(confirm)}
      >
        <p>
          {confirm === 'suspend'
            ? 'They lose access to this school immediately, until reactivated. Their roles are kept.'
            : 'They can sign in to this school again with their existing roles.'}
        </p>
        <FormField label="Reason (optional)" className="mt-3">
          {(a) => (
            <Textarea
              {...a}
              rows={2}
              maxLength={300}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </FormField>
      </ConfirmDialog>
    </>
  );
}

export function UsersPage() {
  const { me, can } = useAuth();
  const school = useSchool();
  const [params, setParams] = useSearchParams();
  const [q, setQ] = useState(params.get('q') ?? '');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(null);
  const [notice, setNotice] = useState('');
  const [exportError, setExportError] = useState('');
  const debouncedQ = useDebounced(q.trim());
  const canManage = can('users.manage');
  const canExport = can('reports.export');
  const inviteOpen = canManage && params.get('invite') === '1';

  useEffect(() => setPage(1), [debouncedQ, status]);

  const query = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (debouncedQ) p.set('q', debouncedQ);
    if (status) p.set('status', status);
    return p.toString();
  }, [page, debouncedQ, status]);
  const list = useApi(`/users?${query}`);
  const roles = useApi(can('roles.read') ? '/roles' : null);

  const closeInvite = () => {
    const p = new URLSearchParams(params);
    p.delete('invite');
    setParams(p, { replace: true });
  };

  async function exportCsv() {
    setExportError('');
    const p = new URLSearchParams();
    if (debouncedQ) p.set('q', debouncedQ);
    if (status) p.set('status', status);
    try {
      await apiDownload(`/users/export.csv?${p}`, 'users.csv');
    } catch (err) {
      setExportError(errorText(err));
    }
  }

  return (
    <PrintLayout title="Users" schoolName={school?.name ?? me.activeSchool?.name}>
      <PageHeader
        title="Users"
        description="People who can sign in to this school and the roles they hold"
        actions={
          <>
            <Button variant="secondary" icon={Printer} onClick={() => window.print()}>
              Print
            </Button>
            {canExport && (
              <Button variant="secondary" icon={Download} onClick={exportCsv}>
                Export CSV
              </Button>
            )}
            {canManage && (
              <Button icon={UserPlus} onClick={() => setParams({ invite: '1' })}>
                Invite user
              </Button>
            )}
          </>
        }
      />
      {notice && (
        <p
          role="status"
          className="mb-3 rounded-md border border-success/30 bg-success/10 px-3 py-2 text-sm text-success-ink"
        >
          {notice}
        </p>
      )}
      {exportError && (
        <p role="alert" className="mb-3 text-sm text-danger">
          {exportError}
        </p>
      )}
      <FilterBar>
        <SearchInput
          value={q}
          onChange={setQ}
          placeholder="Search name or e-mail"
          label="Search users"
          className="w-full sm:w-72"
        />
        <Select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="w-full sm:w-44"
        >
          <option value="">All statuses</option>
          <option value="ACTIVE">Active</option>
          <option value="INVITED">Invited</option>
          <option value="SUSPENDED">Suspended</option>
        </Select>
      </FilterBar>
      <Panel bodyClassName="p-0">
        <DataTable
          caption="Users"
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          rows={list.data}
          onRowClick={setSelected}
          empty={
            <EmptyState
              title={debouncedQ || status ? 'No users match these filters' : 'No users yet'}
            >
              {debouncedQ || status
                ? 'Try a different search or status.'
                : 'Invite colleagues to give them access.'}
            </EmptyState>
          }
          columns={[
            {
              key: 'fullName',
              header: 'Name',
              cell: (u) => (
                <button
                  type="button"
                  className="text-start font-medium text-ink hover:text-primary hover:underline"
                  onClick={(e) => {
                    e.stopPropagation();
                    setSelected(u);
                  }}
                >
                  {u.fullName}
                  <span className="block text-xs font-normal text-muted sm:hidden">{u.email}</span>
                </button>
              ),
            },
            { key: 'email', header: 'E-mail', hideBelow: 'sm' },
            {
              key: 'roles',
              header: 'Roles',
              hideBelow: 'md',
              cell: (u) => u.roles.map((r) => r.name).join(', ') || '—',
            },
            { key: 'status', header: 'Status', cell: (u) => <StatusBadge status={u.status} /> },
          ]}
        />
        {list.meta && list.meta.total > 0 && (
          <div className="border-t border-line print:hidden">
            <Pagination page={page} pageSize={PAGE_SIZE} total={list.meta.total} onPage={setPage} />
          </div>
        )}
      </Panel>

      <InviteDialog
        open={inviteOpen}
        onClose={closeInvite}
        roles={roles.data}
        onDone={(msg) => {
          closeInvite();
          setNotice(msg);
          list.reload();
        }}
      />
      <UserDialog
        member={selected}
        roles={roles.data}
        canManage={canManage}
        isSelf={selected?.userId === me.user.id}
        onClose={() => setSelected(null)}
        onChanged={(msg) => {
          setSelected(null);
          setNotice(msg);
          list.reload();
        }}
      />
    </PrintLayout>
  );
}
