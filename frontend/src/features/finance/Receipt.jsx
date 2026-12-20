import { Dialog } from '../../components/ui/Dialog.jsx';
import { Button } from '../../components/ui/Button.jsx';
import { money } from './common.jsx';

/** A receipt, or a provisional one for money taken without a connection. */
export function Receipt({ payment, studentName, currency, schoolName, onClose }) {
  if (!payment) return null;
  const provisional = !payment.receiptNumber;
  const rows = [
    ['Number', payment.receiptNumber ?? payment.provisionalRef],
    ['Student', studentName || payment.student?.name],
    ['Amount', money(payment.amount, payment.currency ?? currency)],
    ['Date', payment.paidOn],
    ['Method', payment.method ?? 'Cash'],
    ['Reference', payment.reference],
    ['Paid by', payment.payerName],
    ...(payment.allocations ?? []).map((a) => [`Towards ${a.number}`, money(a.amount)]),
  ].filter(([, v]) => v);
  return (
    <Dialog
      open
      onClose={onClose}
      title={provisional ? 'Provisional receipt' : 'Receipt'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => window.print()}>Print</Button>
        </>
      }
    >
      <div className="text-sm">
        <p className="mb-2 font-semibold">{schoolName}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          {rows.map(([k, v]) => (
            <div key={k} className="contents">
              <dt className="text-muted">{k}</dt>
              <dd className="text-ink">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted">
          {provisional
            ? 'Provisional: the school must confirm this payment before it counts.'
            : payment.status === 'REVERSED'
              ? 'REVERSED: this receipt is no longer valid.'
              : 'Recorded by the school. Not verified with a payment provider.'}
        </p>
      </div>
    </Dialog>
  );
}
