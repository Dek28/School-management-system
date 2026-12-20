import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog } from '../../components/ui/Dialog.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api } from '../../services/apiClient.js';
import { useApi, useDebounced } from '../../hooks/useApi.js';
import { EntityDialog } from '../academics/forms.jsx';
import { AccountPanel } from '../staff/AccountPanel.jsx';
import { RELATIONSHIPS, qs } from '../students/common.js';
import { CHANNELS, guardianFields } from './fields.js';

/** Search a student, choose the relationship, link. */
function LinkChild({ open, guardianId, onClose, onDone }) {
  const [text, setText] = useState('');
  const q = useDebounced(text.trim());
  const found = useApi(open && q.length >= 2 ? `/students${qs({ q, pageSize: 10 })}` : null);

  return (
    <EntityDialog
      open={open}
      title="Link a child"
      description="The link is unverified until someone confirms it."
      fields={[
        {
          name: 'search',
          label: 'Find student',
          hint: 'Type at least two letters of a name or admission number.',
          maxLength: 100,
        },
        {
          name: 'studentId',
          label: 'Student',
          type: 'select',
          required: true,
          emptyLabel: found.data?.length ? 'Choose…' : 'Search first',
          options: (found.data ?? []).map((s) => ({
            value: s.id,
            label: `${s.fullName} (${s.admissionNo})`,
          })),
        },
        {
          name: 'relationship',
          label: 'Relationship',
          type: 'select',
          required: true,
          default: 'Guardian',
          options: RELATIONSHIPS.map((r) => ({ value: r, label: r })),
        },
        { name: 'isEmergencyContact', label: 'Emergency contact', type: 'checkbox' },
      ]}
      onValuesChange={(v) => setText(v.search ?? '')}
      submitLabel="Link"
      onClose={() => {
        setText('');
        onClose();
      }}
      onSubmit={async ({ studentId, relationship, isEmergencyContact }) => {
        const b = { studentId, relationship, isEmergencyContact };
        await api(`/guardians/${guardianId}/children`, { method: 'POST', body: b });
        onDone('Child linked. Verify the relationship to give the guardian access.');
      }}
    />
  );
}

function Profile({ g, reload }) {
  const { me } = useAuth();
  const can = (p) => me.permissions.includes(p);
  const [dialog, setDialog] = useState(null); // 'edit' | 'child'
  const [remove, setRemove] = useState(null);
  const [error, setError] = useState('');

  async function act(path, method, message) {
    setError('');
    try {
      await api(`/guardians/${g.id}${path}`, { method });
      setRemove(null);
      reload(message);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="space-y-4">
      {error && <Alert>{error}</Alert>}
      <Panel
        title="Contact and preferences"
        actions={
          can('guardians.manage') &&
          !g.archivedAt && (
            <Button size="sm" variant="secondary" onClick={() => setDialog('edit')}>
              Edit
            </Button>
          )
        }
      >
        <p className="text-sm">
          {[g.phone, g.email, g.address, g.occupation].filter(Boolean).join(' · ') ||
            'No contact details'}
        </p>
        <p className="mt-1 text-sm text-muted">Preferred contact: {CHANNELS[g.preferredChannel]}</p>
      </Panel>

      <Panel
        title="Children"
        actions={
          can('guardians.manage') &&
          !g.archivedAt && (
            <Button size="sm" onClick={() => setDialog('child')}>
              Link a child
            </Button>
          )
        }
      >
        {g.children.length === 0 ? (
          <p className="text-sm text-muted">No children linked.</p>
        ) : (
          <ul className="divide-y divide-line/60">
            {g.children.map((c) => (
              <li
                key={c.studentId}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <span className="flex flex-wrap items-center gap-2">
                  <Link
                    className="font-medium text-primary hover:underline"
                    to={`/students/${c.studentId}`}
                  >
                    {c.fullName}
                  </Link>
                  <span className="text-muted">
                    {c.relationship} · {c.admissionNo}
                    {c.className ? ` · ${c.className}` : ''}
                    {c.isEmergencyContact ? ' · emergency contact' : ''}
                  </span>
                  <StatusBadge
                    tone={c.verified ? 'success' : 'warning'}
                    label={c.verified ? 'Verified' : 'Not verified'}
                  />
                </span>
                <span className="flex gap-2">
                  {can('guardians.verify') && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        act(
                          `/children/${c.studentId}/${c.verified ? 'unverify' : 'verify'}`,
                          'POST',
                          c.verified ? 'Verification removed.' : 'Relationship verified.',
                        )
                      }
                    >
                      {c.verified ? 'Unverify' : 'Verify'}
                    </Button>
                  )}
                  {can('guardians.manage') && (
                    <Button size="sm" variant="secondary" onClick={() => setRemove(c)}>
                      Remove
                    </Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <AccountPanel
        base={`/guardians/${g.id}`}
        account={g.account}
        defaultEmail={g.email}
        canManage={can('guardians.invite')}
        help="With an account the guardian sees their verified children."
        onChange={reload}
      />

      <EntityDialog
        open={dialog === 'edit'}
        title="Edit guardian"
        fields={guardianFields(true)}
        initial={g}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await api(`/guardians/${g.id}`, { method: 'PATCH', body: { version: g.version, ...b } });
          reload('Saved.');
        }}
      />
      <LinkChild
        open={dialog === 'child'}
        guardianId={g.id}
        onClose={() => setDialog(null)}
        onDone={reload}
      />
      <ConfirmDialog
        open={Boolean(remove)}
        title="Remove child"
        confirmLabel="Remove"
        danger
        onCancel={() => setRemove(null)}
        onConfirm={() => act(`/children/${remove.studentId}`, 'DELETE', 'Link removed.')}
      >
        Remove {remove?.fullName} from this guardian?
      </ConfirmDialog>
    </div>
  );
}

export function GuardianProfilePage() {
  const { id } = useParams();
  const state = useApi(`/guardians/${id}`);
  const [notice, setNotice] = useState('');
  const reload = (message) => {
    setNotice(message ?? '');
    state.reload();
  };
  return (
    <>
      <Link
        to="/guardians"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All guardians
      </Link>
      {notice && (
        <div className="mb-3">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}
      <AsyncContent state={state}>
        {(g) =>
          g && (
            <>
              <PageHeader title={g.fullName} />
              <Profile g={g} reload={reload} />
            </>
          )
        }
      </AsyncContent>
    </>
  );
}
