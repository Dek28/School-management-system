import { forwardRef, useId } from 'react';
import { Search, X } from 'lucide-react';

const control =
  'w-full rounded-md border bg-card px-3 text-sm text-ink placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary/30 disabled:bg-surface disabled:text-muted';
const border = (error) =>
  error ? 'border-danger focus:border-danger' : 'border-line focus:border-primary';

/**
 * Label + control + hint/error, wired for screen readers (aria-invalid, aria-describedby).
 * `children` receives the generated id and aria props when it is a function.
 */
export function FormField({ label, hint, error, required, children, className = '' }) {
  const id = useId();
  const describedBy = error ? `${id}-error` : hint ? `${id}-hint` : undefined;
  const a11y = {
    id,
    'aria-invalid': error ? true : undefined,
    'aria-describedby': describedBy,
    required,
  };
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-ink">
        {label}
        {required && (
          <span className="text-danger" aria-hidden="true">
            {' '}
            *
          </span>
        )}
      </label>
      {typeof children === 'function' ? children(a11y) : children}
      {error ? (
        <p id={`${id}-error`} className="mt-1 text-xs text-danger">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-hint`} className="mt-1 text-xs text-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

export const Input = forwardRef(function Input({ error, className = '', ...props }, ref) {
  return <input ref={ref} className={`h-9 ${control} ${border(error)} ${className}`} {...props} />;
});

export const Select = forwardRef(function Select(
  { error, className = '', children, ...props },
  ref,
) {
  return (
    <select ref={ref} className={`h-9 pe-8 ${control} ${border(error)} ${className}`} {...props}>
      {children}
    </select>
  );
});

export const Textarea = forwardRef(function Textarea({ error, className = '', ...props }, ref) {
  return (
    <textarea ref={ref} className={`py-2 ${control} ${border(error)} ${className}`} {...props} />
  );
});

/** Search box with a clear button. */
export function SearchInput({
  value,
  onChange,
  placeholder = 'Search…',
  label = 'Search',
  className = '',
  ...props
}) {
  return (
    <div className={`relative ${className}`}>
      <Search
        className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
        aria-hidden="true"
      />
      <input
        type="search"
        aria-label={label}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        className={`h-9 ps-9 pe-8 ${control} ${border(false)} [&::-webkit-search-cancel-button]:hidden`}
        {...props}
      />
      {value && (
        <button
          type="button"
          aria-label="Clear search"
          onClick={() => onChange('')}
          className="absolute end-2 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted hover:text-ink"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** Checkbox with label (used in permission pickers and filters). */
export function Checkbox({ label, description, className = '', ...props }) {
  const id = useId();
  return (
    <div className={`flex items-start gap-2 ${className}`}>
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 rounded border-line accent-primary"
        {...props}
      />
      <label htmlFor={id} className="text-sm">
        <span className="text-ink">{label}</span>
        {description && <span className="block text-xs text-muted">{description}</span>}
      </label>
    </div>
  );
}

// Plain wording for the validator's generic messages.
const friendly = (m) =>
  /at least 1 character|^Required$/i.test(m) ? 'Required' : m.charAt(0).toUpperCase() + m.slice(1);

/** Error list from an API 422 response, keyed by field path. */
export function fieldErrors(err) {
  const out = {};
  for (const d of err?.details ?? []) if (d.path && !out[d.path]) out[d.path] = friendly(d.message);
  return out;
}

/**
 * Summary line under a form. When every API field error is already shown next to its field, say
 * so instead of repeating one of them; otherwise fall back to the first error or the message.
 */
export function formErrorText(err, shownFields) {
  const details = err?.details ?? [];
  if (details.length && details.every((d) => shownFields.includes(d.path)))
    return 'Please correct the highlighted fields.';
  return details[0]?.message ?? err?.message ?? 'Something went wrong';
}
