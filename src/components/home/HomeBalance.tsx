import type { Holding } from '../../lib/supabase';
import { computePortfolioMetrics } from '../../lib/portfolioMetrics';
import type { DailyReport } from '../../services/reportService';
import { moneyWithSymbol } from '../../lib/moneyDisplay';

export const homeEUR = (value: number) => new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(value);
export const homeDate = (day: string) => new Date(`${day.slice(0, 10)}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });

export function HomeBalance({ holdings, totalCashValue, report, loading, tone = 'default' }: {
  holdings: Holding[]; totalCashValue: number; report?: DailyReport | null; loading?: boolean; tone?: 'default' | 'onColor' | 'airy' | 'kpi';
}) {
  const m = computePortfolioMetrics(holdings);
  // HeroDashboard'daki aynı kapsam: yatırım portföyü + kasa. Türkiye evi eklenmez.
  const totalTRY = m.totalValueTRY + totalCashValue;
  const valueEUR = m.fxRates.eur > 0 ? totalTRY / m.fxRates.eur : null;
  const onColor = tone === 'onColor';
  const kpi = tone === 'kpi';
  return <section aria-label="Toplam varlığınız" className={tone === 'airy' ? 'px-0' : 'px-0 pt-0'}>
    <div className={`flex flex-wrap items-center gap-2 text-sm ${onColor ? 'text-sky-50' : 'text-slate-500'}`}>
      <h1 className="font-medium">Toplam varlığınız</h1>
      <span className={`rounded-full px-2 py-0.5 text-[11px] ${onColor ? 'bg-white/15 text-white' : 'bg-slate-100'}`}>Tahmini</span>
    </div>
    <p aria-label="Toplam varlık EUR" className={`mt-3 whitespace-nowrap font-semibold tracking-[-0.05em] tabular-nums ${kpi ? 'text-3xl sm:text-4xl' : 'text-5xl sm:text-6xl'} ${onColor ? 'text-white' : 'text-slate-950'}`}>{loading || valueEUR == null ? '—' : homeEUR(valueEUR)}</p>
    <p className={`mt-2 text-base ${onColor ? 'text-sky-50' : 'text-slate-500'}`}>
      <span aria-label="Toplam varlık TL" className="whitespace-nowrap tabular-nums">{loading ? '—' : moneyWithSymbol(Math.round(totalTRY).toLocaleString('tr-TR'), '₺')}</span>
    </p>
    <p className={`mt-1 text-xs ${onColor ? 'text-sky-100' : 'text-slate-400'}`}>Son resmi kapanış: {report ? homeDate(report.report_date) : 'veri bekleniyor'}</p>
  </section>;
}
