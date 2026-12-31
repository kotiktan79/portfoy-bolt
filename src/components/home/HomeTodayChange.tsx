import { DailyNetChangeCard } from '../DailyNetAndSchedule';
import type { Holding } from '../../lib/supabase';

/** Ana sayfa: piyasa değişimi display.marketEUR; akış/düzeltme yalnız ≥ €1. */
export function HomeTodayChange({ holdings, loading }: { holdings: Holding[]; loading?: boolean }) {
  if (loading) {
    return (
      <section aria-label="Bugünkü değişim">
        <p className="text-sm text-zinc-500">Bugünkü değişim</p>
        <p className="mt-2 text-3xl font-semibold tabular-nums text-zinc-400">—</p>
      </section>
    );
  }
  return <DailyNetChangeCard holdings={holdings} variant="market" />;
}
