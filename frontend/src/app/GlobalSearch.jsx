import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { Search, UserRound } from 'lucide-react';
import { api } from '../services/apiClient.js';
import { useDebounced } from '../hooks/useApi.js';

/**
 * Searches the pages the user can open and, with users.read, the school's users.
 * Press "/" anywhere to focus it. other modules add students, staff and so on through the same box.
 */
export function GlobalSearch({ links, canSearchUsers, className = '' }) {
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [users, setUsers] = useState([]);
  const debounced = useDebounced(q.trim(), 250);
  const input = useRef(null);
  const root = useRef(null);
  const listId = useId();
  const navigate = useNavigate();

  useEffect(() => {
    const onKey = (e) => {
      const tag = document.activeElement?.tagName;
      if (e.key === '/' && !['INPUT', 'TEXTAREA', 'SELECT'].includes(tag)) {
        e.preventDefault();
        input.current?.focus();
      }
    };
    const onDown = (e) => {
      if (!root.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, []);

  useEffect(() => {
    if (!canSearchUsers || debounced.length < 2) {
      setUsers([]);
      return undefined;
    }
    let cancelled = false;
    api(`/users?pageSize=5&q=${encodeURIComponent(debounced)}`)
      .then((r) => !cancelled && setUsers(r.data))
      .catch(() => !cancelled && setUsers([]));
    return () => {
      cancelled = true;
    };
  }, [debounced, canSearchUsers]);

  const pages = useMemo(() => {
    const term = q.trim().toLowerCase();
    if (!term) return [];
    return links
      .filter((l) => l.label.toLowerCase().includes(term) || l.parent?.toLowerCase().includes(term))
      .slice(0, 6);
  }, [q, links]);

  const show = open && q.trim().length > 0;
  const close = () => {
    setOpen(false);
    setQ('');
  };

  return (
    <div ref={root} className={`relative ${className}`}>
      <Search
        className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted"
        aria-hidden="true"
      />
      <input
        ref={input}
        type="search"
        role="combobox"
        aria-expanded={show}
        aria-controls={listId}
        aria-label="Search"
        placeholder="Search pages and people   /"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') close();
          if (e.key === 'Enter' && pages[0]) {
            navigate(pages[0].to);
            close();
          }
        }}
        className="h-9 w-full rounded-md border border-line bg-surface ps-9 pe-3 text-sm placeholder:text-muted focus:border-primary focus:bg-card focus:outline-none focus:ring-2 focus:ring-primary/30 [&::-webkit-search-cancel-button]:hidden"
      />
      {show && (
        <div
          id={listId}
          className="absolute inset-x-0 top-full z-40 mt-1 rounded-lg border border-line bg-card py-1 shadow-lg"
        >
          {pages.length === 0 && users.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted">No matches</p>
          ) : (
            <>
              {pages.length > 0 && (
                <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  Pages
                </p>
              )}
              {pages.map((p) => {
                const Icon = p.icon;
                return (
                  <Link
                    key={p.to}
                    to={p.to}
                    onClick={close}
                    className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-surface focus-visible:bg-surface focus-visible:outline-none"
                  >
                    <Icon className="size-4 text-muted" aria-hidden="true" />
                    {p.parent ? `${p.parent} › ${p.label}` : p.label}
                  </Link>
                );
              })}
              {users.length > 0 && (
                <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted">
                  People
                </p>
              )}
              {users.map((u) => (
                <Link
                  key={u.id}
                  to={`/settings/users?q=${encodeURIComponent(u.email)}`}
                  onClick={close}
                  className="flex items-center gap-2 px-3 py-2 text-sm hover:bg-surface focus-visible:bg-surface focus-visible:outline-none"
                >
                  <UserRound className="size-4 text-muted" aria-hidden="true" />
                  <span className="truncate">{u.fullName}</span>
                  <span className="truncate text-xs text-muted">{u.email}</span>
                </Link>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
