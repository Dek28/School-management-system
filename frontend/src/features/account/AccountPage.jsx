import { useState } from 'react';
import { KeyRound, LogOut, Monitor } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Input, fieldErrors, formErrorText } from '../../components/ui/Field.jsx';
import { ConfirmDialog } from '../../components/ui/Dialog.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { AsyncContent, EmptyState } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { errorText } from '../../components/ui/Card.jsx';
import { SchoolSwitcher } from '../dashboard/SchoolSwitcher.jsx';

/** Short, human description of a user-agent string (no fingerprinting library needed). */
function deviceLabel(ua) {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /Chrome\//.test(ua)
      ? 'Chrome'
      : /Firefox\//.test(ua)
        ? 'Firefox'
        : /Safari\//.test(ua)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad/.test(ua)
        ? 'iOS'
        : /Mac OS/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : '';
  return os ? `${browser} on ${os}` : browser;
}

function ChangePassword() {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirm: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setErrors({});
    setError('');
    setDone(false);
    if (form.newPassword !== form.confirm) {
      setErrors({ confirm: 'Passwords do not match' });
      return;
    }
    setBusy(true);
    try {
      await api('/auth/password/change', {
        method: 'POST',
        body: { currentPassword: form.currentPassword, newPassword: form.newPassword },
      });
      setForm({ currentPassword: '', newPassword: '', confirm: '' });
      setDone(true);
    } catch (err) {
      setErrors(fieldErrors(err));
      setError(formErrorText(err, ['currentPassword', 'newPassword']));
    } finally {
      setBusy(false);
    }
  }

  const field = (name, label, autoComplete, hint) => (
    <FormField label={label} required error={errors[name]} hint={hint}>
      {(a) => (
        <Input
          {...a}
          type="password"
          autoComplete={autoComplete}
          value={form[name]}
          error={errors[name]}
          onChange={(e) => setForm({ ...form, [name]: e.target.value })}
        />
      )}
    </FormField>
  );

  return (
    <Panel title="Change password" description="Other devices are signed out when you change it.">
      <form id="password" onSubmit={submit} className="max-w-md space-y-4" noValidate>
        {field('currentPassword', 'Current password', 'current-password')}
        {field('newPassword', 'New password', 'new-password', '10 to 128 characters')}
        {field('confirm', 'Confirm new password', 'new-password')}
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        {done && (
          <p role="status" className="text-sm text-success-ink">
            Password changed. Other devices have been signed out.
          </p>
        )}
        <Button type="submit" icon={KeyRound} busy={busy}>
          Change password
        </Button>
      </form>
    </Panel>
  );
}

function Sessions() {
  const state = useApi('/auth/sessions');
  const [revoking, setRevoking] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function revoke() {
    setBusy(true);
    setError('');
    try {
      await api(`/auth/sessions/${revoking.id}`, { method: 'DELETE' });
      setRevoking(null);
      state.reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Signed-in devices"
      description="Sign out any device you do not recognise."
      bodyClassName="p-0"
    >
      <AsyncContent state={state} rows={3}>
        {(rows) =>
          rows.length === 0 ? (
            <EmptyState title="No active sessions" />
          ) : (
            <ul className="divide-y divide-line">
              {rows.map((s) => (
                <li
                  key={s.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <Monitor className="size-5 shrink-0 text-muted" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 text-sm font-medium text-ink">
                        {deviceLabel(s.userAgent)}
                        {s.current && <StatusBadge tone="success" label="This device" />}
                      </p>
                      <p className="truncate text-xs text-muted">
                        {s.ip ?? 'Unknown IP'} · last active{' '}
                        {new Date(s.lastSeenAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                  {!s.current && (
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={LogOut}
                      onClick={() => {
                        setError('');
                        setRevoking(s);
                      }}
                    >
                      Sign out
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )
        }
      </AsyncContent>
      <ConfirmDialog
        open={Boolean(revoking)}
        title="Sign out this device?"
        confirmLabel="Sign out device"
        danger
        busy={busy}
        error={error}
        onCancel={() => setRevoking(null)}
        onConfirm={revoke}
      >
        {revoking && `${deviceLabel(revoking.userAgent)} will need to sign in again.`}
      </ConfirmDialog>
    </Panel>
  );
}

export function AccountPage() {
  const { me } = useAuth();
  const usable = me.schools.filter((s) => s.status === 'ACTIVE');
  return (
    <>
      <PageHeader title="My account" description="Your profile, password and signed-in devices" />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4">
          <Panel title="Profile">
            <dl className="space-y-3 text-sm">
              <div>
                <dt className="text-muted">Name</dt>
                <dd className="font-medium text-ink">{me.user.fullName}</dd>
              </div>
              <div>
                <dt className="text-muted">E-mail</dt>
                <dd className="break-all text-ink">{me.user.email}</dd>
              </div>
              {me.activeSchool && (
                <div>
                  <dt className="text-muted">Roles in {me.activeSchool.name}</dt>
                  <dd className="text-ink">{me.roles.map((r) => r.name).join(', ') || '—'}</dd>
                </div>
              )}
              {me.isPlatformAdmin && (
                <div>
                  <dt className="text-muted">Platform</dt>
                  <dd className="text-ink">Platform administrator</dd>
                </div>
              )}
            </dl>
          </Panel>
          {usable.length > 1 && (
            <Panel title="School">
              <SchoolSwitcher />
            </Panel>
          )}
        </div>
        <div className="space-y-4 lg:col-span-2">
          <ChangePassword />
          <Sessions />
        </div>
      </div>
    </>
  );
}
