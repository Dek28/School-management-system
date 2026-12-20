import { useState } from 'react';
import { Lock } from 'lucide-react';
import { useAuth } from '../../context/AuthContext.jsx';
import { Alert } from '../../components/ui/Card.jsx';
import { FilterBar, PageHeader } from '../../components/ui/Panel.jsx';
import { Select } from '../../components/ui/Field.jsx';
import { AsyncContent } from '../../components/ui/States.jsx';
import { StaleNotice } from '../../components/ui/StaleNotice.jsx';
import { useAcademics } from './useAcademics.js';
import { ClassesTab } from './ClassesTab.jsx';
import { GradesTab } from './GradesTab.jsx';
import { SubjectsTab } from './SubjectsTab.jsx';
import { YearsTab } from './YearsTab.jsx';

const TABS = [
  { key: 'years', label: 'Years and calendar', View: YearsTab },
  { key: 'grades', label: 'Grade levels', View: GradesTab },
  { key: 'classes', label: 'Classes', View: ClassesTab },
  { key: 'subjects', label: 'Subjects and rooms', View: SubjectsTab },
];

/**
 * Academic structure: years and calendar, grade levels and curriculum, classes with sections and
 * teachers, subjects and classrooms. Reading works offline from the synchronised copy; changes
 * need a connection (they are administrative and checked by the server).
 */
export function AcademicsPage() {
  const { me } = useAuth();
  const [yearId, setYearId] = useState(null);
  const [tab, setTab] = useState('years');
  const [notice, setNotice] = useState('');
  const [problem, setProblem] = useState('');
  const state = useAcademics(yearId);
  const { data, reload } = state;

  // Changes are offered only while the server is reachable and the user holds the permission.
  const offline = Boolean(me.offlineSession) || Boolean(state.asOf);
  const can = (p) => !offline && me.permissions.includes(p);
  const year = data?.years.find((y) => y.id === data.academicYearId) ?? null;
  const closed = year?.status === 'CLOSED';

  const ctx = {
    data,
    year,
    canYears: can('academics.years.manage'),
    canRef: can('academics.manage'),
    canYearData: can('academics.manage') && !closed && Boolean(year),
    done(message) {
      setProblem('');
      setNotice(message);
      reload();
    },
    async act(fn) {
      setNotice('');
      setProblem('');
      try {
        const message = await fn();
        setNotice(message ?? 'Saved.');
        reload();
      } catch (err) {
        setProblem(err.message);
      }
    },
  };
  const Active = TABS.find((t) => t.key === tab).View;

  return (
    <>
      <PageHeader
        title="Academic structure"
        description="Years, calendar, grade levels, classes, subjects and teachers of your school."
      />
      <StaleNotice asOf={state.asOf} onRetry={reload} />
      <AsyncContent state={state}>
        {(d) =>
          d && (
            <div className="mt-3 space-y-3">
              <FilterBar>
                <label htmlFor="academic-year" className="text-sm text-muted">
                  Academic year
                </label>
                <Select
                  id="academic-year"
                  className="w-56"
                  value={data.academicYearId ?? ''}
                  onChange={(e) => setYearId(e.target.value || null)}
                  disabled={!data.years.length}
                >
                  {data.years.length === 0 && <option value="">No academic years</option>}
                  {data.years.map((y) => (
                    <option key={y.id} value={y.id}>
                      {y.name}
                      {y.status === 'ACTIVE'
                        ? ' (active)'
                        : y.status === 'CLOSED'
                          ? ' (closed)'
                          : ''}
                    </option>
                  ))}
                </Select>
              </FilterBar>

              {closed && (
                <p
                  role="status"
                  className="flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-sm text-muted"
                >
                  <Lock className="size-4 shrink-0" aria-hidden="true" />
                  {year.name} is closed. Its calendar, classes, subjects and teachers can be viewed
                  but not changed.
                </p>
              )}
              {notice && <Alert kind="success">{notice}</Alert>}
              {problem && <Alert>{problem}</Alert>}

              <div
                role="tablist"
                aria-label="Academic structure"
                className="flex flex-wrap gap-1 border-b border-line"
              >
                {TABS.map((t) => (
                  <button
                    key={t.key}
                    id={`tab-${t.key}`}
                    role="tab"
                    type="button"
                    aria-selected={tab === t.key}
                    aria-controls="academics-panel"
                    className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-primary ${
                      tab === t.key
                        ? 'border-primary text-primary'
                        : 'border-transparent text-muted hover:text-ink'
                    }`}
                    onClick={() => setTab(t.key)}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
              <div id="academics-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
                <Active ctx={ctx} />
              </div>
            </div>
          )
        }
      </AsyncContent>
    </>
  );
}
