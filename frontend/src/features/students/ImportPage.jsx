import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, Download, Upload } from 'lucide-react';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { Checkbox, FormField, Select } from '../../components/ui/Field.jsx';
import { PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { apiDownload, apiUpload } from '../../services/apiClient.js';
import { useAcademics } from '../academics/useAcademics.js';
import { post, qs } from './common.js';

/**
 * Excel import in three steps: choose the file, review the preview (every row checked, nothing
 * saved), then import. The server checks the rows again when they are committed.
 */
export function ImportPage() {
  const years = useAcademics(null).data?.years.filter((y) => y.status !== 'CLOSED') ?? [];
  const [yearId, setYearId] = useState('');
  const [preview, setPreview] = useState(null);
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const input = useRef(null);

  async function choose(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBusy(true);
    setError('');
    setResult(null);
    setPreview(null);
    try {
      const res = await apiUpload(`/students/import/preview${qs({ academicYearId: yearId })}`, {
        body: file,
      });
      setPreview(res.data);
      setAllowDuplicates(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const importable =
    preview?.rows.filter((r) => !r.errors.length && (allowDuplicates || !r.duplicate)) ?? [];
  const blockedByDuplicate = preview ? preview.duplicates > 0 && !allowDuplicates : false;

  async function commit() {
    setBusy(true);
    setError('');
    try {
      const res = await post('/import/commit', {
        ...(yearId && { academicYearId: yearId }),
        allowDuplicates,
        rows: importable.map((r) => r.values),
      });
      setResult(res.data);
      setPreview(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const columns = [
    { key: 'row', header: 'Row', cell: (r) => r.row },
    {
      key: 'name',
      header: 'Student',
      cell: (r) => `${r.values.firstName} ${r.values.lastName}`.trim() || '—',
    },
    { key: 'dob', header: 'Date of birth', hideBelow: 'md', cell: (r) => r.values.dateOfBirth },
    { key: 'class', header: 'Class', hideBelow: 'sm', cell: (r) => r.placement ?? '—' },
    {
      key: 'check',
      header: 'Check',
      cell: (r) =>
        r.errors.length ? (
          <span>
            <StatusBadge tone="danger" label="Fix this row" />
            <ul className="mt-1 list-disc ps-5 text-xs text-danger">
              {r.errors.map((m) => (
                <li key={m}>{m}</li>
              ))}
            </ul>
          </span>
        ) : r.duplicate ? (
          <StatusBadge
            tone="warning"
            label={
              r.duplicate.admissionNo
                ? `Looks like ${r.duplicate.name} (${r.duplicate.admissionNo})`
                : `Same as row ${r.duplicate.row}`
            }
          />
        ) : (
          <StatusBadge tone="success" label="Ready" />
        ),
    },
  ];

  return (
    <>
      <Link
        to="/students"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All students
      </Link>
      <PageHeader
        title="Import students from Excel"
        description="Check every row first. Nothing is saved until you press Import."
      />
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      {result && (
        <div className="mb-3">
          <Alert kind="success">
            Imported {result.created} student(s). Admission numbers {result.students[0].admissionNo}{' '}
            to {result.students.at(-1).admissionNo}.{' '}
            <Link className="underline" to="/students">
              View students
            </Link>
          </Alert>
        </div>
      )}

      <Panel
        title="1. Choose the file"
        description="Use the template: it lists the columns and the rules. Up to 500 students per file."
        actions={
          <Button
            size="sm"
            variant="secondary"
            icon={Download}
            onClick={() =>
              apiDownload('/students/import/template', 'student-import-template.xlsx').catch((e) =>
                setError(e.message),
              )
            }
          >
            Download template
          </Button>
        }
      >
        <div className="flex flex-wrap items-end gap-3">
          <FormField
            label="Place students in classes of"
            hint="Only needed when the file has Grade code and Class name columns."
          >
            {(a) => (
              <Select
                {...a}
                value={yearId}
                onChange={(e) => setYearId(e.target.value)}
                className="!w-56"
              >
                <option value="">No class placement</option>
                {years.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name}
                  </option>
                ))}
              </Select>
            )}
          </FormField>
          <input
            ref={input}
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="sr-only"
            aria-label="Choose an Excel file"
            tabIndex={-1}
            onChange={choose}
          />
          <Button icon={Upload} busy={busy} onClick={() => input.current?.click()}>
            Choose Excel file
          </Button>
        </div>
      </Panel>

      {preview && (
        <Panel
          className="mt-4"
          title="2. Review"
          description={`${preview.total} row(s): ${preview.valid} ready, ${preview.duplicates} possible duplicate(s), ${preview.invalid} with errors.`}
          bodyClassName="p-0"
        >
          <DataTable
            caption="Import preview"
            columns={columns}
            rows={preview.rows}
            rowKey={(r) => r.row}
          />
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3">
            {preview.duplicates > 0 ? (
              <Checkbox
                label="Import possible duplicates too"
                description="They are saved and flagged for review."
                checked={allowDuplicates}
                onChange={(e) => setAllowDuplicates(e.target.checked)}
              />
            ) : (
              <span />
            )}
            <div className="flex items-center gap-3">
              {preview.invalid > 0 && (
                <span className="text-xs text-muted">
                  Rows with errors are skipped. Fix them in the file and upload again.
                </span>
              )}
              <Button disabled={importable.length === 0} busy={busy} onClick={commit}>
                {blockedByDuplicate && importable.length === 0
                  ? 'Nothing to import'
                  : `Import ${importable.length} student(s)`}
              </Button>
            </div>
          </div>
        </Panel>
      )}
    </>
  );
}
