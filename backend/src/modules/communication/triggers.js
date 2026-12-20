/** One function per event that another module reports. All run in that module's transaction. */
import { enqueue, isStaffRoles, memberRecipients, studentRecipients } from './notify.js';

const day = (d) => d.toISOString().slice(0, 10);

export async function onResultsPublished(tx, schoolId, paperId) {
  const paper = await tx.examPaper.findFirst({
    where: { schoolId, id: paperId },
    include: {
      exam: { select: { name: true } },
      classSubject: { include: { subject: { select: { name: true } } } },
    },
  });
  const marks = await tx.mark.findMany({
    where: { schoolId, paperId },
    select: { enrollment: { select: { studentId: true } } },
  });
  return enqueue(tx, schoolId, {
    event: 'results.published',
    key: `results:${paperId}`,
    sourceId: paperId,
    vars: { exam: paper.exam.name, subject: paper.classSubject.subject.name },
    recipients: await studentRecipients(
      tx,
      schoolId,
      marks.map((m) => m.enrollment.studentId),
      'RESULTS',
    ),
  });
}

export async function onPaymentConfirmed(tx, schoolId, payment, currency) {
  return enqueue(tx, schoolId, {
    event: 'payment.confirmed',
    key: `payment:${payment.id}`,
    sourceId: payment.id,
    vars: { amount: `${payment.amount.toFixed(2)} ${currency}`, receipt: payment.receiptNumber },
    recipients: await studentRecipients(tx, schoolId, [payment.studentId], 'PAYMENT'),
  });
}

/** `change` is 'New event', 'Event changed' or 'Event cancelled'. Past events tell nobody. */
export async function onCalendarEvent(tx, schoolId, event, change) {
  if (day(event.endDate) < day(new Date())) return 0;
  return enqueue(tx, schoolId, {
    event: 'calendar.event',
    key: `calendar:${event.id}:${change === 'Event cancelled' ? 'x' : event.version}`,
    sourceId: event.id,
    vars: { change, title: event.title, date: day(event.startDate) },
    recipients: await memberRecipients(
      tx,
      schoolId,
      event.audience === 'STAFF' ? isStaffRoles : undefined,
    ),
  });
}
