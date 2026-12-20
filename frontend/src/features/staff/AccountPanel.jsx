import { useState } from 'react';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog } from '../../components/ui/Dialog.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api } from '../../services/apiClient.js';
import { useApi } from '../../hooks/useApi.js';
import { EntityDialog } from '../academics/forms.jsx';

const STATUS = {
  ACTIVE: { tone: 'success', label: 'Active' },
  INVITED: { tone: 'warning', label: 'Invited, not yet accepted' },
  SUSPENDED: { tone: 'danger', label: 'Suspended' },
};

/**
 * The login of a staff member or guardian: invite a new one, link an existing school user, or
 * unlink. `base` is the API path of the person; `roles` asks which role to grant (staff only).
 */
export function AccountPanel({ base, account, defaultEmail, canManage, askRole, help, onChange }) {
  const [dialog, setDialog] = useState(null); // 'invite' | 'link' | 'unlink'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const roles = useApi(dialog === 'invite' && askRole ? '/roles' : null);
  const users = useApi(dialog === 'link' ? '/users?pageSize=100' : null);

  async function send(body, message) {
    await api(`${base}/account`, { method: 'POST', body });
    onChange(message);
  }

  async function unlink() {
    setBusy(true);
    setError('');
    try {
      await api(`${base}/account`, { method: 'DELETE' });
      setDialog(null);
      onChange('Account unlinked.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Login account"
      description={help}
      actions={
        canManage &&
        (account ? (
          <Button size="sm" variant="secondary" onClick={() => setDialog('unlink')}>
            Unlink
          </Button>
        ) : (
          <>
            <Button size="sm" variant="secondary" onClick={() => setDialog('link')}>
              Link existing user
            </Button>
            <Button size="sm" onClick={() => setDialog('invite')}>
              Send invitation
            </Button>
          </>
        ))
      }
    >
      {account ? (
        <p className="flex flex-wrap items-center gap-2 text-sm">
          {account.email}
          <StatusBadge tone={STATUS[account.status]?.tone} label={STATUS[account.status]?.label} />
        </p>
      ) : (
        <p className="text-sm text-muted">No login account.</p>
      )}

      <EntityDialog
        open={dialog === 'invite'}
        title="Send invitation"
        description={
          roles.error
            ? 'Roles could not be loaded. You may not have permission to see them.'
            : 'An e-mail with a link to set a password is sent.'
        }
        fields={[
          { name: 'email', label: 'E-mail', required: true, maxLength: 254 },
          ...(askRole
            ? [
                {
                  name: 'roleId',
                  label: 'Role',
                  type: 'select',
                  required: true,
                  emptyLabel: 'Choose…',
                  options: (roles.data ?? []).map((r) => ({ value: r.id, label: r.name })),
                },
              ]
            : []),
        ]}
        initial={{ email: defaultEmail ?? '' }}
        submitLabel="Send"
        onClose={() => setDialog(null)}
        onSubmit={({ email, roleId }) =>
          send(
            { mode: 'invite', email, ...(askRole && { roleIds: roleId ? [roleId] : [] }) },
            'Invitation sent.',
          )
        }
      />
      <EntityDialog
        open={dialog === 'link'}
        title="Link existing user"
        fields={[
          {
            name: 'membershipId',
            label: 'User',
            type: 'select',
            required: true,
            emptyLabel: 'Choose…',
            options: (users.data ?? []).map((u) => ({
              value: u.id,
              label: `${u.fullName} (${u.email})`,
            })),
          },
        ]}
        submitLabel="Link"
        onClose={() => setDialog(null)}
        onSubmit={({ membershipId }) => send({ mode: 'link', membershipId }, 'Account linked.')}
      />
      <ConfirmDialog
        open={dialog === 'unlink'}
        title="Unlink account"
        confirmLabel="Unlink"
        danger
        busy={busy}
        error={error}
        onCancel={() => setDialog(null)}
        onConfirm={unlink}
      >
        The user account stays, but is no longer connected to this record.
      </ConfirmDialog>
    </Panel>
  );
}
