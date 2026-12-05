import type { Holding } from '../../lib/supabase';
import { computePortfolioMetrics } from '../../lib/portfolioMetrics';
import type { DailyReport } from '../../services/reportService';

export const homeEUR = (value: number) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(value);
export const homeDate = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });

export function HomeBalance({ holdings, totalCashValue, report, loading }: {
  holdings: Holding[]; totalCashValue: number; report?: DailyReport | null; loading?: boolean;
}) {
  const m = computePortfolioMetrics(holdings);
  // HeroDashboard'daki aynı kapsam: yatırım portföyü + kasa. Türkiye evi eklenmez.
  const totalTRY = m.totalValueTRY + totalCashValue;
  const valueEUR = m.fxRates.eur > 0 ? totalTRY / m.fxRates.eur : null;
  return <section aria-label="Toplam varlığınız" className="py-4 sm:py-7">
    <div className="flex flex-wrap items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
      <h1 className="font-medium">Toplam varlığınız</h1>
      <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] dark:bg-slate-800">Tahmini</span>
    </div>
    <p aria-label="Toplam varlık EUR" className="mt-3 break-words text-5xl font-semibold tracking-[-0.05em] text-slate-950 tabular-nums sm:text-7xl dark:text-white">{loading || valueEUR == null ? '—' : homeEUR(valueEUR)}</p>
    <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
      <span aria-label="Toplam varlık TL">{loading ? '—' : `${Math.round(totalTRY).toLocaleString('tr-TR')} TL`}</span>
      <span className="mx-2" aria-hidden="true">·</span>Portföy ve kasa
    </p>
    <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">Son resmi kapanış: {report ? homeDate(report.report_date) : 'veri bekleniyor'}</p>
  </section>;
}
