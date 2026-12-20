import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../services/apiClient.js';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { FormField, Textarea } from '../../components/ui/Field.jsx';

export const STATE_LABEL = {
  TRIAL: 'Free trial',
  ACTIVE: 'Active',
  GRACE: 'Ended, in grace period',
  EXPIRED: 'Expired',
};
export const megabytes = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;
export const limitText = (used, limit) => (limit ? `${used} of ${limit}` : `${used} (no limit)`);

/** The shared table wants an object per column heading. */
export const columns = (labels) => labels.map((label) => ({ label }));

/** Tabs kept in the address, so that a tab can be linked to and survives a reload. */
export function Tabs({ tabs }) {
  const [params, setParams] = useSearchParams();
  const tab = tabs.find((t) => t.key === params.get('tab')) ?? tabs[0];
  return (
    <>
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

/** Runs one change, shows why it failed, and reloads on success. */
export function useSave(reload) {
  const [error, setError] = useState('');
  const save = async (path, method, body) => {
    setError('');
    try {
      await api(path, { method, body });
      await reload?.();
      return true;
    } catch (err) {
      const first = err.details?.[0];
      setError(first ? `${first.path}: ${first.message}` : err.message);
      return false;
    }
  };
  return { save, error };
}

/** The messages of one support request, with a reply box. `base` is its API path. */
export function Thread({ base, fromPlatform, onChanged }) {
  const ticket = useApi(base);
  const [text, setText] = useState('');
  const reload = async () => {
    await ticket.reload();
    await onChanged?.();
  };
  const { save, error } = useSave(reload);
  if (!ticket.data) return <Alert>{ticket.error?.message}</Alert>;
  return (
    <div className="space-y-2">
      <h2 className="font-semibold">{ticket.data.subject}</h2>
      <ul className="space-y-2">
        {ticket.data.messages.map((m) => (
          <li key={m.id} className="rounded border border-line p-2 text-sm">
            <p className="text-xs text-muted">
              {m.fromPlatform ? 'Platform support' : 'School'} ·{' '}
              {new Date(m.createdAt).toLocaleString()}
            </p>
            <p className="whitespace-pre-wrap">{m.body}</p>
          </li>
        ))}
      </ul>
      <form
        className="space-y-2"
        onSubmit={async (e) => {
          e.preventDefault();
          if (await save(`${base}/messages`, 'POST', { body: text })) setText('');
        }}
      >
        <FormField label="Reply">
          {(a) => (
            <Textarea {...a} required value={text} onChange={(e) => setText(e.target.value)} />
          )}
        </FormField>
        <Alert>{error}</Alert>
        <div className="flex gap-2">
          <Button type="submit">Send</Button>
          {fromPlatform && ticket.data.status !== 'CLOSED' && (
            <Button type="button" variant="secondary" onClick={() => save(`${base}/close`, 'POST')}>
              Close request
            </Button>
          )}
        </div>
      </form>
    </div>
  );
}
