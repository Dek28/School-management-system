import { useState } from 'react';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { api } from '../../services/apiClient.js';
import { EntityDialog } from '../academics/forms.jsx';
import { EXAM_TYPE_LABEL, PAPER_STATUS } from './common.js';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';

const types = Object.entries(EXAM_TYPE_LABEL).map(([value, label]) => ({ value, label }));

export function ManageTab({ data }) {
  const { syncNow } = useOffline();
  const [dialog, setDialog] = useState(null); // { kind, exam?, paper? }
  const [error, setError] = useState('');
  const close = () => setDialog(null);
  const send = async (path, method, body) => {
    const res = await api(path, { method, body });
    await syncNow();
    return res;
  };
  const remove = (path) => {
    setError('');
    send(path, 'DELETE').catch((err) => setError(err.message));
  };
  const termName = (id) => data.terms.find((t) => t.id === id)?.name ?? '';
  const total = (termId) =>
    data.exams.filter((e) => e.termId === termId).reduce((a, e) => a + e.weight, 0);
  const exam = dialog?.exam;

  const examFields = [
    { name: 'name', label: 'Name', required: true, maxLength: 100 },
    { name: 'type', label: 'Type', type: 'select', required: true, options: types },
    { name: 'weight', label: 'Weight in the term (%)', type: 'number', required: true },
  ];
  const paperFields = [
    { name: 'maxMarks', label: 'Maximum marks', type: 'number', required: true },
    { name: 'date', label: 'Date', type: 'date', nullable: true },
    { name: 'startTime', label: 'Starts', type: 'time', nullable: true },
    { name: 'endTime', label: 'Ends', type: 'time', nullable: true },
  ];

  return (
    <>
      <div className="mb-3 flex justify-end">
        <Button size="sm" onClick={() => setDialog({ kind: 'exam' })} disabled={!data.terms.length}>
          New examination
        </Button>
      </div>
      {error && (
        <div className="mb-3">
          <Alert>{error}</Alert>
        </div>
      )}
      {data.exams.length === 0 && (
        <p className="text-sm text-muted">
          No examinations yet. Add a term first if you have none.
        </p>
      )}
      <div className="space-y-3">
        {data.exams.map((x) => {
          const papers = data.papers.filter((p) => p.examId === x.id);
          return (
            <Panel
              key={x.id}
              title={`${x.name} · ${EXAM_TYPE_LABEL[x.type]}`}
              description={`${termName(x.termId)} · weight ${x.weight}% (term total ${total(x.termId)}%)`}
              actions={
                <>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setDialog({ kind: 'papers', exam: x })}
                  >
                    Add subjects
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => setDialog({ kind: 'edit', exam: x })}
                  >
                    Edit
                  </Button>
                  {!papers.length && (
                    <Button size="sm" variant="secondary" onClick={() => remove(`/exams/${x.id}`)}>
                      Delete
                    </Button>
                  )}
                </>
              }
              bodyClassName="p-0"
            >
              {papers.length === 0 ? (
                <p className="p-4 text-sm text-muted">No subjects allocated yet.</p>
              ) : (
                <ul className="divide-y divide-line/60 text-sm">
                  {papers.map((p) => (
                    <li key={p.id} className="flex flex-wrap items-center gap-3 px-4 py-2">
                      <span className="flex-1">
                        <span className="font-medium text-ink">
                          {p.className} · {p.subjectName}
                        </span>
                        <span className="block text-xs text-muted">
                          out of {p.maxMarks}
                          {p.date && ` · ${p.date}`}
                          {p.startTime && ` ${p.startTime}–${p.endTime ?? ''}`}
                        </span>
                      </span>
                      <StatusBadge {...PAPER_STATUS[p.status]} />
                      {p.status === 'DRAFT' && (
                        <>
                          <button
                            type="button"
                            className="text-xs text-primary hover:underline"
                            onClick={() => setDialog({ kind: 'paper', paper: p })}
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            className="text-xs text-danger hover:underline"
                            onClick={() => remove(`/exams/papers/${p.id}`)}
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          );
        })}
      </div>

      <EntityDialog
        open={dialog?.kind === 'exam'}
        title="New examination"
        fields={[
          {
            name: 'termId',
            label: 'Term',
            type: 'select',
            required: true,
            emptyLabel: 'Choose a term',
            options: data.terms.map((t) => ({ value: t.id, label: t.name })),
          },
          ...examFields,
        ]}
        onClose={close}
        onSubmit={(body) => send('/exams', 'POST', body)}
      />
      <EntityDialog
        open={dialog?.kind === 'edit'}
        title="Edit examination"
        fields={examFields}
        initial={exam}
        onClose={close}
        onSubmit={(body) => send(`/exams/${exam.id}`, 'PATCH', { ...body, version: exam.version })}
      />
      <EntityDialog
        open={dialog?.kind === 'papers'}
        title="Add subjects"
        description="Every subject of the class that is not yet in this examination is added."
        fields={[
          {
            name: 'classId',
            label: 'Class',
            type: 'select',
            required: true,
            emptyLabel: 'Choose a class',
            options: data.classes
              .filter(
                (c) =>
                  c.academicYearId ===
                  data.terms.find((t) => t.id === exam?.termId)?.academicYearId,
              )
              .map((c) => ({ value: c.id, label: c.name })),
          },
          ...paperFields,
        ]}
        onClose={close}
        onSubmit={(body) => send(`/exams/${exam.id}/papers`, 'POST', body)}
      />
      <EntityDialog
        open={dialog?.kind === 'paper'}
        title="Edit paper"
        fields={paperFields}
        initial={dialog?.paper}
        onClose={close}
        onSubmit={(body) =>
          send(`/exams/papers/${dialog.paper.id}`, 'PATCH', {
            ...body,
            version: dialog.paper.version,
          })
        }
      />
    </>
  );
}
