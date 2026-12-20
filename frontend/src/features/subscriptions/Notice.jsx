/** Tells everyone in the school when the subscription has run out, and what that means. */
export function SubscriptionNotice({ subscription }) {
  if (!['GRACE', 'EXPIRED'].includes(subscription?.state)) return null;
  return (
    <p role="status" className="mb-3 rounded border border-danger p-2 text-sm print:hidden">
      {subscription.state === 'GRACE'
        ? `The subscription ended on ${subscription.endsOn}. After ${subscription.graceEndsOn} records can only be read and exported.`
        : 'The subscription has expired. Records can be read and exported but not changed. Nothing has been deleted.'}
    </p>
  );
}
