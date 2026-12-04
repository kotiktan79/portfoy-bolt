import type { Holding } from '../lib/supabase';
import { isHoldingPriceOld } from '../lib/freshness';
import { dayInTZ } from '../lib/eurPnl';

export function StalePriceSummary({ holdings }: { holdings: Holding[] }) {
  const today = dayInTZ(new Date());
  const count = holdings.filter(h => isHoldingPriceOld(h, today)).length;
  if (!count) return null;
  return <p role="status" className="mx-3 md:mx-5 mt-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-medium text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
    {count} pozisyonun fiyatı 7 günden eski.
  </p>;
}
