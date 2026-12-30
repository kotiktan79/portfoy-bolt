import { WeeklyBuySummary } from '../BuyPlanCard';
import type { Holding } from '../../lib/supabase';

/** Mevcut haftalık plan metnini kullanır; yeni tavsiye üretmez. */
export function HomeAdvice({ holdings, loading }: { holdings: Holding[]; loading?: boolean }) {
  return (
    <section aria-label="Bugün ne yapmalıyım" className="rounded-3xl bg-white px-5 py-4 dark:bg-zinc-900">
      <h2 className="text-sm font-medium text-zinc-500 dark:text-zinc-400">Bugün ne yapmalıyım</h2>
      {loading ? (
        <p className="mt-2 text-lg font-medium text-zinc-400">—</p>
      ) : holdings.length === 0 ? (
        <p className="mt-2 text-lg font-medium leading-snug text-zinc-900 dark:text-zinc-50">Bugün yapılacak bir şey yok, tut</p>
      ) : (
        <div className="mt-2 space-y-1.5 text-sm leading-relaxed text-zinc-800 dark:text-zinc-100 [&_p]:text-sm [&_p]:leading-relaxed">
          <WeeklyBuySummary holdings={holdings} />
        </div>
      )}
    </section>
  );
}
