// Rule-based flags that something may need an administrator's attention. Plain counts from the
// records, each only for someone who may see that kind of record. They are prompts for a person
// to look; nothing is decided from them. No names are produced here.
import { REPORTS } from '../reports/definitions.js';
import { today, toDate } from '../students/core.js';

const report = (key) => REPORTS.find((r) => r.key === key);

const RULES = [
  {
    key: 'over-capacity',
    label: 'Classes with more students than places',
    needs: ['academics.read', 'students.read.all'],
    where: '/reports?report=capacity',
    count: async (tx, schoolId) => {
      const built = await report('capacity').build(tx, schoolId, {});
      return built.rows.filter((r) => Number(r.used) > 100).length;
    },
  },
  {
    key: 'low-stock',
    label: 'Items at or below their minimum stock',
    needs: ['inventory.read'],
    where: '/inventory?tab=report',
    count: async (tx, schoolId) =>
      (await report('inventory').build(tx, schoolId, {})).rows.filter((r) => r.state === 'Low')
        .length,
  },
  {
    key: 'repeat-absence',
    label: 'Students absent 3 or more days in the last 14',
    needs: ['attendance.review', 'students.read.all'],
    where: '/attendance',
    count: async (tx, schoolId) => {
      const [{ n }] = await tx.$queryRaw`
        SELECT count(*)::int AS n FROM (
          SELECT student_id FROM student_attendance
          WHERE school_id = ${schoolId}::uuid AND status = 'ABSENT'
            AND date >= current_date - 14 AND session = 0
          GROUP BY student_id HAVING count(DISTINCT date) >= 3) s`;
      return n;
    },
  },
  {
    key: 'overdue-invoices',
    label: 'Fee invoices past their due date and not fully paid',
    needs: ['finance.reports.read'],
    where: '/reports?report=outstanding',
    count: (tx, schoolId) =>
      tx.invoice.count({
        where: {
          schoolId,
          status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
          dueDate: { lt: toDate(today()) },
        },
      }),
  },
  {
    key: 'papers-to-review',
    label: 'Examination papers waiting for review',
    needs: ['results.review'],
    where: '/exams',
    count: (tx, schoolId) => tx.examPaper.count({ where: { schoolId, status: 'SUBMITTED' } }),
  },
  {
    key: 'leave-pending',
    label: 'Leave requests waiting for a decision',
    needs: ['leave.approve'],
    where: '/hr?tab=leave',
    count: (tx, schoolId) => tx.leaveRequest.count({ where: { schoolId, status: 'PENDING' } }),
  },
  {
    key: 'overdue-loans',
    label: 'Library books past their return date',
    needs: ['library.manage'],
    where: '/library',
    count: (tx, schoolId) =>
      tx.libraryLoan.count({
        where: { schoolId, status: 'OPEN', dueOn: { lt: toDate(today()) } },
      }),
  },
];

/** The flags this user may see, each with its count and where to look. */
export async function attentionOf(req) {
  const rules = RULES.filter((r) => r.needs.every((p) => req.auth.permissions.has(p)));
  return req.tenant(async (tx) => {
    const out = [];
    for (const rule of rules) {
      try {
        out.push({
          key: rule.key,
          label: rule.label,
          where: rule.where,
          count: await rule.count(tx, req.auth.schoolId),
        });
      } catch {
        // A rule that cannot be worked out (for example no school year yet) is left out.
      }
    }
    return out;
  });
}
