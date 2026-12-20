import { useEffect, useState } from 'react';
import { Link2, UserPlus } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog.jsx';
import { FormField, SearchInput, Select } from '../../components/ui/Field.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';
import { RELATIONSHIPS, del, patch, post, qs } from './common.js';

const relationOptions = RELATIONSHIPS.map((r) => ({ value: r, label: r }));
const PERSON = [
  { name: 'fullName', label: 'Full name', required: true, maxLength: 150 },
  {
    name: 'relationship',
    label: 'Relationship',
    type: 'select',
    required: true,
    options: relationOptions,
  },
  { name: 'phone', label: 'Phone', nullable: true, maxLength: 30 },
  { name: 'email', label: 'E-mail', nullable: true, maxLength: 254 },
  { name: 'address', label: 'Address', nullable: true, maxLength: 500 },
  { name: 'occupation', label: 'Occupation', nullable: true, maxLength: 100 },
];

/** Finds a guardian who is already registered (a sibling's parent) and links them. */
function LinkDialog({ open, studentId, onClose, onDone }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState([]);
  const [relationship, setRelationship] = useState('Guardian');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return undefined;
    setText('');
    setFound([]);
    setError('');
    return undefined;
  }, [open]);

  useEffect(() => {
    if (!open || text.trim().length < 2) return undefined;
    let live = true;
    const t = setTimeout(() => {
      api(`/students/guardians/search${qs({ q: text.trim() })}`)
        .then((r) => live && setFound(r.data))
        .catch((e) => live && setError(e.message));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [text, open]);

  async function link(g) {
    setError('');
    try {
      await post(`/${studentId}/guardians`, { guardianId: g.id, relationship });
      onDone();
      onClose();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Link an existing guardian"
      description="For example a sibling's parent."
      footer={
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="space-y-3">
        <SearchInput
          value={text}
          onChange={setText}
          label="Search guardians"
          placeholder="Name or phone"
          className="w-full"
        />
        <FormField label="Relationship to this student">
          {(a) => (
            <Select {...a} value={relationship} onChange={(e) => setRelationship(e.target.value)}>
              {RELATIONSHIPS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </Select>
          )}
        </FormField>
        <ul className="divide-y divide-line/60 text-sm">
          {found.map((g) => (
            <li key={g.id} className="flex items-center justify-between gap-2 py-2">
              <span>
                <span className="font-medium">{g.fullName}</span>
                <span className="text-muted"> {g.phone ? `· ${g.phone}` : ''}</span>
              </span>
              <Button size="sm" variant="secondary" onClick={() => link(g)}>
                Link
              </Button>
            </li>
          ))}
        </ul>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

export function GuardiansTab({ ctx }) {
  const { student: s, canUpdate, reload } = ctx;
  const [dialog, setDialog] = useState(null); // 'new' | 'link' | { edit: guardian }
  const [remove, setRemove] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const guardians = s.guardians ?? [];
  const editing = dialog?.edit;

  async function confirmRemove() {
    setBusy(true);
    setError('');
    try {
      await del(`/${s.id}/guardians/${remove.id}`);
      setRemove(null);
      reload('Guardian removed from this student.');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel
      title="Parents and guardians"
      description="The primary guardian is the first person the school contacts."
      actions={
        canUpdate && (
          <>
            <Button size="sm" variant="secondary" icon={Link2} onClick={() => setDialog('link')}>
              Link existing
            </Button>
            <Button size="sm" icon={UserPlus} onClick={() => setDialog('new')}>
              Add guardian
            </Button>
          </>
        )
      }
    >
      {guardians.length === 0 ? (
        <p className="text-sm text-muted">No guardian recorded.</p>
      ) : (
        <ul className="divide-y divide-line/60">
          {guardians.map((g) => (
            <li key={g.id} className="flex flex-wrap items-start justify-between gap-2 py-3">
              <div className="text-sm">
                <p className="font-medium">
                  {g.fullName} <span className="font-normal text-muted">· {g.relationship}</span>{' '}
                  {g.isPrimary && <StatusBadge tone="success" label="Primary" />}{' '}
                  {g.verified === false && <StatusBadge tone="warning" label="Not verified" />}
                </p>
                <p className="text-muted">
                  {[g.phone, g.email, g.occupation].filter(Boolean).join(' · ') ||
                    'No contact details'}
                </p>
                {g.address && <p className="text-muted">{g.address}</p>}
              </div>
              {canUpdate && (
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => setDialog({ edit: g })}>
                    Edit
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setRemove(g)}>
                    Remove
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <EntityDialog
        open={dialog === 'new'}
        title="Add guardian"
        fields={[...PERSON, { name: 'isPrimary', label: 'Primary guardian', type: 'checkbox' }]}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await post(`/${s.id}/guardians`, b);
          reload('Guardian added.');
        }}
      />
      <EntityDialog
        open={Boolean(editing)}
        title="Edit guardian"
        fields={[...PERSON, { name: 'isPrimary', label: 'Primary guardian', type: 'checkbox' }]}
        initial={editing}
        onClose={() => setDialog(null)}
        onSubmit={async ({ relationship, isPrimary, ...person }) => {
          await patch(`/${s.id}/guardians/${editing.id}`, {
            relationship,
            isPrimary,
            guardian: { version: editing.version, ...person },
          });
          reload('Guardian updated.');
        }}
      />
      <LinkDialog
        open={dialog === 'link'}
        studentId={s.id}
        onClose={() => setDialog(null)}
        onDone={() => reload('Guardian linked.')}
      />
      <ConfirmDialog
        open={Boolean(remove)}
        title="Remove guardian"
        confirmLabel="Remove"
        danger
        busy={busy}
        error={error}
        onCancel={() => {
          setRemove(null);
          setError('');
        }}
        onConfirm={confirmRemove}
      >
        Remove <strong>{remove?.fullName}</strong> from this student? The guardian stays on any
        other student they are linked to.
      </ConfirmDialog>
    </Panel>
  );
}
