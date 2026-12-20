import { useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { ChevronDown, School, X } from 'lucide-react';

const linkBase =
  'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-white/60';
const linkState = ({ isActive }) =>
  `${linkBase} ${isActive ? 'bg-white/10 text-white' : 'text-slate-300 hover:bg-white/5 hover:text-white'}`;

function Brand({ school, collapsed }) {
  const name = school?.branding?.displayName ?? school?.name ?? 'School Management';
  return (
    <div
      className={`flex h-14 shrink-0 items-center gap-3 border-b border-white/10 ${collapsed ? 'justify-center px-2' : 'px-4'}`}
    >
      {school?.branding?.logoUrl ? (
        <img
          src={school.branding.logoUrl}
          alt=""
          className="size-8 rounded bg-white object-contain"
        />
      ) : (
        <span className="flex size-8 items-center justify-center rounded bg-primary text-white">
          <School className="size-5" aria-hidden="true" />
        </span>
      )}
      {!collapsed && (
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-white" title={name}>
            {name}
          </span>
          {school?.code && <span className="block text-xs text-slate-400">{school.code}</span>}
        </span>
      )}
    </div>
  );
}

function Group({ item, collapsed, onNavigate }) {
  const { pathname } = useLocation();
  const containsActive = item.children.some((c) => pathname.startsWith(c.to));
  const [open, setOpen] = useState(containsActive);
  const Icon = item.icon;

  // Collapsed rail: no room for a sub-menu, so the children are shown as their own icons.
  if (collapsed) {
    return (
      <li className="mt-2 border-t border-white/10 pt-2">
        <ul className="space-y-1">
          {item.children.map((c) => (
            <NavItem key={c.key} item={c} collapsed onNavigate={onNavigate} />
          ))}
        </ul>
      </li>
    );
  }
  const expanded = open || containsActive;
  return (
    <li>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setOpen((v) => !v)}
        className={`${linkBase} w-full text-slate-300 hover:bg-white/5 hover:text-white`}
      >
        <Icon className="size-5 shrink-0" aria-hidden="true" />
        <span className="flex-1 text-start">{item.label}</span>
        <ChevronDown
          className={`size-4 transition-transform ${expanded ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
      {expanded && (
        <ul className="mt-1 space-y-1 ps-5">
          {item.children.map((c) => (
            <NavItem key={c.key} item={c} onNavigate={onNavigate} />
          ))}
        </ul>
      )}
    </li>
  );
}

function NavItem({ item, collapsed, onNavigate }) {
  const Icon = item.icon;
  return (
    <li>
      <NavLink
        to={item.to}
        end={item.to === '/' || item.to === '/platform'}
        className={(s) => `${linkState(s)} ${collapsed ? 'justify-center px-0' : ''}`}
        title={collapsed ? item.label : undefined}
        aria-label={collapsed ? item.label : undefined}
        onClick={onNavigate}
      >
        <Icon className="size-5 shrink-0" aria-hidden="true" />
        {!collapsed && <span className="truncate">{item.label}</span>}
      </NavLink>
    </li>
  );
}

function NavTree({ sections, collapsed, onNavigate }) {
  return (
    <ul className="space-y-1">
      {sections.map((item) =>
        item.children ? (
          <Group key={item.key} item={item} collapsed={collapsed} onNavigate={onNavigate} />
        ) : (
          <NavItem key={item.key} item={item} collapsed={collapsed} onNavigate={onNavigate} />
        ),
      )}
    </ul>
  );
}

/**
 * Dark navy sidebar. Desktop: expanded or collapsed to an icon rail (user preference).
 * Tablet: always the icon rail (the shell passes collapsed=true below 1024 px). Mobile: off-canvas drawer opened from the top bar.
 */
export function Sidebar({ school, schoolNav, platformNav, collapsed, mobileOpen, onCloseMobile }) {
  const body = (isCollapsed, onNavigate) => (
    <nav aria-label="Main" className="flex-1 overflow-y-auto px-2 py-3">
      {schoolNav.length > 0 && (
        <NavTree sections={schoolNav} collapsed={isCollapsed} onNavigate={onNavigate} />
      )}
      {platformNav.length > 0 && (
        <>
          {!isCollapsed && (
            <p className="mb-1 mt-4 px-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Platform
            </p>
          )}
          {isCollapsed && schoolNav.length > 0 && <div className="my-2 border-t border-white/10" />}
          <NavTree sections={platformNav} collapsed={isCollapsed} onNavigate={onNavigate} />
        </>
      )}
    </nav>
  );

  return (
    <>
      {/* Tablet + desktop */}
      <aside
        className={`sticky top-0 hidden h-screen shrink-0 flex-col bg-sidebar sm:flex print:hidden ${collapsed ? 'w-16' : 'w-64'}`}
      >
        <Brand school={school} collapsed={collapsed} />
        {body(collapsed)}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 sm:hidden"
          role="dialog"
          aria-modal="true"
          aria-label="Navigation"
        >
          <div className="absolute inset-0 bg-ink/50" onClick={onCloseMobile} aria-hidden="true" />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col bg-sidebar">
            <div className="flex items-center justify-between pe-2">
              <div className="min-w-0 flex-1">
                <Brand school={school} />
              </div>
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Close navigation"
                className="rounded-md p-2 text-slate-300 hover:bg-white/10 hover:text-white"
              >
                <X className="size-5" aria-hidden="true" />
              </button>
            </div>
            {body(false, onCloseMobile)}
          </aside>
        </div>
      )}
    </>
  );
}
