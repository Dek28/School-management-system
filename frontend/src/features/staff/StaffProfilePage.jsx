import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Upload } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api, apiDownload, apiUpload } from '../../services/apiClient.js';
import { useApi } from '../../hooks/useApi.js';
import { EntityDialog } from '../academics/forms.jsx';
import { fmtDay } from '../academics/common.js';
import { StudentPhoto } from '../students/StudentPhoto.jsx';
import { AccountPanel } from './AccountPanel.jsx';
import {
  CATEGORY_LABEL,
  CONTRACT_LABEL,
  FILE_LABEL,
  LEFT,
  STAFF_STATUS,
  options,
} from './common.js';

const CONTACT_KEYS = [
  'phone',
  'email',
  'address',
  'emergencyName',
  'emergencyPhone',
  'emergencyRelationship',
];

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

function Documents({ staffId }) {
  const files = useApi(`/staff/${staffId}/files`);
  const [category, setCategory] = useState('CONTRACT');
  const [error, setError] = useState('');
  const input = useRef(null);

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      await apiUpload(
        `/staff/${staffId}/files?category=${category}&name=${encodeURIComponent(file.name)}`,
        { body: file },
      );
      files.reload();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <Panel
      title="Documents"
      description="PDF, JPEG, PNG or WebP, up to 5 MB each."
      actions={
        <>
          <select
            aria-label="Document type"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-8 rounded-md border border-line bg-card px-2 text-xs"
          >
            {options(FILE_LABEL).map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          <input
            ref={input}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-label="Choose a document"
            tabIndex={-1}
            onChange={upload}
          />
          <Button size="sm" icon={Upload} onClick={() => input.current?.click()}>
            Upload
          </Button>
        </>
      }
    >
      {(error || files.error) && (
        <p role="alert" className="mb-2 text-sm text-danger">
          {error || files.error.message}
        </p>
      )}
      {files.data?.length ? (
        <ul className="divide-y divide-line/60 text-sm">
          {files.data.map((f) => (
            <li key={f.id} className="flex items-center justify-between gap-2 py-2">
              <span>
                {f.fileName} <span className="text-muted">· {FILE_LABEL[f.category]}</span>
              </span>
              <Button
                size="sm"
                variant="secondary"
                onClick={() =>
                  apiDownload(`/staff/${staffId}/files/${f.id}`, f.fileName).catch((err) =>
                    setError(err.message),
                  )
                }
              >
                Download
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No documents yet.</p>
      )}
    </Panel>
  );
}

function Photo({ s, reload }) {
  const canEdit = useAuth().me.permissions.includes('staff.update');
  const input = useRef(null);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState('');

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    try {
      await apiUpload(`/staff/${s.id}/photo`, { method: 'PUT', body: file });
      setVersion((v) => v + 1);
      reload('Photograph saved.');
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3">
      <StudentPhoto student={s} base="/staff" version={version} />
      {canEdit && !s.archivedAt && (
        <>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-label="Choose a photograph"
            tabIndex={-1}
            onChange={upload}
          />
          <Button size="sm" variant="secondary" onClick={() => input.current?.click()}>
            {s.hasPhoto ? 'Change photograph' : 'Add photograph'}
          </Button>
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

function Profile({ s, reload }) {
  const { me } = useAuth();
  const can = (p) => me.permissions.includes(p);
  const [dialog, setDialog] = useState(null); // 'edit' | 'status' | 'qualification' | 'position'
  const c = s.contact ?? {};
  const left = LEFT.includes(s.status);
  const departments = useApi(can('staff.update') ? '/staff/departments' : null);
  const deptOptions = (departments.data ?? [])
    .filter((d) => !d.archivedAt)
    .map((d) => ({ value: d.id, label: d.name }));
  const post = (path, body) => api(`/staff/${s.id}${path}`, { method: 'POST', body });

  const editFields = [
    { name: 'firstName', label: 'First name', required: true, maxLength: 100 },
    { name: 'otherNames', label: 'Other names', nullable: true, maxLength: 100 },
    { name: 'lastName', label: 'Last name', required: true, maxLength: 100 },
    {
      name: 'category',
      label: 'Category',
      type: 'select',
      required: true,
      options: options(CATEGORY_LABEL),
    },
    { name: 'dateOfBirth', label: 'Date of birth', type: 'date', nullable: true },
    { name: 'specialization', label: 'Specialization', nullable: true, maxLength: 200 },
    ...(can('staff.contacts.read')
      ? [
          { name: 'phone', label: 'Phone', nullable: true, maxLength: 30 },
          { name: 'email', label: 'E-mail', nullable: true, maxLength: 254 },
          { name: 'address', label: 'Address', nullable: true, maxLength: 500 },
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

  return (
    <div className="space-y-4">
      <Panel
        title="Details"
        actions={
          <>
            {can('staff.update') && !left && !s.archivedAt && (
              <>
                <Button size="sm" variant="secondary" onClick={() => setDialog('edit')}>
                  Edit
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setDialog('status')}>
                  Change status
                </Button>
              </>
            )}
          </>
        }
      >
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Item label="Employee number">{s.employeeNo}</Item>
          <Item label="Status">
            <StatusBadge tone={STAFF_STATUS[s.status].tone} label={STAFF_STATUS[s.status].label} />
          </Item>
          <Item label="Category">{CATEGORY_LABEL[s.category]}</Item>
          <Item label="Job title">{s.jobTitle}</Item>
          <Item label="Department">{s.department?.name}</Item>
          <Item label="Employed since">{fmtDay(s.employmentDate)}</Item>
          <Item label="Specialization">{s.specialization}</Item>
          {s.contact && (
            <>
              <Item label="Phone">{c.phone}</Item>
              <Item label="E-mail">{c.email}</Item>
              <Item label="Address">{c.address}</Item>
              <Item label="Emergency contact">
                {[c.emergencyName, c.emergencyPhone].filter(Boolean).join(' · ')}
              </Item>
            </>
          )}
        </dl>
      </Panel>

      {s.teaching && (
        <Panel
          title="Teaching and workload"
          description="Assignments are made on the Academics page. Workload counts years that are not closed."
        >
          <p className="text-sm">
            <strong>{s.teaching.workload.classes}</strong> class(es),{' '}
            <strong>{s.teaching.workload.subjects}</strong> subject(s),{' '}
            <strong>{s.teaching.workload.assignments}</strong> assignment(s)
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {s.teaching.classTeacherOf.map((x) => (
              <li key={x.classId}>
                Class teacher of {x.className} <span className="text-muted">{x.academicYear}</span>
              </li>
            ))}
            {s.teaching.subjects.map((x) => (
              <li key={x.assignmentId}>
                {x.subject}, {x.className} <span className="text-muted">{x.academicYear}</span>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <Panel
        title="Employment history"
        actions={
          can('staff.update') &&
          !left && (
            <Button size="sm" variant="secondary" onClick={() => setDialog('position')}>
              New position
            </Button>
          )
        }
      >
        <ul className="space-y-1 text-sm">
          {s.employments.map((e) => (
            <li key={e.id}>
              <span className="font-medium">{e.position}</span>
              <span className="text-muted">
                {' · '}
                {CONTRACT_LABEL[e.contractType]}
                {e.department ? ` · ${e.department}` : ''} · {fmtDay(e.startDate)} →{' '}
                {e.endDate ? fmtDay(e.endDate) : 'current'}
              </span>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel
        title="Qualifications"
        actions={
          can('staff.update') && (
            <Button size="sm" variant="secondary" onClick={() => setDialog('qualification')}>
              Add qualification
            </Button>
          )
        }
      >
        {s.qualifications.length ? (
          <ul className="space-y-1 text-sm">
            {s.qualifications.map((q) => (
              <li key={q.id}>
                <span className="font-medium">{q.title}</span>
                <span className="text-muted">
                  {q.institution ? ` · ${q.institution}` : ''}
                  {q.yearAwarded ? ` · ${q.yearAwarded}` : ''}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted">None recorded.</p>
        )}
      </Panel>

      <AccountPanel
        base={`/staff/${s.id}`}
        account={s.account}
        defaultEmail={c.email}
        canManage={can('staff.accounts')}
        askRole
        help="Teaching assignments are made to this account."
        onChange={reload}
      />

      {can('staff.documents') && <Documents staffId={s.id} />}

      <EntityDialog
        open={dialog === 'edit'}
        title="Edit staff member"
        fields={editFields}
        initial={{ ...s, ...c }}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          const contact = Object.fromEntries(
            CONTACT_KEYS.filter((k) => k in b).map((k) => [k, b[k]]),
          );
          const rest = Object.fromEntries(
            Object.entries(b).filter(([k]) => !CONTACT_KEYS.includes(k)),
          );
          await api(`/staff/${s.id}`, {
            method: 'PATCH',
            body: { version: s.version, ...rest, ...(Object.keys(contact).length && { contact }) },
          });
          reload('Saved.');
        }}
      />
      <EntityDialog
        open={dialog === 'status'}
        title="Change status"
        description="Resigned, terminated and retired are final: they close the current position and suspend the login."
        fields={[
          {
            name: 'status',
            label: 'New status',
            type: 'select',
            required: true,
            emptyLabel: 'Choose…',
            options: options(STAFF_STATUS).filter((o) => o.value !== s.status),
          },
          { name: 'date', label: 'Effective date', type: 'date' },
        ]}
        submitLabel="Confirm"
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          const res = await post('/status', b);
          reload(['Status updated.', res.data.accountNotice].filter(Boolean).join(' '));
        }}
      />
      <EntityDialog
        open={dialog === 'position'}
        title="New position"
        description="The current record is closed and kept."
        fields={[
          { name: 'position', label: 'Position', required: true, maxLength: 100 },
          {
            name: 'departmentId',
            label: 'Department',
            type: 'select',
            emptyLabel: 'None',
            options: deptOptions,
          },
          {
            name: 'contractType',
            label: 'Contract',
            type: 'select',
            required: true,
            default: 'PERMANENT',
            options: options(CONTRACT_LABEL),
          },
          { name: 'startDate', label: 'Start date', type: 'date', required: true },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await post('/employments', b);
          reload('Position recorded.');
        }}
      />
      <EntityDialog
        open={dialog === 'qualification'}
        title="Add qualification"
        fields={[
          { name: 'title', label: 'Title', required: true, maxLength: 150 },
          { name: 'institution', label: 'Institution', maxLength: 150 },
          { name: 'yearAwarded', label: 'Year awarded', type: 'number', min: 1900, max: 2100 },
        ]}
        onClose={() => setDialog(null)}
        onSubmit={async (b) => {
          await post('/qualifications', b);
          reload('Qualification added.');
        }}
      />
    </div>
  );
}

export function StaffProfilePage() {
  const { id } = useParams();
  const state = useApi(`/staff/${id}`);
  const [notice, setNotice] = useState('');
  const reload = (message) => {
    setNotice(message ?? '');
    state.reload();
  };
  return (
    <>
      <Link
        to="/staff"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All staff
      </Link>
      {notice && (
        <div className="mb-3">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}
      <AsyncContent state={state}>
        {(s) =>
          s && (
            <>
              <PageHeader title={s.fullName} description={s.employeeNo} />
              <Photo s={s} reload={reload} />
              <Profile s={s} reload={reload} />
            </>
          )
        }
      </AsyncContent>
    </>
  );
}
