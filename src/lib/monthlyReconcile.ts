// Aylık pozisyon listesini resmi ay kârına bağlar. Kâr motorunu değiştirmez.
// Kasa (cash_balances) holding satırı değildir; kur etkisi ayrı satırdır.
// Kalan fark Diğer / yuvarlama satırına yazılır; sayılar ölçeklenmez.

import { cashAtClose, kasaFxEUR, snapshotIncludesCash, type CashBal, type CashTx, type TryRates } from './kasaDailyWealth';
import { rateOn, type FxBook } from './monthlyPositionBreakdown';

export const KASA_ROW_LABEL = 'Kasa / nakit kur etkisi';
export const OTHER_ROW_LABEL = 'Diğer / yuvarlama';
export const CORRECTION_LABEL = 'Veri düzeltmesi (kâr/zarar değil)';

export interface MonthReconcileInput {
  positionEUR: number;
  kasaFxEUR: number;
  officialEUR: number | null;
}

export interface MonthReconcileResult {
  positionEUR: number;
  kasaFxEUR: number;
  otherEUR: number;
  totalEUR: number;
  officialEUR: number | null;
}

/** Pozisyon + kasa + diğer = resmi ay kârı. Resmi yoksa diğer 0, toplam açıklanan kadardır. */
export function reconcileMonthTotal(inp: MonthReconcileInput): MonthReconcileResult {
  const positionEUR = Number(inp.positionEUR) || 0;
  const kasa = Number(inp.kasaFxEUR) || 0;
  const explained = positionEUR + kasa;
  if (inp.officialEUR == null || !Number.isFinite(inp.officialEUR)) {
    return { positionEUR, kasaFxEUR: kasa, otherEUR: 0, totalEUR: explained, officialEUR: null };
  }
  const officialEUR = Number(inp.officialEUR);
  const otherEUR = officialEUR - explained;
  return {
    positionEUR,
    kasaFxEUR: kasa,
    otherEUR,
    totalEUR: officialEUR,
    officialEUR,
  };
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
