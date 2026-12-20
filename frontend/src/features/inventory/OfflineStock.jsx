import { SYNC_STATES } from '@sms/shared';
import { useEffect, useState } from 'react';
import { liveQuery } from 'dexie';
import { useOffline } from '../../offline/OfflineContext.jsx';
import { createRepository } from '../../offline/repository.js';
import { Alert } from '../../components/ui/Card.jsx';
import { Panel } from '../../components/ui/Panel.jsx';
import { StatusBadge } from '../../components/ui/StatusBadge.jsx';
import { localToday, Table } from '../finance/common.jsx';
import { MiniForm } from '../hr/shared.jsx';

function useLocal() {
  const { db } = useOffline();
  const [state, setState] = useState({ items: [], records: [] });
  useEffect(() => {
    if (!db) return undefined;
    const sub = liveQuery(async () => {
      const [items, records] = await Promise.all([
        db.inventoryItems.toArray(),
        db.inventoryMovements.toArray(),
      ]);
      return {
        items: items.sort((a, b) => a.name.localeCompare(b.name)),
        records: records.sort((a, b) => (b.createdAtLocal ?? 0) - (a.createdAtLocal ?? 0)),
      };
    }).subscribe({ next: setState, error: () => {} });
    return () => sub.unsubscribe();
  }, [db]);
  return state;
}

const stateOf = (r) => {
  if (r._syncState !== SYNC_STATES.CONFIRMED) return ['warning', 'Waiting to send'];
  if (r.status === 'HELD') return ['danger', 'Held for review'];
  return r.status === 'REJECTED' ? ['neutral', 'Rejected'] : ['success', 'Accepted'];
};

/** Without a connection: record goods in or out. The server checks the balance later. */
export function OfflineStock() {
  const { db, profile, syncNow } = useOffline();
  const { items, records } = useLocal();
  const [notice, setNotice] = useState('');

  async function record(v) {
    const quantity = Number(v.quantity);
    const item = items.find((i) => i.id === v.itemId);
    if (!item || !v.type || !Number.isInteger(quantity) || quantity < 1) {
      throw new Error('Choose an item, received or issued, and a whole quantity');
    }
    const repo = createRepository(db, {
      table: 'inventoryMovements',
      entityType: 'inventory.movement',
      deviceId: profile.deviceId,
    });
    await repo.create({
      id: crypto.randomUUID(),
      type: v.type,
      itemId: item.id,
      quantity,
      reference: v.reference || null,
      onDate: localToday(),
    });
    setNotice('Recorded on this device only. The server has NOT checked it yet.');
    syncNow();
  }

  const nameOf = (id) => items.find((i) => i.id === id)?.name ?? 'Unknown item';
  return (
    <div className="space-y-3">
      <Panel
        title="Record goods without a connection"
        description="Stock shown is from the last download. Corrections and assets need a connection."
      >
        <MiniForm
          fields={[
            {
              name: 'itemId',
              label: 'Item',
              options: items.map((i) => ({
                value: i.id,
                label: `${i.name} (${i.onHand} ${i.unit})`,
              })),
            },
            {
              name: 'type',
              label: 'Received or issued',
              options: [
                { value: 'RECEIPT', label: 'Received' },
                { value: 'ISSUE', label: 'Issued' },
              ],
            },
            { name: 'quantity', label: 'Quantity', type: 'number' },
            { name: 'reference', label: 'Who or what for (optional)' },
          ]}
          submit="Record on this device"
          onSubmit={record}
        />
        {notice && <Alert kind="success">{notice}</Alert>}
      </Panel>
      <Panel title="Recorded on this device" bodyClassName="p-0">
        <Table
          head={[{ label: 'Item' }, { label: 'Quantity' }, { label: 'State' }]}
          rows={records.map((r) => {
            const [tone, label] = stateOf(r);
            return {
              key: r.id,
              cells: [
                nameOf(r.itemId),
                // A queued record has `type`; the server's copy has a signed quantity.
                r.type ? `${r.type === 'ISSUE' ? '−' : '+'}${r.quantity}` : r.quantity,
                <span key="s">
                  <StatusBadge tone={tone} label={label} />
                  {r.holdReason && <span className="block text-xs text-muted">{r.holdReason}</span>}
                </span>,
              ],
            };
          })}
        />
      </Panel>
    </div>
  );
}
