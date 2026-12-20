import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { Lock, ShieldPlus, Trash2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Button } from '../../components/ui/Button.jsx';
import {
  Checkbox,
  FormField,
  Input,
  Textarea,
  fieldErrors,
  formErrorText,
} from '../../components/ui/Field.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { errorText } from '../../components/ui/Card.jsx';

const GROUP_LABEL = {
  school: 'School',
  users: 'Users',
  roles: 'Roles',
  audit: 'Audit',
  reports: 'Reports',
};
const groupName = (code) => {
  const g = code.split('.')[0];
  return GROUP_LABEL[g] ?? g.charAt(0).toUpperCase() + g.slice(1);
};

function PermissionPicker({ catalog, value, onChange, readOnly, error }) {
  const groups = useMemo(() => {
    const m = new Map();
    for (const p of catalog ?? []) {
      const g = groupName(p.code);
      if (!m.has(g)) m.set(g, []);
      m.get(g).push(p);
    }
    return [...m.entries()];
  }, [catalog]);
  if (!catalog) return <p className="text-sm text-muted">Loading permissions…</p>;
  const set = new Set(value);
  const toggle = (code, on) => onChange(on ? [...value, code] : value.filter((c) => c !== code));
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium text-ink">
        Permissions <span className="font-normal text-muted">({value.length} selected)</span>
      </legend>
      <div className="max-h-80 space-y-4 overflow-y-auto rounded-md border border-line p-3">
        {groups.map(([g, perms]) => {
          const all = perms.every((p) => set.has(p.code));
          return (
            <div key={g}>
              <div className="mb-1.5 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{g}</h3>
                {!readOnly && (
                  <button
                    type="button"
                    className="text-xs font-medium text-primary hover:underline"
                    aria-label={`${all ? 'Clear' : 'Select'} all ${g} permissions`}
                    onClick={() =>
                      onChange(
                        all
                          ? value.filter((c) => !perms.some((p) => p.code === c))
                          : [...new Set([...value, ...perms.map((p) => p.code)])],
                      )
                    }
                  >
                    {all ? 'Clear group' : 'Select group'}
                  </button>
                )}
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                {perms.map((p) => (
                  <Checkbox
                    key={p.code}
                    label={p.description}
                    description={p.code}
                    checked={set.has(p.code)}
                    disabled={readOnly}
                    onChange={(e) => toggle(p.code, e.target.checked)}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
    </fieldset>
  );
}

function RoleDialog({ open, role, catalog, canManage, onClose, onSaved }) {
  const readOnly = !canManage || role?.isSystem;
  const [form, setForm] = useState({ name: '', description: '', permissions: [] });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(
      role
        ? { name: role.name, description: role.description ?? '', permissions: role.permissions }
        : { name: '', description: '', permissions: [] },
    );
    setErrors({});
    setError('');
  }, [open, role]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setErrors({});
    const body = {
      name: form.name,
      description: form.description.trim() || (role ? null : undefined),
      permissions: form.permissions,
    };
    try {
      if (role)
        await api(`/roles/${role.id}`, {
          method: 'PATCH',
          body: { ...body, version: role.version },
        });
      else await api('/roles', { method: 'POST', body });
      onSaved(role ? 'Role updated.' : 'Role created.');
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(formErrorText(err, ['name', 'description', 'permissions']));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      size="lg"
      title={role ? role.name : 'New role'}
      description={
        role?.isSystem
          ? 'System roles are defined by the platform and cannot be changed. Create a custom role to adjust permissions.'
          : 'You can only grant permissions you hold yourself.'
      }
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            {readOnly ? 'Close' : 'Cancel'}
          </Button>
          {!readOnly && (
            <Button type="submit" form="role-form" busy={busy}>
              {role ? 'Save changes' : 'Create role'}
            </Button>
          )}
        </>
      }
    >
      <form id="role-form" onSubmit={submit} className="space-y-4" noValidate>
        <FormField label="Name" required error={errors.name}>
          {(a) => (
            <Input
              {...a}
              value={form.name}
              disabled={readOnly}
              error={errors.name}
              maxLength={100}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
          )}
        </FormField>
        <FormField label="Description" error={errors.description}>
          {(a) => (
            <Textarea
              {...a}
              rows={2}
              value={form.description}
              disabled={readOnly}
              maxLength={300}
              onChange={(e) => setForm({ ...form, description: e.target.value })}
            />
          )}
        </FormField>
        <PermissionPicker
          catalog={catalog}
          value={form.permissions}
          readOnly={readOnly}
          error={errors.permissions}
          onChange={(permissions) => setForm({ ...form, permissions })}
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

export function RolesPage() {
  const { can } = useAuth();
  const canManage = can('roles.manage');
  const [params, setParams] = useSearchParams();
  const roles = useApi('/roles');
  const catalog = useApi('/permissions');
  const [editing, setEditing] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [notice, setNotice] = useState('');
  const creating = canManage && params.get('new') === '1';

  const close = () => {
    setEditing(null);
    if (creating) setParams({}, { replace: true });
  };
  const saved = (msg) => {
    close();
    setNotice(msg);
    roles.reload();
  };

  async function remove() {
    setDeleteBusy(true);
    setDeleteError('');
    try {
      await api(`/roles/${deleting.id}`, { method: 'DELETE' });
      setDeleting(null);
      setNotice('Role deleted.');
      roles.reload();
    } catch (err) {
      setDeleteError(errorText(err));
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Roles"
        description="What each role is allowed to do in this school"
        actions={
          canManage && (
            <Button icon={ShieldPlus} onClick={() => setParams({ new: '1' })}>
              New role
            </Button>
          )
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
      <Panel bodyClassName="p-0">
        <DataTable
          caption="Roles"
          loading={roles.loading}
          error={roles.error}
          onRetry={roles.reload}
          rows={roles.data}
          onRowClick={setEditing}
          columns={[
            {
              key: 'name',
              header: 'Role',
              cell: (r) => (
                <span className="flex items-center gap-1.5 font-medium">
                  {r.isSystem && <Lock className="size-3.5 text-muted" aria-label="System role" />}
                  {r.name}
                </span>
              ),
            },
            {
              key: 'type',
              header: 'Type',
              hideBelow: 'sm',
              cell: (r) => (
                <StatusBadge
                  tone={r.isSystem ? 'neutral' : 'success'}
                  label={r.isSystem ? 'System' : 'Custom'}
                />
              ),
            },
            {
              key: 'permissions',
              header: 'Permissions',
              hideBelow: 'md',
              cell: (r) => r.permissions.length,
            },
            { key: 'memberCount', header: 'Members', cell: (r) => r.memberCount },
            {
              key: 'actions',
              header: <span className="sr-only">Actions</span>,
              className: 'text-end',
              cell: (r) =>
                canManage &&
                !r.isSystem && (
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={Trash2}
                    aria-label={`Delete ${r.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setDeleteError('');
                      setDeleting(r);
                    }}
                  >
                    <span className="hidden sm:inline">Delete</span>
                  </Button>
                ),
            },
          ]}
        />
      </Panel>

      <RoleDialog
        open={creating || Boolean(editing)}
        role={editing}
        catalog={catalog.data}
        canManage={canManage}
        onClose={close}
        onSaved={saved}
      />
      <ConfirmDialog
        open={Boolean(deleting)}
        title={`Delete ${deleting?.name ?? 'role'}?`}
        confirmLabel="Delete role"
        danger
        busy={deleteBusy}
        error={deleteError}
        onCancel={() => setDeleting(null)}
        onConfirm={remove}
      >
        {deleting?.memberCount
          ? `${deleting.memberCount} member(s) hold this role. Remove it from them first.`
          : 'This cannot be undone.'}
      </ConfirmDialog>
    </>
  );
}
