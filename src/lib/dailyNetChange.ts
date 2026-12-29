import { groupDailyBreakdown, type DailyBreakdown } from './dailyBreakdown';

export interface DailyNetChange {
  nowEUR: number | null; prevEUR: number | null; changeEUR: number; changePct: number | null; prevDate: string;
  estimated: boolean;
}

/** Açık gün: her toplam kendi gününün kuruyla. Eski kur yoksa rakam üretilmez. */
export function dailyNetChange(nowTRY: number, prevTRY: number | null | undefined, eurTry: number, prevDate: string, prevEurTry: number): DailyNetChange | null {
  if (!(eurTry > 0) || !(prevEurTry > 0) || !(nowTRY > 0) || !prevTRY || !(prevTRY > 0)) return null;
  const nowEUR = nowTRY / eurTry;
  const prevEUR = prevTRY / prevEurTry;
  const changeEUR = nowEUR - prevEUR;
  return { nowEUR, prevEUR, changeEUR, changePct: (changeEUR / prevEUR) * 100, prevDate, estimated: true };
}

export interface DailyClose { report_date: string; pnl_eur_day: number | null; wealth_eur?: number | null }
export function officialDailyChange(report: DailyClose | null): DailyNetChange | null {
  if (report?.pnl_eur_day == null || !Number.isFinite(Number(report.pnl_eur_day))) return null;
  return { nowEUR: report.wealth_eur ?? null, prevEUR: null, changeEUR: Number(report.pnl_eur_day), changePct: null,
    prevDate: report.report_date, estimated: false };
}

/** Sadece sunum. Resmi kapanışın kârı zaten rapordadır; akış bilinmiyorsa 0 uydurulmaz.
 * Resmi kip canlı dökümü kullanmaz — aksi halde günün tahmini düzeltmesi resmi toplamla karışır. */
export function dailyChangeDisplay(change: DailyNetChange, breakdown: DailyBreakdown | null | undefined) {
  if (!change.estimated) {
    return { marketEUR: change.changeEUR, flowEUR: null, correctionEUR: 0, totalEUR: change.changeEUR };
  }
  if (breakdown) return groupDailyBreakdown(breakdown);
  return { marketEUR: null, flowEUR: null, correctionEUR: 0, totalEUR: change.changeEUR };
}

/** Canlı servet yokken günlük kart rakam üretmez (yükleme / boş holdings). */
export function currentWealthReady(holdings: { quantity?: number | string | null; current_price?: number | string | null }[], totalValueTRY: number, eurTry: number): boolean {
  return holdings.length > 0 && totalValueTRY > 0 && eurTry > 0;
}
