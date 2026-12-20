import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { ArrowLeft, Download, Printer } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable } from '../../components/ui/DataTable.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { FilterBar, PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { apiDownload } from '../../services/apiClient.js';
import { useApi } from '../../hooks/useApi.js';
import { useAcademics } from '../academics/useAcademics.js';
import { ENTRY_LABEL, GENDER_LABEL, OUTCOME_LABEL, qs } from './common.js';

function ClassList({ classes }) {
  const { me } = useAuth();
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');
  const [error, setError] = useState('');
  const state = useApi(classId ? `/students/class-list${qs({ classId, sectionId })}` : null);
  const sections = classes.find((c) => c.id === classId)?.sections ?? [];
  const data = state.data;

  const columns = [
    { key: 'n', header: 'No.', cell: (s) => s.number },
    { key: 'a', header: 'Admission no.', cell: (s) => s.admissionNo },
    { key: 'name', header: 'Name', cell: (s) => <span className="font-medium">{s.fullName}</span> },
    { key: 'g', header: 'Gender', cell: (s) => GENDER_LABEL[s.gender] ?? '' },
    { key: 's', header: 'Section', cell: (s) => s.section || '—' },
  ];

  return (
    <Panel
      title="Class list"
      actions={
        data && (
          <>
            <Button size="sm" variant="secondary" icon={Printer} onClick={() => window.print()}>
              Print
            </Button>
            {me.permissions.includes('students.export') && (
              <Button
                size="sm"
                variant="secondary"
                icon={Download}
                onClick={() =>
                  apiDownload(
                    `/students/class-list${qs({ classId, sectionId, format: 'xlsx' })}`,
                    'class-list.xlsx',
                  ).catch((e) => setError(e.message))
                }
              >
                Excel
              </Button>
            )}
          </>
        )
      }
      bodyClassName="p-0"
    >
      <div className="p-4 print:hidden">
        <FilterBar>
          <Select
            aria-label="Class"
            value={classId}
            onChange={(e) => {
              setClassId(e.target.value);
              setSectionId('');
            }}
            className="!w-56"
          >
            <option value="">Choose a class</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
          {sections.length > 0 && (
            <Select
              aria-label="Section"
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
              className="!w-40"
            >
              <option value="">All sections</option>
              {sections.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          )}
        </FilterBar>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
      {classId && (
        <AsyncContent state={state}>
          {(d) =>
            d && (
              <>
                <p className="px-4 pb-2 text-sm">
                  <strong>{d.class.name}</strong> · {d.class.academicYear}
                  {d.class.classTeacher ? ` · Class teacher: ${d.class.classTeacher}` : ''} ·{' '}
                  {d.students.length} student(s)
                </p>
                <DataTable
                  caption="Class list"
                  columns={columns}
                  rows={d.students}
                  empty={
                    <p className="px-4 py-6 text-center text-sm text-muted">
                      No students in this class.
                    </p>
                  }
                />
              </>
            )
          }
        </AsyncContent>
      )}
    </Panel>
  );
}

function EnrollmentReport({ years }) {
  const [yearId, setYearId] = useState('');
  const state = useApi(`/students/reports/enrollment${qs({ academicYearId: yearId })}`);

  const columns = [
    {
      key: 'c',
      header: 'Class',
      cell: (c) => (
        <span className="font-medium">
          {c.grade} – {c.name}
          {c.sections.length > 0 && (
            <span className="block text-xs font-normal text-muted">
              {c.sections.map((s) => `${s.name}: ${s.total}`).join(' · ')}
            </span>
          )}
        </span>
      ),
    },
    { key: 'f', header: 'Female', cell: (c) => c.female },
    { key: 'm', header: 'Male', cell: (c) => c.male },
    { key: 't', header: 'Total', cell: (c) => <strong>{c.total}</strong> },
    { key: 'cap', header: 'Capacity', hideBelow: 'sm', cell: (c) => c.capacity ?? '—' },
  ];

  return (
    <Panel
      title="Enrollment report"
      bodyClassName="p-0"
      actions={
        <Button size="sm" variant="secondary" icon={Printer} onClick={() => window.print()}>
          Print
        </Button>
      }
    >
      <div className="p-4 print:hidden">
        <Select
          aria-label="Academic year"
          value={yearId}
          onChange={(e) => setYearId(e.target.value)}
          className="!w-56"
        >
          <option value="">Active year</option>
          {years.map((y) => (
            <option key={y.id} value={y.id}>
              {y.name}
            </option>
          ))}
        </Select>
      </div>
      <AsyncContent state={state}>
        {(d) =>
          d &&
          (d.academicYear ? (
            <>
              <p className="px-4 pb-2 text-sm">
                <strong>{d.academicYear.name}</strong> · {d.totals.total} enrolled (
                {d.totals.female} female, {d.totals.male} male)
              </p>
              <DataTable
                caption="Enrollment by class"
                columns={columns}
                rows={d.classes}
                rowKey={(c) => c.classId}
              />
              {d.movements.length > 0 && (
                <div className="border-t border-line px-4 py-3 text-sm">
                  <h3 className="mb-1 font-semibold">Movements this year</h3>
                  <ul className="space-y-0.5 text-muted">
                    {d.movements.map((m) => (
                      <li key={`${m.entryType}-${m.outcome}`}>
                        {ENTRY_LABEL[m.entryType]}
                        {m.outcome ? ` → ${OUTCOME_LABEL[m.outcome]}` : ' (current)'}: {m.count}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          ) : (
            <p className="px-4 pb-4 text-sm text-muted">No academic year yet.</p>
          ))
        }
      </AsyncContent>
    </Panel>
  );
}

export function ReportsPage() {
  // The school-wide report needs access to every student.
  const canSeeAll = useAuth().me.permissions.includes('students.read.all');
  const structure = useAcademics(null).data;
  const { classes, years } = useMemo(() => {
    if (!structure) return { classes: [], years: [] };
    const grade = new Map(structure.gradeLevels.map((g) => [g.id, g]));
    return {
      years: structure.years,
      classes: [...structure.classes]
        .sort(
          (a, b) =>
            (grade.get(a.gradeLevelId)?.sequence ?? 0) -
              (grade.get(b.gradeLevelId)?.sequence ?? 0) || a.name.localeCompare(b.name),
        )
        .map((c) => ({
          id: c.id,
          label: `${grade.get(c.gradeLevelId)?.name ?? ''} – ${c.name}`,
          sections: structure.sections.filter((s) => s.classId === c.id),
        })),
    };
  }, [structure]);

  return (
    <>
      <Link
        to="/students"
        className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink print:hidden"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All students
      </Link>
      <PageHeader
        title="Class lists and reports"
        description="Who is in each class, and how the year is filling up."
      />
      <div className="space-y-4">
        <ClassList classes={classes} />
        {canSeeAll && <EnrollmentReport years={years} />}
      </div>
    </>
  );
}
