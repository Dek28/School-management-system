import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { api } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { Table } from '../finance/common.jsx';
import { MiniForm } from '../hr/shared.jsx';
import { columns, Tabs, useSave } from '../subscriptions/shared.jsx';

const when = (iso) => (iso ? new Date(iso).toLocaleString() : 'Never');

function ThisServer() {
  const status = useApi('/server/status');
  const issues = useApi('/server/outbox?status=CONFLICT');
  const refused = useApi('/server/outbox?status=REJECTED');
  const s = status.data;
  if (!s) return <Alert>{status.error?.message}</Alert>;
  if (s.mode !== 'local') {
    return (
      <p className="text-sm">
        This is the cloud service, not a school server. Register a school server in the other tab.
      </p>
    );
  }
  const waiting = s.outbox.PENDING;
  return (
    <div className="space-y-3">
      <Panel title="Connection to the cloud">
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <dt className="text-muted">Waiting to be sent</dt>
          <dd>{waiting}</dd>
          <dt className="text-muted">Confirmed by the cloud</dt>
          <dd>{s.outbox.ACKED}</dd>
          <dt className="text-muted">Need review (conflicts)</dt>
          <dd>{s.outbox.CONFLICT}</dd>
          <dt className="text-muted">Refused by the cloud</dt>
          <dd>{s.outbox.REJECTED}</dd>
          <dt className="text-muted">Oldest waiting since</dt>
          <dd>{when(s.oldestPendingAt)}</dd>
          <dt className="text-muted">Last time the cloud answered</dt>
          <dd>{when(s.lastSuccessAt)}</dd>
        </dl>
        {s.lastError && <p className="mt-2 text-sm">Last problem: {s.lastError}</p>}
        {!s.cloudConfigured && (
          <p className="mt-2 text-sm">No cloud address is set up on this server.</p>
        )}
        <p className="mt-2 text-xs text-muted">
          Work done here stays safe on this server and is sent automatically when the cloud can be
          reached. Waiting items are not lost.
        </p>
      </Panel>
      {[
        ['Conflicts to review', issues.data],
        ['Refused by the cloud', refused.data],
      ].map(([title, rows]) => (
        <Panel key={title} title={title}>
          <Table
            empty="Nothing here."
            head={columns(['What', 'Kind', 'Reason'])}
            rows={(rows ?? []).map((r) => ({
              key: r.id,
              cells: [r.entityType ?? 'Record', r.opType ?? '', r.lastError ?? ''],
            }))}
          />
        </Panel>
      ))}
    </div>
  );
}

function Servers() {
  const { me } = useAuth();
  const list = useApi('/local-servers');
  const [issued, setIssued] = useState(null);
  const { save, error } = useSave(() => list.reload());
  const canManage = me.permissions.includes('servers.manage');

  async function register(values) {
    const { data } = await api('/local-servers', { method: 'POST', body: { name: values.name } });
    setIssued(data);
    await list.reload();
  }

  return (
    <div className="space-y-3">
      {canManage && (
        <Panel title="Register a school server">
          <MiniForm
            submit="Create enrolment code"
            fields={[{ name: 'name', label: 'Name, for example "Main office"' }]}
            onSubmit={register}
          />
          {issued && (
            <div className="mt-3 rounded border border-line p-2 text-sm" role="status">
              <p>
                One-time code for <strong>{issued.server.name}</strong> (valid 24 hours). It is
                shown only now:
              </p>
              <p className="my-1 break-all font-mono">{issued.token}</p>
              <p className="text-xs text-muted">
                On the school server run: npm run server:register -- --cloud &lt;this site&gt;
                --token &lt;code&gt;
              </p>
            </div>
          )}
        </Panel>
      )}
      <Panel title="Registered school servers">
        <Alert>{error || list.error?.message}</Alert>
        <Table
          empty="No school server is registered."
          head={columns(['Name', 'State', 'Last contact', 'Operations received', ''])}
          rows={(list.data ?? []).map((s) => ({
            key: s.id,
            cells: [
              s.name,
              s.status === 'PENDING' ? 'Waiting for the server to enrol' : s.status,
              when(s.lastSeenAt),
              s.relayedTotal,
              canManage && s.status !== 'REVOKED' ? (
                <Button
                  key="x"
                  type="button"
                  variant="secondary"
                  onClick={() =>
                    window.confirm(`Remove "${s.name}"? It will stop synchronising at once.`) &&
                    save(`/local-servers/${s.id}/revoke`, 'POST', { version: s.version })
                  }
                >
                  Remove
                </Button>
              ) : (
                ''
              ),
            ],
          }))}
        />
      </Panel>
    </div>
  );
}

export function LocalServerPage() {
  const status = useApi('/server/status');
  const cloud = status.data?.mode === 'cloud';
  return (
    <>
      <PageHeader
        title="School server"
        description="An optional server inside the school that keeps working when the internet is down."
      />
      <Tabs
        tabs={[
          { key: 'server', label: 'This server', View: ThisServer },
          ...(cloud ? [{ key: 'servers', label: 'Registered servers', View: Servers }] : []),
        ]}
      />
    </>
  );
}
