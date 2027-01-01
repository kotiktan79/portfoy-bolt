// Aylık pozisyon listesini resmi ay kârına bağlar. Kâr motorunu değiştirmez.
// Kasa (cash_balances) holding satırı değildir; kur etkisi ayrı satırdır.
// Kalan fark Diğer / yuvarlama satırına yazılır; sayılar ölçeklenmez.

import { cashAtClose, kasaFxEUR, snapshotIncludesCash, type CashBal, type CashTx, type TryRates } from './kasaDailyWealth';
import { rateOn, type FxBook } from './monthlyPositionBreakdown';

export const KASA_ROW_LABEL = 'Kasa / nakit kur etkisi';
export const FEE_ROW_LABEL = 'Stopaj / kesinti (resmi kârda yok)';
export const OTHER_ROW_LABEL = 'Diğer / yuvarlama';
export const CORRECTION_LABEL = 'Veri düzeltmesi (kâr/zarar değil)';

export interface MonthReconcileInput {
  positionEUR: number;
  kasaFxEUR: number;
  officialEUR: number | null;
  /** Listeden düşülen satış stopajı/kesintisi (€). Resmi zincir bunu kâr saymadıysa geri eklenir. */
  withheldFeeEUR?: number;
}

export interface MonthReconcileResult {
  positionEUR: number;
  kasaFxEUR: number;
  feeEUR: number;
  otherEUR: number;
  totalEUR: number;
  officialEUR: number | null;
}

/** Pozisyon + kasa + stopaj + diğer = resmi ay kârı. Resmi yoksa diğer 0. */
export function reconcileMonthTotal(inp: MonthReconcileInput): MonthReconcileResult {
  const positionEUR = Number(inp.positionEUR) || 0;
  const kasa = Number(inp.kasaFxEUR) || 0;
  const withheld = Math.max(0, Number(inp.withheldFeeEUR) || 0);
  const base = positionEUR + kasa;
  if (inp.officialEUR == null || !Number.isFinite(inp.officialEUR)) {
    return { positionEUR, kasaFxEUR: kasa, feeEUR: 0, otherEUR: 0, totalEUR: base, officialEUR: null };
  }
  const officialEUR = Number(inp.officialEUR);
  const gapWithout = officialEUR - base;
  const gapWith = officialEUR - (base + withheld);
  // Stopaj ancak resmi rakama yaklaştırıyorsa satıra girer. Resmi kâr kesintiyi zaten düştüyse eklenmez.
  const feeEUR = withheld > 0 && Math.abs(gapWith) < Math.abs(gapWithout) ? withheld : 0;
  const otherEUR = officialEUR - (base + feeEUR);
  return {
    positionEUR,
    kasaFxEUR: kasa,
    feeEUR,
    otherEUR,
    totalEUR: officialEUR,
    officialEUR,
  };
}

/** Resmi gün kârı servet değişiminden kopmuşsa o gün kâr dışı tutulmuş tutar (€). */
export function officialExcludedEUR(prevWealthEUR: number, wealthEUR: number, dayPnlEUR: number): number {
  return (wealthEUR - prevWealthEUR) - dayPnlEUR;
}

export function ratesOnDay(fx: FxBook, day: string): TryRates {
  return {
    TRY: 1,
    EUR: rateOn(fx.eur, day),
    USD: rateOn(fx.usd, day),
    RUB: rateOn(fx.rub, day),
    RON: rateOn(fx.ron, day),
  };
}

function closeAt(day: string, snapAt: Record<string, string | undefined>, fallback: string): string {
  return snapAt[day] || fallback;
}

/**
 * Ay içindeki kasa kur etkisi (€). Her gün, önceki kapanış bakiyesinin kur değişimi.
 * 2026-11-30 öncesi kapanış kasayı içermez; o günlerden kur etkisi yazılmaz.
 */
export function monthlyKasaFxEUR(opts: {
  current: CashBal[];
  txs: CashTx[];
  startDay: string;
  endDay: string;
  startAt: string;
  endAt: string;
  snapAt: Record<string, string | undefined>;
  fx: FxBook;
  /** Kapanış günleri, artan. Boşsa yalnız başlangıç ve bitiş kullanılır. */
  closeDays?: string[];
}): number {
  if (!snapshotIncludesCash(opts.endDay) && !snapshotIncludesCash(opts.startDay)) return 0;
  const days = (opts.closeDays && opts.closeDays.length
    ? opts.closeDays
    : [opts.startDay, opts.endDay]
  ).filter((d, i, arr) => d >= opts.startDay && d <= opts.endDay && arr.indexOf(d) === i)
    .sort();
  if (days[0] !== opts.startDay) days.unshift(opts.startDay);
  if (days[days.length - 1] !== opts.endDay) days.push(opts.endDay);

  let sum = 0;
  for (let i = 1; i < days.length; i++) {
    const prev = days[i - 1];
    const cur = days[i];
    if (!snapshotIncludesCash(cur)) continue;
    const prevAt = prev === opts.startDay ? opts.startAt : closeAt(prev, opts.snapAt, `${prev}T18:00:00.000Z`);
    const prevCash = cashAtClose(opts.current, opts.txs, prevAt);
    const rp = ratesOnDay(opts.fx, prev);
    const rn = ratesOnDay(opts.fx, cur);
    sum += kasaFxEUR(prevCash, rn, rp, Number(rn.EUR) || 0, Number(rp.EUR) || 0);
  }
  return Math.abs(sum) < 0.005 ? 0 : sum;
}
