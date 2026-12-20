import { useSearchParams } from 'react-router';
import { useAuth } from '../../context/AuthContext.jsx';
import { CONNECTIVITY, useConnectivity } from '../../offline/connectivity.js';
import { PageHeader } from '../../components/ui/Panel.jsx';
import { Assets } from './Assets.jsx';
import { OfflineStock } from './OfflineStock.jsx';
import { Stock, StockReport, StockSetup } from './Stock.jsx';

export function InventoryPage() {
  const { me } = useAuth();
  const { network } = useConnectivity();
  const [params, setParams] = useSearchParams();
  const can = (p) => me.permissions.includes(p);
  const offline = me.offlineSession || network !== CONNECTIVITY.ONLINE;
  const tabs = [
    ...(can('inventory.read')
      ? [
          { key: 'stock', label: 'Stock', View: Stock },
          { key: 'report', label: 'Report', View: StockReport },
        ]
      : []),
    ...(can('inventory.manage') ? [{ key: 'setup', label: 'Items', View: StockSetup }] : []),
    ...(can('assets.read') ? [{ key: 'assets', label: 'Assets', View: Assets }] : []),
  ];
  const tab = tabs.find((t) => t.key === params.get('tab')) ?? tabs[0];
  const header = <PageHeader title="Inventory and assets" description="Stock and property." />;

  if (offline) {
    return (
      <>
        {header}
        {can('inventory.manage') ? (
          <OfflineStock />
        ) : (
          <p className="text-sm text-muted">Inventory and assets need a connection.</p>
        )}
      </>
    );
  }
  if (!tab) return header;
  return (
    <>
      {header}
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
      <tab.View />
    </>
  );
}
