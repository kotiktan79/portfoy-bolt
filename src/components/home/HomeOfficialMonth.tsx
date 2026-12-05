import type { DailyReport } from '../../services/reportService';
import { dayInTZ } from '../../lib/eurPnl';
import { homeDate } from './HomeBalance';

export function HomeOfficialMonth({ report }: { report?: DailyReport | null }) {
  const sameMonth = report?.report_date.slice(0, 7) === dayInTZ(new Date()).slice(0, 7);
  const value = sameMonth && report?.pnl_eur_mtd != null && Number.isFinite(Number(report.pnl_eur_mtd)) ? Number(report.pnl_eur_mtd) : null;
  return <p className="mt-4 text-sm text-slate-500 dark:text-slate-400">
    Bu ay: <span aria-label="Resmi aylık kâr" className={value == null ? '' : value >= 0 ? 'font-medium text-emerald-700 dark:text-emerald-400' : 'font-medium text-red-600 dark:text-red-400'}>{value == null ? '—' : `${value >= 0 ? '+' : '−'}${new Intl.NumberFormat('tr-TR', { style: 'currency', currency: 'EUR', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Math.abs(value))}`}</span>
    <span className="ml-2 text-xs">{sameMonth && report ? `${homeDate(report.report_date)} · resmi` : 'Resmi aylık veri bekleniyor'}</span>
  </p>;
}
