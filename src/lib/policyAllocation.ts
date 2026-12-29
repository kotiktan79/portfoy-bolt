// Politika dağılımı — Plan, Dağılım, X-Ray ve simülatör aynı sınıfları kullanır.
// Payda: miktarı > 0 olan pozisyonlar. Kasa (cash) ve portföy dışı kasa bakiyesi yok.
// Altın (commodity) paydadadır; satılmaz, fazla ise seyreltilir.

import { Holding } from './supabase';
import { getFxRatesFromHoldings, holdingValueTRY } from './fx';
import { allocationClassFor, isHouseMoney, type AllocationClass } from '../config/portfolioPolicy';
import { euroCashEUR } from './buyPlan';
import { planRebalance, type RebalanceAction, type RebalanceRow } from './rebalance';
import { isClosedHolding } from './openPosition';

export interface PolicySnapshot {
  rows: RebalanceRow[];
  actions: RebalanceAction[];
  annual: boolean;
  totalEUR: number;
  totalTRY: number;
  eurRate: number;
  xeonEUR: number;
  /** Hedef paydasının dışında. Kasadan ayrı. */
  houseMoneyEUR: number;
  houseMoneyTRY: number;
}

export function policySnapshot(holdings: Holding[], asOf: Date = new Date()): PolicySnapshot {
  const fx = getFxRatesFromHoldings(holdings);
  const eur = fx.eur > 0 ? fx.eur : 0;
  const values: Partial<Record<AllocationClass, number>> = {};
  let xeonEUR = 0;
  let totalTRY = 0;
  let houseMoneyTRY = 0;
  let houseMoneyEUR = 0;
  for (const h of holdings) {
    if (isClosedHolding(h)) continue;
    const tryValue = holdingValueTRY(h, fx);
    if (isHouseMoney(h)) {
      houseMoneyTRY += tryValue;
      if (eur > 0) houseMoneyEUR += tryValue / eur;
      continue;
    }
    const cls = allocationClassFor(h);
    if (!cls) continue;
    totalTRY += tryValue;
    if (!(eur > 0)) continue;
    const v = tryValue / eur;
    values[cls] = (values[cls] || 0) + v;
    if (String(h.symbol || '').toUpperCase() === 'XEON') xeonEUR += v;
  }
  const plan = planRebalance({ valuesEUR: values, xeonEUR, euroCashEUR: euroCashEUR(holdings), asOf });
  return { ...plan, totalTRY, eurRate: eur, xeonEUR, houseMoneyEUR, houseMoneyTRY };
}

/** Nakit satırının içeriği; mevcut payda/hedef/öneri hesaplarına girmez. */
export function policyCashContents(holdings: Holding[]): { symbol: string; eur: number | null }[] {
  const fx = getFxRatesFromHoldings(holdings);
  const bySymbol = new Map<string, number>();
  for (const h of holdings) {
    if (isClosedHolding(h) || allocationClassFor(h) !== 'currency') continue;
    const raw = String(h.symbol || '').trim().toUpperCase();
    const symbol = raw === 'EUR' ? 'EURO' : raw;
    bySymbol.set(symbol, (bySymbol.get(symbol) || 0) + holdingValueTRY(h, fx));
  }
  return Array.from(bySymbol, ([symbol, value]) => ({ symbol, eur: fx.eur > 0 ? value / fx.eur : null })).sort((a, b) => a.symbol.localeCompare(b.symbol));
}
