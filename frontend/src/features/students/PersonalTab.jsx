import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { Camera, CreditCard, FileText, Pencil } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog } from '../../components/ui/Dialog.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { apiUpload } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';
import { GENDER_LABEL, STATUS_BADGE, fmtDay, patch, post } from './common.js';

const linkCls =
  'inline-flex h-8 items-center gap-1.5 rounded-md border border-line bg-card px-3 text-xs font-medium text-ink hover:bg-surface';

const STATUS_ACTIONS = {
  WITHDRAW: { label: 'Withdraw', title: 'Withdraw student', help: 'Ends the current enrollment.' },
  TRANSFER_OUT: {
    label: 'Transfer out',
    title: 'Transfer to another school',
    help: 'Ends the current enrollment.',
  },
  GRADUATE: { label: 'Graduate', title: 'Mark as graduated', help: 'Ends the current enrollment.' },
};

function Item({ label, children }) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-muted">{label}</dt>
      <dd className="mt-0.5 text-sm text-ink">
        {children || <span className="text-muted">—</span>}
      </dd>
    </div>
  );
}

export function PersonalTab({ ctx }) {
  const { student: s, canUpdate, canEnroll, canArchive, canContacts, reload, bumpPhoto } = ctx;
  const [edit, setEdit] = useState(false);
  const [statusAction, setStatusAction] = useState(null);
  const [confirm, setConfirm] = useState(null); // 'archive' | 'restore' | 'reactivate' | 'keep' | 'drop'
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const fileRef = useRef(null);
  const c = s.contact ?? {};

  const fields = [
    { name: 'firstName', label: 'First name', required: true, maxLength: 100 },
    { name: 'otherNames', label: 'Other names', nullable: true, maxLength: 100 },
    { name: 'lastName', label: 'Last name', required: true, maxLength: 100 },
    { name: 'dateOfBirth', label: 'Date of birth', type: 'date', required: true },
    {
      name: 'gender',
      label: 'Gender',
      type: 'select',
      required: true,
      options: Object.entries(GENDER_LABEL).map(([value, label]) => ({ value, label })),
    },
    { name: 'admissionDate', label: 'Admission date', type: 'date', required: true },
    ...(canContacts
      ? [
          { name: 'address', label: 'Address', nullable: true, maxLength: 500 },
          { name: 'phone', label: 'Phone', nullable: true, maxLength: 30 },
          { name: 'email', label: 'E-mail', nullable: true, maxLength: 254 },
          { name: 'previousSchool', label: 'Previous school', nullable: true, maxLength: 200 },
          { name: 'emergencyName', label: 'Emergency contact', nullable: true, maxLength: 150 },
          { name: 'emergencyPhone', label: 'Emergency phone', nullable: true, maxLength: 30 },
          {
            name: 'emergencyRelationship',
            label: 'Emergency relationship',
            nullable: true,
            maxLength: 40,
          },
        ]
      : []),
  ];
  const CONTACT_KEYS = [
    'address',
    'phone',
    'email',
    'previousSchool',
    'emergencyName',
    'emergencyPhone',
    'emergencyRelationship',
  ];

  async function runConfirm() {
    setBusy(true);
    setError('');
    try {
      if (confirm === 'archive' || confirm === 'restore') {
        await post(`/${s.id}/${confirm}`, { version: s.version });
        setConfirm(null);
        reload(confirm === 'archive' ? 'Student archived.' : 'Student restored.');
      } else if (confirm === 'reactivate') {
        await post(`/${s.id}/status`, { action: 'REACTIVATE' });
        setConfirm(null);
        reload('Student is active again.');
      } else {
        await post(`/${s.id}/resolve-duplicate`, {
          action: confirm === 'keep' ? 'KEEP' : 'ARCHIVE',
        });
        setConfirm(null);
        reload(confirm === 'keep' ? 'Marked as a different student.' : 'Duplicate archived.');
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function uploadPhoto(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      await apiUpload(`/students/${s.id}/photo`, { method: 'PUT', body: file });
      bumpPhoto();
      reload('Photograph saved.');
    } catch (err) {
      setError(err.message);
    }
  }

  const confirmText = {
    archive: [
      'Archive student',
      `Archive ${s.fullName}? They disappear from lists but their records are kept.`,
    ],
    restore: ['Restore student', `Restore ${s.fullName} to the lists?`],
    reactivate: ['Reactivate student', `Make ${s.fullName} an active student again?`],
    keep: ['Keep both records', 'This is a different student: remove the duplicate flag.'],
    drop: [
      'Archive duplicate',
      'Archive this record as a duplicate of the other student. Records are kept.',
    ],
  }[confirm] ?? ['', ''];

  return (
    <div className="space-y-4">
      {s.duplicateOf && (
        <div
          role="status"
          className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning-ink"
        >
          <p>
            Possible duplicate of{' '}
            <Link className="font-medium underline" to={`/students/${s.duplicateOf.id}`}>
              {s.duplicateOf.fullName} ({s.duplicateOf.admissionNo})
            </Link>
            . It was registered with the same name and date of birth.
          </p>
          {canUpdate && (
            <div className="mt-2 flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => setConfirm('keep')}>
                Different student
              </Button>
              <Button size="sm" variant="secondary" onClick={() => setConfirm('drop')}>
                Archive this record
              </Button>
            </div>
          )}
        </div>
      )}

      <Panel
        title="Personal information"
        actions={
          <>
            {canUpdate && !s.archivedAt && (
              <>
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  aria-label="Choose a photograph"
                  onChange={uploadPhoto}
                  tabIndex={-1}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  icon={Camera}
                  onClick={() => fileRef.current?.click()}
                >
                  {s.hasPhoto ? 'Change photo' : 'Add photo'}
                </Button>
                <Button size="sm" variant="secondary" icon={Pencil} onClick={() => setEdit(true)}>
                  Edit
                </Button>
              </>
            )}
            <Link className={linkCls} to={`/students/${s.id}/admission-letter`}>
              <FileText className="size-4" aria-hidden="true" />
              Admission letter
            </Link>
            <Link className={linkCls} to={`/students/${s.id}/id-card`}>
              <CreditCard className="size-4" aria-hidden="true" />
              ID card
            </Link>
          </>
        }
      >
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Item label="Admission number">{s.admissionNo}</Item>
          <Item label="Status">
            <StatusBadge
              tone={STATUS_BADGE[s.status]?.tone}
              label={STATUS_BADGE[s.status]?.label ?? s.status}
            />
            {s.archivedAt && <span className="ms-2 text-xs text-muted">Archived</span>}
          </Item>
          <Item label="Gender">{GENDER_LABEL[s.gender]}</Item>
          <Item label="Date of birth">{fmtDay(s.dateOfBirth)}</Item>
          <Item label="Admission date">{fmtDay(s.admissionDate)}</Item>
          <Item label="Registered">
            {s.source === 'OFFLINE'
              ? 'Offline, on a device'
              : s.source === 'IMPORT'
                ? 'Excel import'
                : 'Online'}
          </Item>
          {canContacts && (
            <>
              <Item label="Address">{c.address}</Item>
              <Item label="Phone">{c.phone}</Item>
              <Item label="E-mail">{c.email}</Item>
              <Item label="Previous school">{c.previousSchool}</Item>
              <Item label="Emergency contact">
                {c.emergencyName &&
                  `${c.emergencyName}${c.emergencyRelationship ? ` (${c.emergencyRelationship})` : ''}${c.emergencyPhone ? ` · ${c.emergencyPhone}` : ''}`}
              </Item>
            </>
          )}
        </dl>
        {!canContacts && (
          <p className="mt-4 text-xs text-muted">
            Contact details are shown only to staff who need them.
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm text-danger">
            {error}
          </p>
        )}
      </Panel>

      {(canEnroll || canArchive) && (
        <Panel
          title="Status"
          description="Leaving the school ends the current enrollment; the history is kept."
        >
          <div className="flex flex-wrap gap-2">
            {canEnroll &&
              !s.archivedAt &&
              s.status === 'ACTIVE' &&
              Object.entries(STATUS_ACTIONS).map(([action, a]) => (
                <Button
                  key={action}
                  size="sm"
                  variant="secondary"
                  onClick={() => setStatusAction(action)}
                >
                  {a.label}
                </Button>
              ))}
            {canEnroll && !s.archivedAt && s.status !== 'ACTIVE' && (
              <Button size="sm" variant="secondary" onClick={() => setConfirm('reactivate')}>
                Reactivate
              </Button>
            )}
            {canArchive && !s.archivedAt && (
              <Button size="sm" variant="secondary" onClick={() => setConfirm('archive')}>
                Archive
              </Button>
            )}
            {canArchive && s.archivedAt && (
              <Button size="sm" variant="secondary" onClick={() => setConfirm('restore')}>
                Restore
              </Button>
            )}
          </div>
        </Panel>
      )}

      <EntityDialog
        open={edit}
        title="Edit student"
        fields={fields}
        initial={{ ...s, ...c }}
        onClose={() => setEdit(false)}
        onSubmit={async (b) => {
          const contact = Object.fromEntries(
            CONTACT_KEYS.filter((k) => k in b).map((k) => [k, b[k]]),
          );
          const identity = Object.fromEntries(
            Object.entries(b).filter(([k]) => !CONTACT_KEYS.includes(k)),
          );
          await patch(`/${s.id}`, {
            version: s.version,
            ...identity,
            ...(Object.keys(contact).length && { contact }),
          });
          reload('Student updated.');
        }}
      />
      <EntityDialog
        open={Boolean(statusAction)}
        title={STATUS_ACTIONS[statusAction]?.title ?? ''}
        description={STATUS_ACTIONS[statusAction]?.help}
        fields={[{ name: 'date', label: 'Effective date', type: 'date' }]}
        submitLabel="Confirm"
        onClose={() => setStatusAction(null)}
        onSubmit={async (b) => {
          await post(`/${s.id}/status`, { action: statusAction, ...b });
          reload('Status updated.');
        }}
      />
      <ConfirmDialog
        open={Boolean(confirm)}
        title={confirmText[0]}
        confirmLabel="Confirm"
        danger={confirm === 'archive' || confirm === 'drop'}
        busy={busy}
        error={error}
        onCancel={() => {
          setConfirm(null);
          setError('');
        }}
        onConfirm={runConfirm}
      >
        {confirmText[1]}
      </ConfirmDialog>
    </div>
  );
}
