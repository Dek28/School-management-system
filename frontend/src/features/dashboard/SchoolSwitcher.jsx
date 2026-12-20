import { useState } from 'react';
import { useAuth } from '../../context/AuthContext.jsx';

/** Select for users who belong to several active schools. The server re-checks the membership. */
export function SchoolSwitcher({ compact = false }) {
  const { me, switchSchool } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const usable = me.schools.filter((s) => s.status === 'ACTIVE');

  async function onChange(e) {
    if (!e.target.value) return;
    setBusy(true);
    setError('');
    try {
      await switchSchool(e.target.value);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <label
        className={compact ? 'sr-only' : 'mb-1 block text-sm font-medium'}
        htmlFor="school-switcher"
      >
        Active school
      </label>
      <select
        id="school-switcher"
        className="h-9 w-full min-w-48 rounded-md border border-line bg-card px-3 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30"
        value={me.activeSchool?.id ?? ''}
        onChange={onChange}
        disabled={busy}
      >
        {!me.activeSchool && <option value="">Choose a school…</option>}
        {usable.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} ({s.code})
          </option>
        ))}
      </select>
      {error && (
        <p role="alert" className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
