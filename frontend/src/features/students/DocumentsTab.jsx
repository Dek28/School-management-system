import { useCallback, useEffect, useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '../../components/ui/Button.jsx';
import { ConfirmDialog } from '../../components/ui/Dialog.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { FormField, Select } from '../../components/ui/Field.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { api, apiDownload, apiUpload } from '../../services/apiClient.js';
import { FILE_CATEGORY_LABEL, fmtDay, post } from './common.js';

const size = (n) =>
  n < 1024 * 1024
    ? `${Math.max(1, Math.round(n / 1024))} KB`
    : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** Supporting documents (birth certificate, previous report, …). Stored with the student's record. */
export function DocumentsTab({ ctx }) {
  const { student: s, canDocuments } = ctx;
  const [files, setFiles] = useState(null);
  const [error, setError] = useState('');
  const [category, setCategory] = useState('BIRTH_CERTIFICATE');
  const [busy, setBusy] = useState(false);
  const [remove, setRemove] = useState(null);
  const input = useRef(null);

  const load = useCallback(async () => {
    try {
      setFiles((await api(`/students/${s.id}/files`)).data);
    } catch (err) {
      setError(err.message);
    }
  }, [s.id]);
  useEffect(() => {
    if (canDocuments) load();
  }, [canDocuments, load]);

  if (!canDocuments) {
    return (
      <Panel title="Documents">
        <p className="text-sm text-muted">Documents are shown only to staff who manage them.</p>
      </Panel>
    );
  }

  async function upload(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      await apiUpload(
        `/students/${s.id}/files?category=${category}&name=${encodeURIComponent(file.name)}`,
        { body: file },
      );
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function archive() {
    setBusy(true);
    try {
      await post(`/${s.id}/files/${remove.id}/archive`);
      setRemove(null);
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const columns = [
    {
      key: 'name',
      header: 'Document',
      cell: (f) => <span className="font-medium">{f.fileName}</span>,
    },
    { key: 'cat', header: 'Type', hideBelow: 'sm', cell: (f) => FILE_CATEGORY_LABEL[f.category] },
    { key: 'size', header: 'Size', hideBelow: 'md', cell: (f) => size(f.sizeBytes) },
    {
      key: 'date',
      header: 'Added',
      hideBelow: 'md',
      cell: (f) => fmtDay(f.createdAt?.slice(0, 10)),
    },
    {
      key: 'a',
      header: <span className="sr-only">Actions</span>,
      cell: (f) => (
        <div className="flex justify-end gap-2">
          <Button
            size="sm"
            variant="secondary"
            onClick={() =>
              apiDownload(`/students/${s.id}/files/${f.id}`, f.fileName).catch((err) =>
                setError(err.message),
              )
            }
          >
            Download
          </Button>
          <Button size="sm" variant="secondary" onClick={() => setRemove(f)}>
            Archive
          </Button>
        </div>
      ),
    },
  ];

  return (
    <Panel
      title="Documents"
      description="PDF, JPEG, PNG or WebP, up to 5 MB each. Stored securely with the student's record."
      bodyClassName="p-0"
      actions={
        <>
          <FormField label="Type" className="sr-only">
            {(a) => (
              <Select
                {...a}
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-52"
              >
                {Object.entries(FILE_CATEGORY_LABEL).map(([v, l]) => (
                  <option key={v} value={v}>
                    {l}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <input
            ref={input}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            className="sr-only"
            aria-label="Choose a document"
            tabIndex={-1}
            onChange={upload}
          />
          <Button size="sm" icon={Upload} busy={busy} onClick={() => input.current?.click()}>
            Upload
          </Button>
        </>
      }
    >
      {error && (
        <p role="alert" className="px-4 pt-3 text-sm text-danger">
          {error}
        </p>
      )}
      <DataTable
        caption="Documents"
        columns={columns}
        rows={files ?? []}
        loading={files === null && !error}
        empty={<p className="px-4 py-6 text-center text-sm text-muted">No documents yet.</p>}
      />
      <ConfirmDialog
        open={Boolean(remove)}
        title="Archive document"
        confirmLabel="Archive"
        danger
        busy={busy}
        onCancel={() => setRemove(null)}
        onConfirm={archive}
      >
        Archive <strong>{remove?.fileName}</strong>? It disappears from this list.
      </ConfirmDialog>
    </Panel>
  );
}
