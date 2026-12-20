import { useState } from 'react';
import { ConfirmDialog } from '../../components/ui/Dialog.jsx';
import { post } from './common.js';

/** Small row of action buttons. */
export function Actions({ children }) {
  return <div className="flex flex-wrap justify-end gap-2">{children}</div>;
}

export const ACTIONS_HEADER = <span className="sr-only">Actions</span>;

/** Archive confirmation shared by every list: the record leaves lists but stays in history. */
export function ArchiveDialog({ target, noun, path, ctx, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <ConfirmDialog
      open={Boolean(target)}
      danger
      busy={busy}
      error={error}
      title={`Archive ${noun}`}
      confirmLabel="Archive"
      onCancel={() => {
        setError('');
        onClose();
      }}
      onConfirm={async () => {
        setBusy(true);
        setError('');
        try {
          await post(`/${path}/${target.id}/archive`, { version: target.version });
          onClose();
          ctx.done(`${noun[0].toUpperCase()}${noun.slice(1)} archived.`);
        } catch (err) {
          setError(err.message);
        } finally {
          setBusy(false);
        }
      }}
    >
      Archive <strong>{target?.name ?? target?.code}</strong>? It disappears from lists and new
      work, but stays in the records of earlier years.
    </ConfirmDialog>
  );
}
