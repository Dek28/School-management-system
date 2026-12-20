import { useSearchParams } from 'react-router';
import { useAuth } from '../../context/AuthContext.jsx';
import { useApi } from '../../hooks/useApi.js';
import { PageHeader } from '../../components/ui/Panel.jsx';
import { Catalogue } from './Catalogue.jsx';
import { Desk } from './Desk.jsx';
import { Fines, MyLoans, Overview, Reservations } from './Records.jsx';

export function LibraryPage() {
  const { me } = useAuth();
  const [params, setParams] = useSearchParams();
  const online = !me.offlineSession;
  const can = (p) => me.permissions.includes(p);
  const desk = can('library.circulate');
  const tabs = [
    ...(desk ? [{ key: 'desk', label: 'Lend and return', View: Desk }] : []),
    ...(online
      ? [
          { key: 'catalogue', label: 'Catalogue', View: Catalogue },
          { key: 'mine', label: 'My loans', View: MyLoans },
        ]
      : []),
    ...(online && desk
      ? [
          { key: 'reservations', label: 'Reservations', View: Reservations },
          { key: 'fines', label: 'Fines', View: Fines },
          { key: 'overview', label: 'Reports and rules', View: Overview },
        ]
      : []),
  ];
  const tab = tabs.find((t) => t.key === params.get('tab')) ?? tabs[0];
  // Settings are read once here so every tab can show the loan rules.
  const settings = useApi(online && desk ? '/library/settings' : null);

  return (
    <>
      <PageHeader title="Library" description="Books, copies and who has them." />
      <div role="tablist" className="mb-3 flex flex-wrap gap-1 border-b border-line">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            role="tab"
            aria-selected={tab.key === t.key}
            onClick={() => setParams({ tab: t.key })}
            className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${
              tab.key === t.key ? 'border-primary text-primary' : 'border-transparent text-muted'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab ? (
        <tab.View settings={settings} />
      ) : (
        <p className="text-sm text-muted">The library needs a connection.</p>
      )}
    </>
  );
}
