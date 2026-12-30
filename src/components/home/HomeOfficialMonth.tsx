import type { DailyReport } from '../../services/reportService';
import { dayInTZ } from '../../lib/eurPnl';
import { homeDate } from './HomeBalance';

export function HomeOfficialMonth({ report, loading }: { report?: DailyReport | null; loading?: boolean }) {
  const sameMonth = report?.report_date.slice(0, 7) === dayInTZ(new Date()).slice(0, 7);
  const value = sameMonth && report?.pnl_eur_mtd != null && Number.isFinite(Number(report.pnl_eur_mtd)) ? Number(report.pnl_eur_mtd) : null;
  const formatted = value == null ? '—' : `${value >= 0 ? '+' : '−'}${new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(value))}`;
  return <section aria-label="Bu ay" className="rounded-3xl bg-white px-5 py-4 dark:bg-zinc-900">
    <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">Bu ay</p>
    <p aria-label="Resmi aylık kâr" className={`mt-2 whitespace-nowrap text-3xl font-semibold tracking-tight tabular-nums ${loading || value == null ? 'text-zinc-400' : value >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{loading ? '—' : formatted}</p>
    <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">{sameMonth && report ? `${homeDate(report.report_date)} · resmi` : 'Resmi aylık veri bekleniyor'}</p>
  </section>;
}
