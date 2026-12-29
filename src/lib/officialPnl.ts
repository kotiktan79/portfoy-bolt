// Resmi EUR kâr: daily_reports.pnl_eur_day / pnl_eur_mtd (report_date desc).
// Kapanmış gün ve ay bu kayıttan okunur. Motor yeniden hesabı yalnız resmi satırı
// olmayan gün/ay için kalır. Bitmemiş cari gün ayrıca 'tahmini' etiketlenir.

import type { EurDaily, MonthRow } from './eurPnl';

export interface OfficialReportRow {
  report_date: string;
  pnl_eur_day?: number | string | null;
  pnl_eur_mtd?: number | string | null;
}

export interface OfficialPnlBook {
  dayByDate: Map<string, number>;
  monthByYm: Map<string, { reportDate: string; pnlEUR: number }>;
}

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** report_date desc: her günün ve her ayın ilk (en yeni) resmi satırı kazanır. */
export function buildOfficialPnlBook(rows: OfficialReportRow[]): OfficialPnlBook {
  const sorted = [...rows].sort((a, b) => String(b.report_date).localeCompare(String(a.report_date)));
  const dayByDate = new Map<string, number>();
  const monthByYm = new Map<string, { reportDate: string; pnlEUR: number }>();
  for (const r of sorted) {
    const date = String(r.report_date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const day = num(r.pnl_eur_day);
    if (day != null && !dayByDate.has(date)) dayByDate.set(date, day);
    const mtd = num(r.pnl_eur_mtd);
    const ym = date.slice(0, 7);
    if (mtd != null && !monthByYm.has(ym)) monthByYm.set(ym, { reportDate: date, pnlEUR: mtd });
  }
  return { dayByDate, monthByYm };
}

export function applyOfficialDaily(daily: EurDaily[], book: OfficialPnlBook): EurDaily[] {
  return daily.map(d => {
    const official = book.dayByDate.get(d.date);
    return official == null ? d : { ...d, gainEUR: official };
  });
}

export function applyOfficialMonths(months: MonthRow[], book: OfficialPnlBook): MonthRow[] {
  return months.map(m => {
    const official = book.monthByYm.get(m.month);
    if (!official) return m;
    const inflation = Number(m.inflationEUR) || 0;
    return {
      ...m,
      gainEUR: official.pnlEUR,
      realGainEUR: official.pnlEUR - inflation,
      lastDate: official.reportDate > m.lastDate ? official.reportDate : m.lastDate,
    };
  });
}

export function officialMonthPnlEUR(book: OfficialPnlBook, ym: string): number | null {
  return book.monthByYm.get(ym)?.pnlEUR ?? null;
}
