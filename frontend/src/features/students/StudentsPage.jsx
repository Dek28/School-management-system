import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Download, FileSpreadsheet, ListChecks, UserPlus } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { apiDownload } from '../../services/apiClient.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { DataTable, Pagination } from '../../components/ui/DataTable.jsx';
import { Checkbox, Select, SearchInput } from '../../components/ui/Field.jsx';
import { FilterBar, PageHeader, Panel } from '../../components/ui/Panel.jsx';
import { StaleNotice } from '../../components/ui/StaleNotice.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { useAcademics } from '../academics/useAcademics.js';
import { GENDER_LABEL, STATUS_BADGE, fullNameOf, qs } from './common.js';
import { RegisterDialog } from './RegisterDialog.jsx';
import { useStudentList } from './useStudents.js';

const PAGE_SIZE = 25;

export function StudentsPage() {
  const { me } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [filters, setFilters] = useState({
    status: '',
    gender: '',
    classId: '',
    duplicates: false,
    sort: 'name',
  });
  const [page, setPage] = useState(1);
  const [registering, setRegistering] = useState(false);
  const [notice, setNotice] = useState('');
  const [exportError, setExportError] = useState('');

  // The search waits for a pause in typing, and a new search starts at the first page.
  useEffect(() => {
    const t = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const query = useMemo(
    () => ({
      q,
      status: filters.status,
      gender: filters.gender,
      classId: filters.classId,
      duplicates: filters.duplicates,
      sort: filters.sort,
      order: 'asc',
      page,
      pageSize: PAGE_SIZE,
    }),
    [q, filters, page],
  );
  const state = useStudentList(query);
  const academics = useAcademics(null);
  const structure = academics.data;
  const classes = useMemo(() => {
    if (!structure) return [];
    const grade = new Map(structure.gradeLevels.map((g) => [g.id, g]));
    return [...structure.classes]
      .sort(
        (a, b) =>
          (grade.get(a.gradeLevelId)?.sequence ?? 0) - (grade.get(b.gradeLevelId)?.sequence ?? 0) ||
          a.name.localeCompare(b.name),
      )
      .map((c) => ({ id: c.id, label: `${grade.get(c.gradeLevelId)?.name ?? ''} – ${c.name}` }));
  }, [structure]);
  const year = structure?.years.find((y) => y.id === structure.academicYearId) ?? null;

  const offline = Boolean(me.offlineSession) || Boolean(state.asOf);
  const can = (p) => me.permissions.includes(p);
  const items = state.data?.items ?? [];
  const meta = state.data?.meta ?? { page: 1, pageSize: PAGE_SIZE, total: 0 };

  const set = (patch) => {
    setFilters((f) => ({ ...f, ...patch }));
    setPage(1);
  };

  async function exportAll() {
    setExportError('');
    try {
      await apiDownload(
        `/students/export${qs({
          q,
          status: filters.status,
          gender: filters.gender,
          classId: filters.classId,
          duplicates: filters.duplicates,
          sort: filters.sort,
        })}`,
        'students.xlsx',
      );
    } catch (err) {
      setExportError(err.message);
    }
  }

  const columns = [
    {
      key: 'no',
      header: 'Admission no.',
      cell: (s) =>
        s.admissionNo ?? (
          <span
            className="text-xs text-muted"
            title="Issued when this registration reaches the server"
          >
            Pending
          </span>
        ),
    },
    {
      key: 'name',
      header: 'Name',
      cell: (s) => (
        <span className="flex flex-wrap items-center gap-2">
          {offline || s.unsent ? (
            <span className="font-medium">{fullNameOf(s)}</span>
          ) : (
            <Link className="font-medium text-primary hover:underline" to={`/students/${s.id}`}>
              {fullNameOf(s)}
            </Link>
          )}
          {s.unsent && <StatusBadge tone="warning" label="Not sent yet" />}
          {s.duplicateOfId && <StatusBadge tone="danger" label="Possible duplicate" />}
        </span>
      ),
    },
    { key: 'gender', header: 'Gender', hideBelow: 'md', cell: (s) => GENDER_LABEL[s.gender] ?? '' },
    {
      key: 'class',
      header: 'Class',
      hideBelow: 'sm',
      cell: (s) =>
        s.placement
          ? `${s.placement.className}${s.placement.sectionName ? ` (${s.placement.sectionName})` : ''}`
          : '—',
    },
    {
      key: 'status',
      header: 'Status',
      cell: (s) => (
        <StatusBadge
          tone={STATUS_BADGE[s.status]?.tone}
          label={STATUS_BADGE[s.status]?.label ?? s.status}
        />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="Students"
        description="Admission, enrollment and records of your school's students."
        actions={
          <>
            <Link
              to="/students/classes"
              className="inline-flex h-9 items-center gap-2 rounded-md border border-line bg-card px-4 text-sm font-medium text-ink hover:bg-surface"
            >
              <ListChecks className="size-4" aria-hidden="true" />
              Class lists and reports
            </Link>
            {can('students.import') && !offline && (
              <Link
                to="/students/import"
                className="inline-flex h-9 items-center gap-2 rounded-md border border-line bg-card px-4 text-sm font-medium text-ink hover:bg-surface"
              >
                <FileSpreadsheet className="size-4" aria-hidden="true" />
                Import from Excel
              </Link>
            )}
            {can('students.export') && !offline && (
              <Button variant="secondary" icon={Download} onClick={exportAll}>
                Export
              </Button>
            )}
            {can('students.create') && (
              <Button icon={UserPlus} onClick={() => setRegistering(true)}>
                Register student
              </Button>
            )}
          </>
        }
      />
      <StaleNotice asOf={state.asOf} onRetry={state.reload} />
      {notice && (
        <div className="mb-3">
          <Alert kind="success">{notice}</Alert>
        </div>
      )}
      {exportError && (
        <div className="mb-3">
          <Alert>{exportError}</Alert>
        </div>
      )}

      <FilterBar>
        <SearchInput
          value={search}
          onChange={setSearch}
          label="Search students"
          placeholder="Name or admission number"
          className="w-64"
        />
        <Select
          aria-label="Status"
          value={filters.status}
          onChange={(e) => set({ status: e.target.value })}
          className="!w-40"
        >
          <option value="">All statuses</option>
          {Object.entries(STATUS_BADGE).map(([v, b]) => (
            <option key={v} value={v}>
              {b.label}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Gender"
          value={filters.gender}
          onChange={(e) => set({ gender: e.target.value })}
          className="!w-36"
        >
          <option value="">All genders</option>
          {Object.entries(GENDER_LABEL).map(([v, l]) => (
            <option key={v} value={v}>
              {l}
            </option>
          ))}
        </Select>
        {classes.length > 0 && (
          <Select
            aria-label="Class"
            value={filters.classId}
            onChange={(e) => set({ classId: e.target.value })}
            className="!w-48"
          >
            <option value="">All classes{year ? ` (${year.name})` : ''}</option>
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </Select>
        )}
        <Select
          aria-label="Sort by"
          value={filters.sort}
          onChange={(e) => set({ sort: e.target.value })}
          className="!w-44"
        >
          <option value="name">Sort: name</option>
          <option value="admissionNo">Sort: admission no.</option>
          <option value="admissionDate">Sort: admission date</option>
          <option value="createdAt">Sort: newest</option>
        </Select>
        {!offline && (
          <Checkbox
            label="Possible duplicates"
            checked={filters.duplicates}
            onChange={(e) => set({ duplicates: e.target.checked })}
          />
        )}
      </FilterBar>

      <Panel bodyClassName="p-0">
        <DataTable
          caption="Students"
          columns={columns}
          rows={items}
          loading={state.loading}
          error={state.error}
          onRetry={state.reload}
          onRowClick={offline ? undefined : (s) => !s.unsent && navigate(`/students/${s.id}`)}
          empty={
            <p className="px-4 py-8 text-center text-sm text-muted">
              {q || filters.status || filters.gender || filters.classId || filters.duplicates
                ? 'No students match these filters.'
                : 'No students registered yet.'}
            </p>
          }
        />
        {meta.total > 0 && (
          <Pagination
            page={meta.page}
            pageSize={meta.pageSize}
            total={meta.total}
            onPage={setPage}
          />
        )}
      </Panel>

      <RegisterDialog
        open={registering}
        onClose={() => setRegistering(false)}
        onDone={(message) => {
          setNotice(message);
          state.reload();
        }}
        classes={classes}
        year={year && year.status !== 'CLOSED' ? year : null}
        canEnroll={can('students.enroll')}
      />
    </>
  );
}
