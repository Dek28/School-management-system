import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { FilterBar, PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { EmptyState, LoadingBlock } from '../../components/ui/States.jsx';
import { fullNameOf } from '../students/common.js';
import { show } from './common.js';

const cell = 'px-3 py-1.5 text-start';

export function Card({ card }) {
  const r = card.result;
  return (
    <Panel
      title={`${card.student.name} · ${card.student.admissionNo}`}
      description={`${card.class.name} · ${card.year.name} · ${card.term?.name ?? 'Whole year'}`}
      bodyClassName="p-0"
    >
      <table className="w-full text-sm">
        <thead className="border-b border-line text-xs text-muted">
          <tr>
            <th className={cell}>Subject</th>
            <th className={cell}>Score (%)</th>
            <th className={cell}>Grade</th>
            <th className={cell}>Result</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {r.subjects.map((s) => (
            <tr key={s.subjectId}>
              <td className={cell}>{s.name}</td>
              <td className={cell}>{show(s.percent)}</td>
              <td className={cell}>{show(s.grade?.letter)}</td>
              <td className={cell}>{s.passed === null ? '—' : s.passed ? 'Pass' : 'Fail'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <dl className="flex flex-wrap gap-x-8 gap-y-1 border-t border-line px-4 py-3 text-sm">
        <div>
          Average: <strong>{show(r.average)}</strong>
          {r.grade && ` (${r.grade.letter})`}
        </div>
        <div>Class average: {show(card.classAverage)}</div>
        {card.rankingEnabled && (
          <div>
            Position: {show(r.position)} of {card.classSize}
          </div>
        )}
        {!card.term && r.promotion !== null && (
          <div>Promotion: {r.promotion ? 'Meets the requirements' : 'Does not meet them'}</div>
        )}
      </dl>
    </Panel>
  );
}

export function ResultsPage() {
  const { db } = useOffline();
  const [local, setLocal] = useState(null);
  const [studentId, setStudentId] = useState('');
  const [termId, setTermId] = useState('');

  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(async () => {
      const [students, config] = await Promise.all([
        db.students.toArray(),
        db.schoolConfig.toArray(),
      ]);
      return {
        students: students
          .filter((s) => !s.archivedAt)
          .map((s) => ({ id: s.id, name: fullNameOf(s) }))
          .sort((a, b) => a.name.localeCompare(b.name)),
        terms: config
          .filter((c) => c.entityType === 'academic.term')
          .sort((a, b) => (a.sequence ?? 0) - (b.sequence ?? 0)),
      };
    }).subscribe({ next: setLocal, error: () => {} });
    return () => sub.unsubscribe();
  }, [db]);

  const student = local?.students.find((s) => s.id === studentId) ?? local?.students[0];
  const card = useApi(
    student ? `/exams/reports/student/${student.id}${termId ? `?termId=${termId}` : ''}` : null,
  );
  const progress = useApi(student ? `/exams/reports/progress/${student.id}` : null);
  const transcript = useApi(student ? `/exams/reports/transcript/${student.id}` : null);

  return (
    <>
      <PageHeader title="Results" description="Report cards need a connection." />
      {!local ? (
        <LoadingBlock />
      ) : !student ? (
        <EmptyState title="No students to show">
          Results appear for your children once the school has verified your relationship.
        </EmptyState>
      ) : (
        <>
          <FilterBar>
            <Select
              aria-label="Student"
              value={student.id}
              onChange={(e) => setStudentId(e.target.value)}
              className="!w-60"
            >
              {local.students.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
            <Select
              aria-label="Term"
              value={termId}
              onChange={(e) => setTermId(e.target.value)}
              className="!w-44"
            >
              <option value="">Whole year</option>
              {local.terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
            <Button size="sm" variant="secondary" onClick={() => window.print()}>
              Print
            </Button>
          </FilterBar>
          {card.error ? (
            <Alert>
              {card.error.status === 404
                ? 'No results to show. Without the “View results” permission you can open only your own children.'
                : card.error.message}
            </Alert>
          ) : !card.data || card.data.student.id !== student.id ? (
            <LoadingBlock />
          ) : (
            <Card card={card.data} />
          )}
          {progress.data?.studentId === student.id && (
            <Panel title="Progress by term" className="mt-3">
              <ul className="space-y-1 text-sm">
                {progress.data.terms.map((t) => (
                  <li key={t.termId}>
                    {t.term}: {show(t.average)}
                    {t.grade && ` (${t.grade.letter})`}
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          {transcript.data?.student.id === student.id && (
            <Panel title="Transcript" className="mt-3">
              {transcript.data.years.length === 0 && (
                <p className="text-sm text-muted">No results yet.</p>
              )}
              {transcript.data.years.map((y) => (
                <div key={y.year} className="mb-3 text-sm">
                  <h3 className="font-semibold">
                    {y.year} · {y.class} · average {show(y.average)} {y.grade && `(${y.grade})`}
                  </h3>
                  <ul>
                    {y.subjects.map((s) => (
                      <li key={s.name}>
                        {s.name}: {s.percent} {s.grade && `(${s.grade})`}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </Panel>
          )}
        </>
      )}
    </>
  );
}
