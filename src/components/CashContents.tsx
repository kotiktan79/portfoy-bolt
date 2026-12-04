import type { Holding } from '../lib/supabase';
import { policyCashContents } from '../lib/policyAllocation';

export function CashContents({ holdings }: { holdings: Holding[] }) {
  const rows = policyCashContents(holdings);
  return <dl aria-label="Nakit içeriği" className="mt-2 space-y-1 text-xs text-slate-600 dark:text-gray-300">
    {rows.length ? rows.map(row => <div key={row.symbol} className="flex justify-between gap-3">
      <dt>{row.symbol}</dt><dd className="tabular-nums">{row.eur == null ? '—' : `€${Math.round(row.eur).toLocaleString('tr-TR')}`}</dd>
    </div>) : <div>Nakit pozisyonu yok.</div>}
  </dl>;
}
