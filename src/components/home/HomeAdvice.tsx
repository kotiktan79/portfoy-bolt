import { WeeklyBuySummary } from '../BuyPlanCard';
import type { Holding } from '../../lib/supabase';

/** Mevcut haftalık plan metnini kullanır; yeni tavsiye üretmez. */
export function HomeAdvice({ holdings, loading, tone = 'default' }: { holdings: Holding[]; loading?: boolean; tone?: 'default' | 'airy' }) {
  return (
    <section aria-label="Bugün ne yapmalıyım">
      <h2 className="text-sm font-medium text-slate-500">Bugün ne yapmalıyım</h2>
      {loading ? (
        <p className="mt-2 text-lg font-medium text-slate-400">—</p>
      ) : holdings.length === 0 ? (
        <p className="mt-2 text-lg font-medium leading-snug text-slate-900">Bugün yapılacak bir şey yok, tut</p>
      ) : tone === 'airy' ? (
        <div className="mt-3 text-base leading-relaxed text-slate-800 [&_p]:text-base [&_p]:leading-relaxed">
          <WeeklyBuySummary holdings={holdings} />
        </div>
      ) : (
        <div className="mt-2 space-y-1 text-[13px] leading-snug text-slate-800 [&_p]:text-[13px] [&_p]:leading-snug">
          <WeeklyBuySummary holdings={holdings} />
        </div>
      )}
    </section>
  );
}
