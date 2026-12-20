import { Panel } from '../../components/ui/Panel.jsx';
import { ENTRY_LABEL, OUTCOME_LABEL, fmtDay } from './common.js';

/** The student's years one after another: where they studied and how each year ended. */
export function AcademicHistoryTab({ ctx }) {
  const { history } = ctx;
  const byYear = new Map();
  for (const e of history) {
    if (!byYear.has(e.academicYearId))
      byYear.set(e.academicYearId, { name: e.academicYear, rows: [] });
    byYear.get(e.academicYearId).rows.push(e);
  }
  return (
    <Panel
      title="Academic history"
      description="Results and reports of each year will appear here once the examinations module is available."
    >
      {byYear.size === 0 ? (
        <p className="text-sm text-muted">No academic history yet.</p>
      ) : (
        <ol className="space-y-4">
          {[...byYear.values()].map((y) => (
            <li key={y.name}>
              <h3 className="text-sm font-semibold">{y.name}</h3>
              <ul className="mt-1 space-y-1 border-s border-line ps-4 text-sm">
                {[...y.rows].reverse().map((e) => (
                  <li key={e.id}>
                    <span className="font-medium">
                      {e.className}
                      {e.sectionName ? ` (${e.sectionName})` : ''}
                    </span>
                    <span className="text-muted">
                      {' · '}
                      {ENTRY_LABEL[e.entryType]} {fmtDay(e.startDate)}
                      {e.endDate
                        ? ` → ${fmtDay(e.endDate)}: ${OUTCOME_LABEL[e.outcome]}`
                        : ' → current'}
                    </span>
                    {e.note && <span className="block text-xs text-muted">{e.note}</span>}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
