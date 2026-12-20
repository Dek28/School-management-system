/** Small shared building blocks for the auth screens. */
export function Card({ title, subtitle, children }) {
  return (
    <main className="mx-auto flex min-h-screen max-w-md items-center px-4">
      <section className="w-full rounded-lg border border-slate-200 bg-card p-6 shadow-sm">
        <h1 className="text-xl font-semibold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
        <div className="mt-5">{children}</div>
      </section>
    </main>
  );
}

export function Field({ label, id, ...props }) {
  return (
    <div className="mb-4">
      <label htmlFor={id} className="mb-1 block text-sm font-medium">
        {label}
      </label>
      <input
        id={id}
        className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
        {...props}
      />
    </div>
  );
}

export function Button({ children, busy, ...props }) {
  return (
    <button
      type="submit"
      disabled={busy}
      className="w-full rounded-md bg-primary px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60"
      {...props}
    >
      {busy ? 'Please wait…' : children}
    </button>
  );
}

export function Alert({ kind = 'error', children }) {
  if (!children) return null;
  const color =
    { error: 'text-danger', info: 'text-ink', success: 'text-success' }[kind] ?? 'text-success';
  return (
    <p role={kind === 'error' ? 'alert' : 'status'} className={`mb-4 text-sm ${color}`}>
      {children}
    </p>
  );
}

/** Reads a single-use token from the URL fragment (#token=…), which is never sent to servers. */
export function tokenFromHash() {
  return new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token') ?? '';
}

/** First field error from a 422 response, else the message. */
export function errorText(err) {
  return err?.details?.[0]?.message ?? err?.message ?? 'Something went wrong';
}
