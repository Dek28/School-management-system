import { useApi } from '../../hooks/useApi.js';
import { AccountPanel } from '../staff/AccountPanel.jsx';

/** The student's own login for the student portal (needs "students.accounts"). */
export function StudentAccountTab({ ctx }) {
  const { student, reload } = ctx;
  const account = useApi(`/students/${student.id}/account`);
  return (
    <AccountPanel
      base={`/students/${student.id}`}
      account={account.data?.linked ? account.data : null}
      defaultEmail={student.contact?.email ?? ''}
      canManage
      help="With a login the student sees only their own timetable, attendance, results and fees."
      onChange={(message) => {
        account.reload();
        reload(message);
      }}
    />
  );
}
