import { useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Textarea } from '../../components/ui/Field.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { Table } from '../finance/common.jsx';
import { MiniForm } from '../hr/shared.jsx';
import { columns, Tabs, useSave } from '../subscriptions/shared.jsx';

const STARTERS = [
  'Summarise attendance for the last few months.',
  'Summarise academic performance by class.',
  'Summarise fee collection and expenses.',
  'Draft a short administrative report on enrolment and capacity.',
  'Draft a one-hour lesson plan. Subject: ___ Grade: ___ Topic: ___',
  'Draft a 10-question quiz with an answer key. Subject: ___ Grade: ___ Topic: ___',
];
const TOOL_NAME = {
  list_reports: 'list of reports',
  get_report: 'report',
  attention_summary: 'attention counts',
};

function Ask() {
  const status = useApi('/ai/status');
  const [turns, setTurns] = useState([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const s = status.data;
  if (!s) return <Alert>{status.error?.message}</Alert>;
  if (!s.configured) {
    return <p className="text-sm">The assistant has not been set up on this server.</p>;
  }
  if (!s.enabled) {
    return <p className="text-sm">The assistant is switched off for this school.</p>;
  }

  async function send(e) {
    e.preventDefault();
    const question = text.trim();
    if (!question || busy) return;
    setBusy(true);
    setError('');
    const next = [...turns, { role: 'user', text: question }];
    setTurns(next);
    setText('');
    try {
      const { data: out } = await api('/ai/ask', {
        method: 'POST',
        body: { messages: next.slice(-11).map(({ role, text: t }) => ({ role, text: t })) },
      });
      setTurns([...next, { role: 'assistant', text: out.answer, tools: out.tools }]);
      await status.reload();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="rounded border border-line p-2 text-sm">{s.notice}</p>
      <p className="text-xs text-muted">
        Read-only. It can only see what you can already see, and it cannot change anything. Its
        answers can be wrong: check them before using them. Today: {s.dailyUsed} of {s.dailyLimit}{' '}
        questions used by the school.
      </p>
      <ul className="space-y-2" aria-live="polite">
        {turns.map((t, i) => (
          <li key={i} className="rounded border border-line p-2 text-sm">
            <p className="text-xs text-muted">
              {t.role === 'user' ? 'You' : 'Assistant (AI draft)'}
            </p>
            <p className="whitespace-pre-wrap">{t.text}</p>
            {t.tools?.length > 0 && (
              <p className="mt-1 text-xs text-muted">
                Looked at: {t.tools.map((x) => TOOL_NAME[x.name] ?? x.name).join(', ')}
              </p>
            )}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2 print:hidden">
        {STARTERS.map((q) => (
          <Button key={q} type="button" variant="secondary" onClick={() => setText(q)}>
            {q.length > 40 ? `${q.slice(0, 38)}…` : q}
          </Button>
        ))}
      </div>
      <form onSubmit={send} className="space-y-2 print:hidden">
        <FormField label="Your question">
          {(a) => (
            <Textarea
              {...a}
              maxLength={2000}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </FormField>
        <p className="text-xs text-muted">Do not type names or contact details.</p>
        <Alert>{error}</Alert>
        <div className="flex gap-2">
          <Button type="submit" disabled={busy || !text.trim()}>
            {busy ? 'Thinking…' : 'Ask'}
          </Button>
          {turns.length > 0 && (
            <Button type="button" variant="secondary" onClick={() => setTurns([])}>
              Clear conversation
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}

function Attention() {
  const list = useApi('/ai/attention');
  return (
    <Panel title="Things that may need a look">
      <p className="mb-2 text-xs text-muted">
        Counts from fixed rules. They are prompts for a person to check, not decisions, and they
        name nobody.
      </p>
      <Alert>{list.error?.message}</Alert>
      <Table
        empty="Nothing to show for your role."
        head={columns(['What', 'Count', ''])}
        rows={(list.data ?? []).map((f) => ({
          key: f.key,
          cells: [
            f.label,
            f.count,
            <Link key="go" to={f.where} className="text-primary">
              Open
            </Link>,
          ],
        }))}
      />
    </Panel>
  );
}

function Settings() {
  const settings = useApi('/ai/settings');
  const status = useApi('/ai/status');
  const { save, error } = useSave(async () => {
    await settings.reload();
    await status.reload();
  });
  if (!settings.data) return <Alert>{settings.error?.message}</Alert>;
  const s = settings.data;
  return (
    <Panel title="Assistant settings">
      <div className="space-y-3">
        <p className="text-sm">
          {status.data?.configured
            ? `Provider: ${status.data.provider}.`
            : 'No provider is set up on the server, so the assistant cannot answer yet.'}{' '}
          When on, questions and the school figures needed to answer them go to the provider. No
          names or contact details of students or staff are sent.
        </p>
        <Alert>{error}</Alert>
        <MiniForm
          key={s.version}
          submit="Save"
          fields={[
            {
              name: 'enabled',
              label: 'Assistant',
              initial: String(s.enabled),
              options: [
                { value: 'true', label: 'On' },
                { value: 'false', label: 'Off' },
              ],
            },
            {
              name: 'dailyLimit',
              label: 'Questions a day, whole school',
              type: 'number',
              initial: String(s.dailyLimit),
            },
          ]}
          onSubmit={(v) =>
            save('/ai/settings', 'PATCH', {
              enabled: v.enabled === 'true',
              dailyLimit: Number(v.dailyLimit),
              version: s.version,
            })
          }
        />
      </div>
    </Panel>
  );
}

export function AssistantPage() {
  const { me } = useAuth();
  return (
    <>
      <PageHeader title="AI assistant" description="Questions, summaries and drafts." />
      <Tabs
        tabs={[
          { key: 'ask', label: 'Ask', View: Ask },
          { key: 'attention', label: 'Attention', View: Attention },
          ...(me.permissions.includes('ai.settings.manage')
            ? [{ key: 'settings', label: 'Settings', View: Settings }]
            : []),
        ]}
      />
    </>
  );
}
