import { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { useAuth } from '../../context/AuthContext.jsx';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Input, Select } from '../../components/ui/Field.jsx';
import { FilterBar, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState, LoadingBlock } from '../../components/ui/States.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { api, apiDownload, apiUpload } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';
import { MARK_LABEL, PAPER_STATUS, SYNC_LABEL } from './common.js';
import { markProblem, readMarks, saveMarks } from './localExams.js';

const blank = { status: 'SCORED', score: '', remark: '' };

export function MarksTab({ data }) {
  const { me } = useAuth();
  const { db, profile, syncNow } = useOffline();
  const [paperId, setPaperId] = useState('');
  const [rows, setRows] = useState(null);
  const [draft, setDraft] = useState({});
  const [message, setMessage] = useState({ kind: 'success', text: '' });
  const [problems, setProblems] = useState([]);
  const [correct, setCorrect] = useState(null);
  const file = useRef(null);
  const online = !me.offlineSession;
  const can = (p) => me.permissions.includes(p);
  const paper = data.papers.find((p) => p.id === paperId) ?? data.papers[0];
  const open = paper?.status === 'DRAFT' && can('results.enter');

  useEffect(() => {
    setDraft({});
    setProblems([]);
    setMessage({ kind: 'success', text: '' });
  }, [paper?.id]);

  useEffect(() => {
    if (!paper) return undefined;
    setRows(null);
    const sub = liveQuery(() => readMarks(db, paper)).subscribe({
      next: setRows,
      error: (err) => setMessage({ kind: 'error', text: err.message }),
    });
    return () => sub.unsubscribe();
    // Only the paper's identity and class decide which rows are read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [db, paper?.id, paper?.classId]);

  if (!paper) {
    return (
      <EmptyState title="No papers on this device">
        Papers you teach appear here after they are created and this device synchronises.
      </EmptyState>
    );
  }

  const valueOf = (r) =>
    draft[r.enrollmentId] ??
    (r.mark
      ? { status: r.mark.status, score: r.mark.score ?? '', remark: r.mark.remark ?? '' }
      : null);
  const set = (r, patch) =>
    setDraft((d) => ({ ...d, [r.enrollmentId]: { ...(valueOf(r) ?? blank), ...patch } }));
  const changed = (rows ?? []).filter((r) => draft[r.enrollmentId]);
  const invalid = changed.some((r) => markProblem(paper.maxMarks, draft[r.enrollmentId]));
  const missing = (rows ?? []).filter((r) => !r.mark).length;
  const unsynced = (rows ?? []).some((r) => r.mark && r.mark._syncState !== 'CONFIRMED');
  const fail = (err) => setMessage({ kind: 'error', text: err.message });

  async function save() {
    try {
      const n = await saveMarks(
        db,
        profile.deviceId,
        paper,
        changed.map((r) => ({
          enrollmentId: r.enrollmentId,
          studentId: r.studentId,
          ...draft[r.enrollmentId],
        })),
      );
      setDraft({});
      setMessage({
        kind: 'success',
        text: n
          ? `Saved ${n} as draft on this device. It is sent when there is a connection.`
          : 'Nothing changed.',
      });
    } catch (err) {
      setMessage({ kind: 'error', text: `Not saved: ${err.message}` });
    }
  }

  async function submit() {
    try {
      await syncNow();
      const { data: sheet } = await api(`/exams/papers/${paper.id}/marks`);
      await api(`/exams/papers/${paper.id}/transition`, {
        method: 'POST',
        body: { action: 'submit', version: sheet.paper.version, note: null },
      });
      setMessage({ kind: 'success', text: 'Submitted for review.' });
      await syncNow();
    } catch (err) {
      fail(err);
    }
  }

  async function importFile(e) {
    const chosen = e.target.files?.[0];
    e.target.value = '';
    if (!chosen) return;
    setProblems([]);
    try {
      const { data: read } = await apiUpload(`/exams/papers/${paper.id}/marks/import`, {
        body: chosen,
      });
      if (read.problems.length) {
        setProblems(read.problems);
        setMessage({ kind: 'error', text: 'Nothing was saved. Fix these rows and import again.' });
        return;
      }
      if (read.entries.length) {
        await api(`/exams/papers/${paper.id}/marks`, {
          method: 'PUT',
          body: { entries: read.entries },
        });
      }
      setDraft({});
      setMessage({ kind: 'success', text: `Imported ${read.entries.length} mark(s).` });
      await syncNow();
    } catch (err) {
      fail(err);
    }
  }

  return (
    <>
      <FilterBar>
        <Select
          aria-label="Paper"
          value={paper.id}
          onChange={(e) => setPaperId(e.target.value)}
          className="!w-96 max-w-full"
        >
          {data.papers.map((p) => (
            <option key={p.id} value={p.id}>
              {p.className} · {p.subjectName} · {p.examName}
            </option>
          ))}
        </Select>
        <StatusBadge {...PAPER_STATUS[paper.status]} />
      </FilterBar>
      {paper.note && paper.status === 'DRAFT' && (
        <Alert kind="info">Returned to draft: {paper.note}</Alert>
      )}
      {message.text && (
        <div className="mb-3">
          <Alert kind={message.kind}>{message.text}</Alert>
        </div>
      )}
      {problems.length > 0 && (
        <ul className="mb-3 list-inside list-disc text-sm text-danger">
          {problems.map((p) => (
            <li key={`${p.row}-${p.message}`}>
              Row {p.row}: {p.message}
            </li>
          ))}
        </ul>
      )}
      <Panel
        title={`Marks out of ${paper.maxMarks}`}
        description={
          rows ? `${rows.length} student(s), ${missing} without a mark` : 'Reading this device…'
        }
        actions={
          open && (
            <div className="flex flex-wrap items-center gap-2">
              {online && (
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      apiDownload(
                        `/exams/papers/${paper.id}/marks/template`,
                        'marks-template.xlsx',
                      ).catch(fail)
                    }
                  >
                    Excel template
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => file.current.click()}>
                    Import Excel
                  </Button>
                  <input
                    ref={file}
                    type="file"
                    accept=".xlsx"
                    aria-label="Marks file"
                    onChange={importFile}
                    className="sr-only"
                  />
                </>
              )}
              <Button size="sm" onClick={save} disabled={!changed.length || invalid || !profile}>
                Save draft
              </Button>
              {online && can('results.submit') && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={submit}
                  disabled={Boolean(changed.length) || missing > 0 || unsynced}
                >
                  Submit for review
                </Button>
              )}
            </div>
          )
        }
        bodyClassName="p-0"
      >
        {!rows ? (
          <div className="p-4">
            <LoadingBlock />
          </div>
        ) : rows.length === 0 ? (
          <p className="p-4 text-sm text-muted">No students are in this class on this device.</p>
        ) : (
          <ul className="divide-y divide-line/60">
            {rows.map((r) => {
              const v = valueOf(r);
              const problem = draft[r.enrollmentId] && markProblem(paper.maxMarks, v);
              const state = r.mark && !draft[r.enrollmentId] && SYNC_LABEL[r.mark._syncState];
              return (
                <li
                  key={r.enrollmentId}
                  aria-label={r.fullName}
                  className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2"
                >
                  <span className="min-w-40 flex-1 text-sm">
                    <span className="font-medium text-ink">{r.fullName}</span>
                    <span className="block text-xs text-muted">{r.admissionNo}</span>
                  </span>
                  <Select
                    aria-label={`Status of ${r.fullName}`}
                    value={v?.status ?? 'SCORED'}
                    disabled={!open}
                    onChange={(e) => set(r, { status: e.target.value, score: '' })}
                    className="!w-32"
                  >
                    {Object.entries(MARK_LABEL).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </Select>
                  <Input
                    aria-label={`Mark for ${r.fullName}`}
                    inputMode="decimal"
                    placeholder="Mark"
                    disabled={!open || (v && v.status !== 'SCORED')}
                    value={v?.score ?? ''}
                    error={problem || undefined}
                    onChange={(e) => set(r, { score: e.target.value.replace(',', '.') })}
                    className="!w-24"
                  />
                  <Input
                    aria-label={`Remark for ${r.fullName}`}
                    placeholder="Remark"
                    maxLength={300}
                    disabled={!open || !v}
                    value={v?.remark ?? ''}
                    onChange={(e) => set(r, { remark: e.target.value })}
                    className="!w-44"
                  />
                  <span className="flex w-48 items-center gap-2">
                    {state && <StatusBadge tone={state.tone} label={state.label} />}
                    {online && !open && r.mark && can('results.enter') && (
                      <button
                        type="button"
                        className="text-xs text-primary hover:underline"
                        onClick={() => setCorrect(r)}
                      >
                        Request correction
                      </button>
                    )}
                  </span>
                  {problem && <p className="w-full text-xs text-danger">{problem}</p>}
                  {r.error && <p className="w-full text-xs text-danger">{r.error}</p>}
                </li>
              );
            })}
          </ul>
        )}
      </Panel>
      <EntityDialog
        open={Boolean(correct)}
        title="Request a correction"
        description={correct ? `${correct.fullName} · maximum ${paper.maxMarks}` : ''}
        submitLabel="Send request"
        fields={[
          {
            name: 'status',
            label: 'Status',
            type: 'select',
            required: true,
            options: Object.entries(MARK_LABEL).map(([value, label]) => ({ value, label })),
          },
          { name: 'score', label: 'Mark', type: 'number', nullable: true },
          { name: 'reason', label: 'Reason', required: true, maxLength: 300 },
        ]}
        initial={correct?.mark ?? undefined}
        onClose={() => setCorrect(null)}
        onSubmit={async (body) => {
          await api('/exams/corrections', {
            method: 'POST',
            body: {
              markId: correct.mark.id,
              status: body.status,
              score: body.status === 'SCORED' ? body.score : null,
              remark: correct.mark.remark ?? null,
              reason: body.reason,
            },
          });
          setMessage({ kind: 'success', text: 'Correction requested.' });
        }}
      />
    </>
  );
}
