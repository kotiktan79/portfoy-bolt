import { DailyNetChangeCard } from '../DailyNetAndSchedule';
import type { Holding } from '../../lib/supabase';

/** Ana sayfa: mevcut günlük değişim kartının aynı hesabını sade gösterir. */
export function HomeTodayChange({ holdings, loading }: { holdings: Holding[]; loading?: boolean }) {
  if (loading) {
    return (
      <section aria-label="Bugünkü değişim" className="rounded-3xl bg-white px-5 py-4 dark:bg-zinc-900">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">Bugünkü değişim</p>
        <p className="mt-2 text-3xl font-semibold tabular-nums text-zinc-400">—</p>
      </section>
    );
  }
  return <DailyNetChangeCard holdings={holdings} variant="simple" />;
}
