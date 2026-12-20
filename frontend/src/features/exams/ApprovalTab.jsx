import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { LoadingBlock } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';
import { MARK_LABEL, PAPER_STATUS } from './common.js';

/** The buttons offered for a paper, by status and permission. */
export function actionsFor(status, can) {
  const list = [];
  if (status === 'SUBMITTED' && can('results.review')) {
    list.push({ action: 'review', label: 'Mark reviewed' });
    list.push({ action: 'reject', label: 'Reject', note: true });
  }
  if (status === 'REVIEWED' && can('results.approve')) {
    list.push({ action: 'approve', label: 'Approve' });
    list.push({ action: 'reject', label: 'Reject', note: true });
  }
  if (status === 'APPROVED') {
    if (can('results.publish')) list.push({ action: 'publish', label: 'Publish' });
    if (can('results.approve')) list.push({ action: 'reopen', label: 'Reopen', note: true });
  }
  if (status === 'PUBLISHED') {
    if (can('results.publish')) list.push({ action: 'unpublish', label: 'Unpublish', note: true });
    if (can('results.approve')) list.push({ action: 'reopen', label: 'Reopen', note: true });
  }
  return list;
}

const markText = (status, score) => (status === 'SCORED' ? score : MARK_LABEL[status]);

export function ApprovalTab() {
  const { me } = useAuth();
  const { syncNow } = useOffline();
  const can = (p) => me.permissions.includes(p);
  const papers = useApi('/exams/papers');
  const corrections = useApi('/exams/corrections?state=PENDING');
  const [ask, setAsk] = useState(null); // { kind, paper?, action?, correction? }
  const [message, setMessage] = useState({ kind: 'success', text: '' });

  async function done(text) {
    setMessage({ kind: 'success', text });
    await Promise.all([papers.reload(), corrections.reload()]);
    syncNow();
  }
  async function move(paper, action, note = null) {
    await api(`/exams/papers/${paper.id}/transition`, {
      method: 'POST',
      body: { action, version: paper.version, note },
    });
    await done(`${paper.className} · ${paper.subjectName}: done.`);
  }
  async function decide(c, approve, note = null) {
    await api(`/exams/corrections/${c.id}/decision`, {
      method: 'POST',
      body: { version: c.version, approve, note },
    });
    await done(approve ? 'Correction applied.' : 'Correction refused.');
  }
  const fail = (err) => setMessage({ kind: 'error', text: err.message });

  if (!papers.data) {
    return papers.error ? <Alert>{papers.error.message}</Alert> : <LoadingBlock />;
  }
  const waiting = papers.data.filter((p) => p.status !== 'DRAFT');

  return (
    <>
      {message.text && (
        <div className="mb-3">
          <Alert kind={message.kind}>{message.text}</Alert>
        </div>
      )}
      <Panel title="Results awaiting or past approval" bodyClassName="p-0">
        {waiting.length === 0 ? (
          <p className="p-4 text-sm text-muted">Nothing has been submitted yet.</p>
        ) : (
          <ul className="divide-y divide-line/60 text-sm">
            {waiting.map((p) => (
              <li
                key={p.id}
                aria-label={`${p.className} ${p.subjectName} ${p.examName}`}
                className="flex flex-wrap items-center gap-2 px-4 py-2"
              >
                <span className="min-w-48 flex-1">
                  <span className="font-medium text-ink">
                    {p.className} · {p.subjectName}
                  </span>
                  <span className="block text-xs text-muted">
                    {p.examName} · {p.entered} mark(s)
                    {p.publishCount > 1 && ` · published ${p.publishCount} times`}
                  </span>
                </span>
                <StatusBadge {...PAPER_STATUS[p.status]} />
                {actionsFor(p.status, can).map((a) => (
                  <Button
                    key={a.action}
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      a.note
                        ? setAsk({ kind: 'move', paper: p, action: a.action, label: a.label })
                        : move(p, a.action).catch(fail)
                    }
                  >
                    {a.label}
                  </Button>
                ))}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Correction requests" className="mt-3" bodyClassName="p-0">
        {!corrections.data?.length ? (
          <p className="p-4 text-sm text-muted">No pending requests.</p>
        ) : (
          <ul className="divide-y divide-line/60 text-sm">
            {corrections.data.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-2 px-4 py-2">
                <span className="min-w-48 flex-1">
                  <span className="font-medium text-ink">
                    {c.studentName}: {markText(c.current.status, c.current.score)} →{' '}
                    {markText(c.newStatus, c.newScore)}
                  </span>
                  <span className="block text-xs text-muted">
                    {c.subjectName} · {c.examName} · {c.reason}
                  </span>
                </span>
                {can('results.approve') && c.requestedById !== me.user.id && (
                  <>
                    <Button size="sm" onClick={() => decide(c, true).catch(fail)}>
                      Apply
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setAsk({ kind: 'refuse', correction: c, label: 'Refuse' })}
                    >
                      Refuse
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <EntityDialog
        open={Boolean(ask)}
        title={ask?.label ?? 'Reason'}
        submitLabel={ask?.label}
        fields={[{ name: 'note', label: 'Reason', required: true, maxLength: 300 }]}
        onClose={() => setAsk(null)}
        onSubmit={({ note }) =>
          ask.kind === 'move'
            ? move(ask.paper, ask.action, note ?? null)
            : decide(ask.correction, false, note ?? null)
        }
      />
    </>
  );
}
