import { useEffect, useMemo, useState } from 'react';
import { Building2, CheckCircle2, PauseCircle } from 'lucide-react';
import { SUPPORTED_LANGUAGES } from '@sms/shared';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Button } from '../../components/ui/Button.jsx';
import {
  FormField,
  Input,
  Select,
  Textarea,
  fieldErrors,
  formErrorText,
} from '../../components/ui/Field.jsx';
import { DataTable, Pagination } from '../../components/ui/DataTable.jsx';
import { ConfirmDialog, Dialog } from '../../components/ui/Dialog.jsx';
import { FilterBar, PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { errorText } from '../../components/ui/Card.jsx';

const PAGE_SIZE = 25;
const LANG = { en: 'English', so: 'Somali', ar: 'Arabic' };
const TYPE = { PRIMARY: 'Primary', SECONDARY: 'Secondary', COMBINED: 'Combined' };
// Fields the register form shows next to their input (API paths).
const SHOWN_FIELDS = [
  'code',
  'name',
  'type',
  'email',
  'phone',
  'city',
  'country',
  'timezone',
  'defaultLanguage',
  'defaultCurrency',
  'administrator.fullName',
  'administrator.email',
];
const BLANK = {
  code: '',
  name: '',
  type: 'PRIMARY',
  email: '',
  phone: '',
  city: '',
  country: '',
  timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  defaultLanguage: 'en',
  defaultCurrency: '',
  adminName: '',
  adminEmail: '',
};

function RegisterDialog({ open, onClose, onDone }) {
  const [f, setF] = useState(BLANK);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setF(BLANK);
      setErrors({});
      setError('');
    }
  }, [open]);

  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const opt = (v) => (v.trim() ? v.trim() : undefined);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setError('');
    try {
      const res = await api('/platform/schools', {
        method: 'POST',
        body: {
          code: f.code,
          name: f.name,
          type: f.type,
          email: opt(f.email),
          phone: opt(f.phone),
          city: opt(f.city),
          country: f.country,
          timezone: f.timezone,
          defaultLanguage: f.defaultLanguage,
          defaultCurrency: f.defaultCurrency,
          administrator: { fullName: f.adminName, email: f.adminEmail },
        },
      });
      onDone(`${res.data.name} registered. An invitation was sent to ${f.adminEmail}.`);
    } catch (err) {
      const fe = fieldErrors(err);
      fe.adminName = fe['administrator.fullName'];
      fe.adminEmail = fe['administrator.email'];
      setErrors(fe);
      setError(formErrorText(err, SHOWN_FIELDS));
    } finally {
      setBusy(false);
    }
  }

  const text = (k, label, props = {}) => (
    <FormField label={label} required={props.required} error={errors[k]} hint={props.hint}>
      {(a) => <Input {...a} value={f[k]} error={errors[k]} onChange={set(k)} {...props.input} />}
    </FormField>
  );

  return (
    <Dialog
      open={open}
      onClose={busy ? undefined : onClose}
      size="lg"
      title="Register school"
      description="The school starts in Pending setup. Its first administrator receives an invitation e-mail."
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form="register-school" busy={busy}>
            Register school
          </Button>
        </>
      }
    >
      <form id="register-school" onSubmit={submit} noValidate className="space-y-5">
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-semibold text-ink">School</legend>
          {text('name', 'Name', { required: true })}
          {text('code', 'Code', {
            required: true,
            hint: 'Letters, digits and dashes, e.g. SCH-01',
            input: { maxLength: 20 },
          })}
          <FormField label="Type" required error={errors.type}>
            {(a) => (
              <Select {...a} value={f.type} onChange={set('type')}>
                {Object.entries(TYPE).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          {text('email', 'E-mail', { input: { type: 'email' } })}
          {text('phone', 'Phone')}
          {text('city', 'City')}
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-semibold text-ink">Locale</legend>
          {text('country', 'Country code', {
            required: true,
            hint: 'Two letters, e.g. SO',
            input: { maxLength: 2 },
          })}
          {text('defaultCurrency', 'Currency code', {
            required: true,
            hint: 'Three letters, e.g. USD',
            input: { maxLength: 3 },
          })}
          {text('timezone', 'Time zone', {
            required: true,
            hint: 'IANA name, e.g. Africa/Mogadishu',
          })}
          <FormField label="Default language" required error={errors.defaultLanguage}>
            {(a) => (
              <Select {...a} value={f.defaultLanguage} onChange={set('defaultLanguage')}>
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {LANG[l] ?? l}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
        </fieldset>
        <fieldset className="grid gap-4 sm:grid-cols-2">
          <legend className="mb-2 text-sm font-semibold text-ink">First administrator</legend>
          {text('adminName', 'Full name', { required: true })}
          {text('adminEmail', 'E-mail', { required: true, input: { type: 'email' } })}
        </fieldset>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}

export function SchoolsPage() {
  const { me } = useAuth();
  const canManage = me.platformPermissions.includes('platform.schools.manage');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [registering, setRegistering] = useState(false);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState(null); // { school, to }
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => setPage(1), [status]);
  const path = useMemo(() => {
    const p = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
    if (status) p.set('status', status);
    return `/platform/schools?${p}`;
  }, [page, status]);
  const list = useApi(path);

  async function changeStatus() {
    const { school, to } = pending;
    setBusy(true);
    setError('');
    try {
      await api(`/platform/schools/${school.id}/${to}`, {
        method: 'POST',
        body: to === 'suspend' ? { reason: reason.trim() } : {},
      });
      setPending(null);
      setNotice(to === 'suspend' ? `${school.name} suspended.` : `${school.name} activated.`);
      list.reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const ask = (school, to) => {
    setReason('');
    setError('');
    setPending({ school, to });
  };

  return (
    <>
      <PageHeader
        title="Schools"
        description="Every school registered on the platform"
        actions={
          canManage && (
            <Button icon={Building2} onClick={() => setRegistering(true)}>
              Register school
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
      <FilterBar>
        <Select
          aria-label="Filter by status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="w-full sm:w-48"
        >
          <option value="">All statuses</option>
          <option value="PENDING_SETUP">Pending setup</option>
          <option value="ACTIVE">Active</option>
          <option value="SUSPENDED">Suspended</option>
        </Select>
      </FilterBar>
      <Panel bodyClassName="p-0">
        <DataTable
          caption="Schools"
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          rows={list.data}
          empty={
            <EmptyState
              title={status ? 'No schools with this status' : 'No schools registered yet'}
            />
          }
          columns={[
            {
              key: 'name',
              header: 'School',
              cell: (s) => (
                <span className="font-medium">
                  {s.name}
                  <span className="block text-xs font-normal text-muted sm:hidden">{s.code}</span>
                </span>
              ),
            },
            { key: 'code', header: 'Code', hideBelow: 'sm' },
            { key: 'type', header: 'Type', hideBelow: 'md', cell: (s) => TYPE[s.type] ?? s.type },
            { key: 'status', header: 'Status', cell: (s) => <StatusBadge status={s.status} /> },
            {
              key: 'registeredAt',
              header: 'Registered',
              hideBelow: 'lg',
              cell: (s) => new Date(s.registeredAt).toLocaleDateString(),
            },
            {
              key: 'actions',
              header: <span className="sr-only">Actions</span>,
              className: 'text-end',
              cell: (s) =>
                canManage &&
                (s.status === 'ACTIVE' ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={PauseCircle}
                    onClick={() => ask(s, 'suspend')}
                    aria-label={`Suspend ${s.name}`}
                  >
                    <span className="hidden sm:inline">Suspend</span>
                  </Button>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={CheckCircle2}
                    onClick={() => ask(s, 'activate')}
                    aria-label={`Activate ${s.name}`}
                  >
                    <span className="hidden sm:inline">Activate</span>
                  </Button>
                )),
            },
          ]}
        />
        {list.meta && list.meta.total > 0 && (
          <div className="border-t border-line">
            <Pagination page={page} pageSize={PAGE_SIZE} total={list.meta.total} onPage={setPage} />
          </div>
        )}
      </Panel>

      <RegisterDialog
        open={registering}
        onClose={() => setRegistering(false)}
        onDone={(msg) => {
          setRegistering(false);
          setNotice(msg);
          list.reload();
        }}
      />
      <ConfirmDialog
        open={Boolean(pending)}
        title={
          pending?.to === 'suspend'
            ? `Suspend ${pending.school.name}?`
            : `Activate ${pending?.school.name ?? ''}?`
        }
        confirmLabel={pending?.to === 'suspend' ? 'Suspend school' : 'Activate school'}
        danger={pending?.to === 'suspend'}
        busy={busy}
        error={error}
        onCancel={() => setPending(null)}
        onConfirm={changeStatus}
      >
        {pending?.to === 'suspend' ? (
          <>
            <p>
              Members of this school lose access immediately, until it is reactivated. No data is
              deleted.
            </p>
            <FormField label="Reason" required className="mt-3">
              {(a) => (
                <Textarea
                  {...a}
                  rows={2}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </FormField>
          </>
        ) : (
          <p>Members of this school will be able to sign in.</p>
        )}
      </ConfirmDialog>
    </>
  );
}
