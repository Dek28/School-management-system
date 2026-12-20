import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Input, Select } from '../../components/ui/Field.jsx';
import { FilterBar, PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { ErrorState, LoadingBlock } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { AnnouncementsTab } from './AnnouncementsTab.jsx';

const CATEGORY = {
  ANNOUNCEMENT: 'Announcements',
  ATTENDANCE: 'Absence and lateness',
  EXAM: 'Examination timetables',
  RESULTS: 'Published results',
  FEES: 'Outstanding fees',
  PAYMENT: 'Payments received',
  CALENDAR: 'School events',
};
// "Sent" means handed to the mail service: nothing can confirm that it arrived.
const DELIVERY = {
  QUEUED: { tone: 'warning', label: 'Queued' },
  SENDING: { tone: 'warning', label: 'Sending' },
  SENT: { tone: 'success', label: 'Sent' },
  FAILED: { tone: 'danger', label: 'Failed' },
  SKIPPED: { tone: 'neutral', label: 'Not sent' },
  CANCELLED: { tone: 'neutral', label: 'Cancelled' },
};

/** Runs a change and shows what went wrong, if anything did. */
function useChange() {
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const run = async (path, options, done, message) => {
    setError('');
    setNotice('');
    try {
      const { data } = await api(path, options);
      setNotice(typeof message === 'function' ? message(data) : (message ?? ''));
      await done?.();
    } catch (err) {
      setError(err.message);
    }
  };
  const feedback = (
    <>
      {notice && <Alert kind="success">{notice}</Alert>}
      {error && <Alert>{error}</Alert>}
    </>
  );
  return { run, feedback };
}

function Loading({ state }) {
  if (state.error) return <ErrorState error={state.error} onRetry={state.reload} />;
  return <LoadingBlock />;
}

function Inbox() {
  const inbox = useApi('/communication/notifications');
  const change = useChange();
  if (!inbox.data) return <Loading state={inbox} />;
  return (
    <Panel
      title="My messages"
      description={`${inbox.data.unread} unread`}
      actions={
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            change.run('/communication/notifications/read-all', { method: 'POST' }, inbox.reload)
          }
        >
          Mark all as read
        </Button>
      }
    >
      {change.feedback}
      {inbox.data.items.length === 0 && <p className="text-sm text-muted">No messages yet.</p>}
      <ul className="divide-y divide-line/60">
        {inbox.data.items.map((n) => (
          <li key={n.id} className="py-2 text-sm">
            <span className={n.read ? '' : 'font-semibold'}>{n.subject}</span>
            <span className="block text-xs text-muted">
              {new Date(n.createdAt).toLocaleString()} · {CATEGORY[n.category]}
            </span>
            <span className="block whitespace-pre-wrap">{n.body}</span>
            {n.link && n.link !== '/communication' && (
              <Link className="text-primary underline" to={n.link}>
                Open
              </Link>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Preferences() {
  const prefs = useApi('/communication/preferences');
  const change = useChange();
  if (!prefs.data) return <Loading state={prefs} />;
  const toggle = (row, field) =>
    change.run(
      '/communication/preferences',
      { method: 'PUT', body: { preferences: [{ ...row, [field]: !row[field] }] } },
      prefs.reload,
      'Saved.',
    );
  return (
    <Panel title="What I want to receive" bodyClassName="p-0">
      <div className="px-4 pt-2">{change.feedback}</div>
      <table className="w-full text-sm">
        <thead className="border-b border-line text-xs text-muted">
          <tr>
            <th className="px-4 py-2 text-start">About</th>
            <th className="px-4 py-2 text-start">In the app</th>
            <th className="px-4 py-2 text-start">E-mail</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {prefs.data.map((row) => (
            <tr key={row.category}>
              <td className="px-4 py-2">{CATEGORY[row.category]}</td>
              {['inApp', 'email'].map((field) => (
                <td key={field} className="px-4 py-2">
                  <input
                    type="checkbox"
                    aria-label={`${CATEGORY[row.category]}: ${field === 'inApp' ? 'in the app' : 'e-mail'}`}
                    checked={row[field]}
                    onChange={() => toggle(row, field)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

function TemplateForm({ template, reload, run }) {
  const [subject, setSubject] = useState(template.subject);
  const [body, setBody] = useState(template.body);
  return (
    <Panel
      title={template.event}
      description={`Placeholders: ${template.placeholders.map((p) => `{{${p}}}`).join(' ')}`}
    >
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            `/communication/templates/${template.event}`,
            { method: 'PUT', body: { subject, body, version: template.version } },
            reload,
            'Saved. New messages use this wording.',
          );
        }}
      >
        <Input
          aria-label={`${template.event} subject`}
          value={subject}
          maxLength={150}
          onChange={(e) => setSubject(e.target.value)}
        />
        <textarea
          aria-label={`${template.event} message`}
          rows={2}
          maxLength={1000}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm"
        />
        <Button type="submit" size="sm" variant="secondary">
          Save
        </Button>
      </form>
    </Panel>
  );
}

function Templates() {
  const list = useApi('/communication/templates');
  const change = useChange();
  if (!list.data) return <Loading state={list} />;
  return (
    <div className="space-y-3">
      {change.feedback}
      {list.data.map((t) => (
        <TemplateForm
          key={`${t.event}-${t.version}`}
          template={t}
          reload={list.reload}
          run={change.run}
        />
      ))}
    </div>
  );
}

function Delivery() {
  const { me } = useAuth();
  const [status, setStatus] = useState('');
  const [examId, setExamId] = useState('');
  const list = useApi(`/communication/deliveries${status ? `?status=${status}` : ''}`);
  const exams = useApi(me.permissions.includes('results.read') ? '/exams' : null);
  const change = useChange();
  const post = (path, body, message) =>
    change.run(path, { method: 'POST', body }, list.reload, message);

  return (
    <div className="space-y-3">
      {change.feedback}
      <Panel title="Send reminders" description="The same reminder is never sent twice.">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            onClick={() =>
              post(
                '/communication/triggers/fee-reminders',
                undefined,
                (d) => `${d.invoices} overdue invoice(s); ${d.messages} new message(s).`,
              )
            }
          >
            Remind about overdue fees
          </Button>
          {exams.data?.length > 0 && (
            <>
              <Select
                aria-label="Examination"
                value={examId}
                onChange={(e) => setExamId(e.target.value)}
                className="w-auto!"
              >
                <option value="">Choose an examination</option>
                {exams.data.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </Select>
              <Button
                size="sm"
                variant="secondary"
                disabled={!examId}
                onClick={() =>
                  post(
                    '/communication/triggers/exam-schedule',
                    { examId },
                    (d) => `${d.messages} new message(s).`,
                  )
                }
              >
                Send its timetable
              </Button>
            </>
          )}
        </div>
      </Panel>
      <FilterBar>
        <Select
          aria-label="Delivery status"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="w-auto!"
        >
          <option value="">All outgoing messages</option>
          {Object.entries(DELIVERY).map(([key, s]) => (
            <option key={key} value={key}>
              {s.label}
            </option>
          ))}
        </Select>
      </FilterBar>
      {!list.data ? (
        <Loading state={list} />
      ) : (
        <Panel
          title="E-mail and SMS"
          description="Sent means handed to the mail service. No SMS provider is connected."
          bodyClassName="p-0 overflow-x-auto"
        >
          <table className="w-full text-sm">
            <thead className="border-b border-line text-xs text-muted">
              <tr>
                {['To', 'Message', 'Channel', 'Status', ''].map((h) => (
                  <th key={h} className="px-3 py-2 text-start">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line/60">
              {list.data.items.map((n) => (
                <tr key={n.id}>
                  <td className="px-3 py-2">{n.recipientName}</td>
                  <td className="px-3 py-2">{n.subject}</td>
                  <td className="px-3 py-2">{n.channel === 'EMAIL' ? 'E-mail' : n.channel}</td>
                  <td className="px-3 py-2">
                    <StatusBadge {...DELIVERY[n.status]} />
                    {n.lastError && <span className="block text-xs text-muted">{n.lastError}</span>}
                  </td>
                  <td className="px-3 py-2">
                    {n.status === 'FAILED' && (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          post(
                            `/communication/deliveries/${n.id}/retry`,
                            undefined,
                            'Queued again.',
                          )
                        }
                      >
                        Retry
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data.items.length === 0 && (
            <p className="px-3 py-3 text-sm text-muted">Nothing here.</p>
          )}
        </Panel>
      )}
    </div>
  );
}

export function CommunicationPage() {
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const online = !me.offlineSession;
  const manage = online && me.permissions.includes('notifications.manage');
  const tabs = [
    { key: 'announcements', label: 'Announcements', View: AnnouncementsTab },
    ...(online
      ? [
          { key: 'inbox', label: 'My messages', View: Inbox },
          { key: 'preferences', label: 'Preferences', View: Preferences },
        ]
      : []),
    ...(manage
      ? [
          { key: 'templates', label: 'Message wording', View: Templates },
          { key: 'delivery', label: 'Delivery', View: Delivery },
        ]
      : []),
  ];
  const tab = tabs.find((t) => t.key === params.get('tab')) ?? tabs[0];

  return (
    <>
      <PageHeader title="Communication" description="Announcements and messages from the school." />
      <div role="tablist" className="mb-3 flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab.key === t.key}
            onClick={() => setParams({ tab: t.key })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              tab.key === t.key ? 'border-primary text-primary' : 'border-transparent text-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      <tab.View />
    </>
  );
}
