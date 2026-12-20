import { SYNC_STATES } from '@sms/shared';
import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { createRepository } from '../../offline/repository.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Input, Select } from '../../components/ui/Field.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { ErrorState, LoadingBlock } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';

const AUDIENCES = [
  ['EVERYONE', 'Everyone'],
  ['STAFF', 'Staff'],
  ['PARENTS', 'Parents'],
  ['STUDENTS', 'Students'],
  ['CLASS', 'One class'],
];
const audienceLabel = (a) =>
  a.className ?? AUDIENCES.find(([key]) => key === a.audience)?.[1] ?? a.audience;
const STATE = {
  DRAFT: { tone: 'neutral', label: 'Draft' },
  SCHEDULED: { tone: 'warning', label: 'Scheduled' },
  PUBLISHED: { tone: 'success', label: 'Published' },
  WITHDRAWN: { tone: 'danger', label: 'Withdrawn' },
};
const blank = (audience) => ({ title: '', body: '', audience, classId: '', publishAt: '' });

/** Class names and announcements waiting on this device, from its local database. */
function useLocal() {
  const { db } = useOffline();
  const [state, setState] = useState({ classes: [], queued: [] });
  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(async () => {
      const [config, rows, ops] = await Promise.all([
        db.schoolConfig.toArray(),
        db.announcementsQueued.toArray(),
        db.outbox.where('entityType').equals('announcement.request').toArray(),
      ]);
      const errors = new Map(ops.filter((o) => o.lastError).map((o) => [o.entityId, o.lastError]));
      const grades = new Map(
        config.filter((c) => c.entityType === 'academic.grade').map((g) => [g.id, g.name]),
      );
      return {
        classes: config
          .filter((c) => c.entityType === 'academic.class' && !c.archivedAt)
          .map((c) => ({
            id: c.id,
            name: [grades.get(c.gradeLevelId), c.name].filter(Boolean).join(' – '),
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        queued: rows
          .filter((r) => r._syncState !== SYNC_STATES.CONFIRMED)
          .map((r) => ({ ...r, error: errors.get(r.id) })),
      };
    }).subscribe({ next: setState, error: () => {} });
    return () => sub.unsubscribe();
  }, [db]);
  return state;
}

function Compose({ manage, onDone }) {
  const { me } = useAuth();
  const { db, profile, syncNow } = useOffline();
  const { classes } = useLocal();
  const online = !me.offlineSession;
  const first = manage ? 'EVERYONE' : 'CLASS';
  const [form, setForm] = useState(blank(first));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (name) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [name]: value }));
    setError('');
  };

  async function send(draft) {
    if (!form.title.trim() || !form.body.trim()) return setError('Write a title and a message');
    if (form.audience === 'CLASS' && !form.classId) return setError('Choose a class');
    const body = {
      title: form.title.trim(),
      body: form.body.trim(),
      audience: form.audience,
      classId: form.audience === 'CLASS' ? form.classId : null,
      publishAt: form.publishAt ? new Date(form.publishAt).toISOString() : null,
    };
    setBusy(true);
    try {
      if (online) {
        await api('/communication/announcements', { method: 'POST', body: { ...body, draft } });
        onDone(draft ? 'Saved as a draft.' : 'Accepted by the server.');
      } else {
        const repo = createRepository(db, {
          table: 'announcementsQueued',
          entityType: 'announcement.request',
          deviceId: profile.deviceId,
        });
        await repo.create({ id: crypto.randomUUID(), ...body });
        syncNow();
        onDone('Queued on this device. It has NOT been sent yet.');
      }
      setForm(blank(first));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
    return undefined;
  }

  return (
    <Panel
      title="Write an announcement"
      description={
        online ? undefined : 'No connection: it waits on this device and is sent when you are back.'
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send(false);
        }}
        className="space-y-3"
      >
        <FormField label="Title" required>
          {(a) => <Input {...a} maxLength={150} value={form.title} onChange={set('title')} />}
        </FormField>
        <FormField label="Message" required>
          {(a) => (
            <textarea
              {...a}
              rows={4}
              maxLength={4000}
              value={form.body}
              onChange={set('body')}
              className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm"
            />
          )}
        </FormField>
        <div className="grid gap-3 sm:grid-cols-3">
          <FormField label="Audience">
            {(a) => (
              <Select {...a} value={form.audience} onChange={set('audience')}>
                {AUDIENCES.filter(([key]) => manage || key === 'CLASS').map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          {form.audience === 'CLASS' && (
            <FormField label="Class" required>
              {(a) => (
                <Select {...a} value={form.classId} onChange={set('classId')}>
                  <option value="">Choose a class</option>
                  {classes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </Select>
              )}
            </FormField>
          )}
          <FormField label="Send later (optional)">
            {(a) => (
              <Input
                {...a}
                type="datetime-local"
                value={form.publishAt}
                onChange={set('publishAt')}
              />
            )}
          </FormField>
        </div>
        {error && <Alert>{error}</Alert>}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>
            {online ? (form.publishAt ? 'Schedule' : 'Publish') : 'Queue'}
          </Button>
          {online && (
            <Button type="button" variant="secondary" disabled={busy} onClick={() => send(true)}>
              Save draft
            </Button>
          )}
        </div>
      </form>
    </Panel>
  );
}

export function AnnouncementsTab() {
  const { me } = useAuth();
  const online = !me.offlineSession;
  const manage = me.permissions.includes('announcements.manage');
  const author = manage || me.permissions.includes('announcements.class');
  const list = useApi(online ? '/communication/announcements' : null);
  const { queued } = useLocal();
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const { reload } = list;
  // A queued announcement reaching the server should appear in the list.
  const waiting = queued.length;
  useEffect(() => {
    reload();
  }, [waiting, reload]);

  async function change(a, action) {
    setError('');
    try {
      await api(`/communication/announcements/${a.id}/${action}`, {
        method: 'POST',
        body: { version: a.version },
      });
      reload();
    } catch (err) {
      setError(err.message);
    }
  }
  const mine = (a) => manage || a.authorId === me.user.id;

  return (
    <div className="space-y-3">
      {notice && <Alert kind="success">{notice}</Alert>}
      {error && <Alert>{error}</Alert>}
      {author && (
        <Compose
          manage={manage}
          onDone={(message) => {
            setNotice(message);
            reload();
          }}
        />
      )}
      {queued.length > 0 && (
        <Panel title="Waiting on this device">
          <ul className="space-y-2 text-sm">
            {queued.map((q) => (
              <li key={q.id}>
                <StatusBadge tone="warning" label="Queued, not sent" /> <strong>{q.title}</strong>
                {q.error && <span className="block text-xs text-danger">{q.error}</span>}
              </li>
            ))}
          </ul>
        </Panel>
      )}
      {!online && (
        <p className="text-sm text-muted">Published announcements can be read with a connection.</p>
      )}
      {list.loading && !list.data && <LoadingBlock />}
      {list.error && <ErrorState error={list.error} onRetry={reload} />}
      {list.data?.length === 0 && <p className="text-sm text-muted">No announcements yet.</p>}
      {(list.data ?? []).map((a) => (
        <Panel
          key={a.id}
          title={a.title}
          description={`${audienceLabel(a)} · ${new Date(a.publishedAt ?? a.publishAt ?? a.createdAt).toLocaleString()}`}
          actions={
            <>
              {a.status !== 'PUBLISHED' && <StatusBadge {...STATE[a.status]} />}
              {mine(a) && author && (a.status === 'DRAFT' || a.status === 'SCHEDULED') && (
                <Button size="sm" onClick={() => change(a, 'publish')}>
                  Publish now
                </Button>
              )}
              {mine(a) && author && a.status !== 'WITHDRAWN' && (
                <Button size="sm" variant="secondary" onClick={() => change(a, 'withdraw')}>
                  Withdraw
                </Button>
              )}
            </>
          }
        >
          <p className="text-sm whitespace-pre-wrap">{a.body}</p>
        </Panel>
      ))}
    </div>
  );
}
