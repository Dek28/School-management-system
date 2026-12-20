import { useState } from 'react';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { FilterBar, Panel } from '../../components/ui/Panel.jsx';
import { LoadingBlock } from '../../components/ui/States.jsx';
import { apiDownload } from '../../services/apiClient.js';
import { show } from './common.js';

const cell = 'px-3 py-1.5 text-start';
const promoted = (v) => (v === null ? '—' : v ? 'Promote' : 'Hold back');

function Table({ head, rows }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-line text-xs text-muted">
          <tr>
            {head.map((h) => (
              <th key={h} className={cell}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {rows.map(([key, ...values]) => (
            <tr key={key}>
              {values.map((v, i) => (
                <td key={head[i]} className={cell}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Loaded({ state, children }) {
  if (state.error) return <Alert>{state.error.message}</Alert>;
  return state.data ? children(state.data) : <LoadingBlock rows={3} />;
}

export function ReportsTab({ data }) {
  const [classId, setClassId] = useState('');
  const [termId, setTermId] = useState('');
  const [examId, setExamId] = useState('');
  const [error, setError] = useState('');
  const klass = data.classes.find((c) => c.id === classId) ?? data.classes[0];
  const terms = data.terms.filter((t) => t.academicYearId === klass?.academicYearId);
  const term = terms.some((t) => t.id === termId) ? termId : '';
  const query = klass ? `classId=${klass.id}${term ? `&termId=${term}` : ''}` : null;
  const sheet = useApi(query && `/exams/reports/class?${query}`);
  const subjects = useApi(query && `/exams/reports/subjects?${query}`);
  const exam = data.exams.find((e) => e.id === examId) ?? data.exams[0];
  const summary = useApi(exam ? `/exams/reports/exam?examId=${exam.id}` : null);

  if (!klass) return <p className="text-sm text-muted">No classes yet.</p>;

  return (
    <>
      <FilterBar>
        <Select
          aria-label="Class"
          value={klass.id}
          onChange={(e) => setClassId(e.target.value)}
          className="!w-48"
        >
          {data.classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Term"
          value={term}
          onChange={(e) => setTermId(e.target.value)}
          className="!w-40"
        >
          <option value="">Whole year</option>
          {terms.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
        <Button size="sm" variant="secondary" onClick={() => window.print()}>
          Print
        </Button>
        <Button
          size="sm"
          variant="secondary"
          onClick={() =>
            apiDownload(`/exams/reports/class?${query}&format=xlsx`, 'class-results.xlsx').catch(
              (err) => setError(err.message),
            )
          }
        >
          Excel
        </Button>
      </FilterBar>
      {error && <Alert>{error}</Alert>}
      <Panel title="Class result sheet" description="Approved and published results only.">
        <Loaded state={sheet}>
          {(d) => (
            <>
              <p className="mb-2 text-sm">
                {d.summary.graded} of {d.summary.students} graded · average{' '}
                {show(d.summary.average)}% · pass rate {show(d.summary.passRate)}%
              </p>
              <Table
                head={[
                  ...(d.rankingEnabled ? ['Position'] : []),
                  'Student',
                  ...d.subjects.map((s) => s.name),
                  'Average',
                  'Grade',
                  'Promotion',
                ]}
                rows={d.rows.map((r) => [
                  r.enrollmentId,
                  ...(d.rankingEnabled ? [show(r.position)] : []),
                  r.name,
                  ...r.subjects.map((s) => show(s.percent)),
                  show(r.average),
                  show(r.grade?.letter),
                  promoted(r.promotion),
                ])}
              />
            </>
          )}
        </Loaded>
      </Panel>
      <Panel title="Subject performance" className="mt-3">
        <Loaded state={subjects}>
          {(d) => (
            <Table
              head={['Subject', 'Graded', 'Average', 'Highest', 'Lowest', 'Pass rate']}
              rows={d.subjects.map((s) => [
                s.subjectId,
                s.name,
                s.graded,
                show(s.average),
                show(s.highest),
                show(s.lowest),
                s.passRate === null ? '—' : `${s.passRate}%`,
              ])}
            />
          )}
        </Loaded>
      </Panel>
      {exam && (
        <Panel
          title="Examination summary"
          className="mt-3 print:hidden"
          actions={
            <Select
              aria-label="Examination"
              value={exam.id}
              onChange={(e) => setExamId(e.target.value)}
              className="!w-48"
            >
              {data.exams.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          }
        >
          <Loaded state={summary}>
            {(d) => (
              <Table
                head={['Paper', 'Status', 'Marked', 'Absent', 'Exempt', 'Average %', 'Pass rate %']}
                rows={d.papers.map((p) => [
                  p.id,
                  `${p.className} · ${p.subjectName}`,
                  p.status,
                  p.scored,
                  p.absent,
                  p.exempt,
                  show(p.averagePercent),
                  show(p.passRate),
                ])}
              />
            )}
          </Loaded>
        </Panel>
      )}
    </>
  );
}
