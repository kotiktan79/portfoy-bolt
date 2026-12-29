import { Holding } from '../lib/supabase';
import { getFxRatesFromHoldings, holdingValueTRY } from '../lib/fx';
import {
  BOND_COUPONS,
  EQUITY_DIVIDENDS,
  bondCouponCash,
  couponDueInMonth,
} from '../lib/incomeSchedule';

export interface DividendProfile {
  yieldPct: number;
  payMonths: number[];
  notes?: string;
}

export interface MonthlyDividend {
  month: number;
  monthLabel: string;
  total: number;
  payments: DividendPayment[];
}

export interface DividendPayment {
  symbol: string;
  amount: number;
  yieldPct: number;
  type: 'dividend' | 'staking' | 'coupon';
}

export interface DividendForecast {
  months: MonthlyDividend[];
  annualTotal: number;
  averageMonthly: number;
  effectiveYieldPct: number;
  coverageCount: number;
  uncoveredCount: number;
}

const MONTH_LABELS = [
  'Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz',
  'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara',
];

const BIST_DIVIDEND_PROFILES: Record<string, DividendProfile> = {
  GARAN: { yieldPct: 5.0, payMonths: [3, 9], notes: 'Mart + Eylül' },
  AKBNK: { yieldPct: 5.5, payMonths: [3, 9], notes: 'Mart + Eylül' },
  ISCTR: { yieldPct: 6.0, payMonths: [4], notes: 'Nisan' },
  YKBNK: { yieldPct: 5.0, payMonths: [4], notes: 'Nisan' },
  HALKB: { yieldPct: 4.0, payMonths: [4], notes: 'Nisan' },
  VAKBN: { yieldPct: 4.0, payMonths: [4], notes: 'Nisan' },
  KCHOL: { yieldPct: 2.5, payMonths: [5], notes: 'Mayıs' },
  SAHOL: { yieldPct: 2.5, payMonths: [5], notes: 'Mayıs' },
  DOHOL: { yieldPct: 2.0, payMonths: [5], notes: 'Mayıs' },
  BIMAS: { yieldPct: 2.5, payMonths: [5], notes: 'Mayıs' },
  MGROS: { yieldPct: 2.0, payMonths: [5], notes: 'Mayıs' },
  TUPRS: { yieldPct: 6.5, payMonths: [5, 11], notes: 'Mayıs + Kasım' },
  PETKM: { yieldPct: 4.0, payMonths: [5], notes: 'Mayıs' },
  ASELS: { yieldPct: 1.5, payMonths: [5], notes: 'Mayıs' },
  THYAO: { yieldPct: 0.5, payMonths: [5], notes: 'Düşük temettü' },
  PGSUS: { yieldPct: 0, payMonths: [], notes: 'Temettü dağıtmıyor' },
  ENKAI: { yieldPct: 2.5, payMonths: [4], notes: 'Nisan' },
  TCELL: { yieldPct: 6.0, payMonths: [5, 9], notes: 'Mayıs + Eylül' },
  TTKOM: { yieldPct: 5.5, payMonths: [5], notes: 'Mayıs' },
  EREGL: { yieldPct: 4.0, payMonths: [4], notes: 'Nisan' },
  KRDMD: { yieldPct: 3.0, payMonths: [5], notes: 'Mayıs' },
  SISE: { yieldPct: 3.0, payMonths: [5], notes: 'Mayıs' },
  CCOLA: { yieldPct: 1.5, payMonths: [4], notes: 'Nisan' },
  TOASO: { yieldPct: 4.0, payMonths: [4], notes: 'Nisan' },
  FROTO: { yieldPct: 3.5, payMonths: [4], notes: 'Nisan' },
  AKSEN: { yieldPct: 1.5, payMonths: [5], notes: 'Mayıs' },
  EKGYO: { yieldPct: 5.0, payMonths: [5], notes: 'Mayıs' },
  ARCLK: { yieldPct: 2.5, payMonths: [4], notes: 'Nisan' },
  TAVHL: { yieldPct: 3.0, payMonths: [5], notes: 'Mayıs' },
  KOZAL: { yieldPct: 3.0, payMonths: [5], notes: 'Mayıs' },
  HEKTS: { yieldPct: 2.0, payMonths: [5], notes: 'Mayıs' },
  GUBRF: { yieldPct: 3.0, payMonths: [4], notes: 'Nisan' },
  SASA: { yieldPct: 0, payMonths: [], notes: 'Temettü dağıtmıyor' },
  VESTL: { yieldPct: 1.0, payMonths: [5], notes: 'Mayıs' },
  KOZAA: { yieldPct: 2.0, payMonths: [5], notes: 'Mayıs' },
};

const CRYPTO_STAKING_PROFILES: Record<string, DividendProfile> = {
  ETH: { yieldPct: 3.5, payMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], notes: 'Sürekli staking' },
  SOL: { yieldPct: 6.5, payMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], notes: 'Sürekli staking' },
  BNB: { yieldPct: 2.0, payMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], notes: 'Sürekli staking' },
  ADA: { yieldPct: 3.5, payMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], notes: 'Sürekli staking' },
  DOT: { yieldPct: 10.0, payMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], notes: 'Sürekli staking' },
  AVAX: { yieldPct: 8.0, payMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], notes: 'Sürekli staking' },
  ATOM: { yieldPct: 15.0, payMonths: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], notes: 'Sürekli staking' },
};

function cashToTRY(amount: number, currency: string, fx: { usd: number; eur: number }): number {
  if (currency === 'USD') return amount * fx.usd;
  if (currency === 'EUR') return amount * fx.eur;
  return amount;
}

export function forecastDividends(holdings: Holding[], now: Date = new Date()): DividendForecast {
  const monthsArr: MonthlyDividend[] = [];
  const fxRates = getFxRatesFromHoldings(holdings);

  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() + i, 1);
    monthsArr.push({
      month: d.getMonth() + 1,
      monthLabel: `${MONTH_LABELS[d.getMonth()]} ${d.getFullYear().toString().slice(2)}`,
      total: 0,
      payments: [],
    });
  }

  let coverageCount = 0;
  let uncoveredCount = 0;
  let totalAnnualValue = 0;

  const addPayment = (monthIndex: number, payment: DividendPayment) => {
    monthsArr[monthIndex].payments.push(payment);
    monthsArr[monthIndex].total += payment.amount;
  };

  for (const h of holdings) {
    const sym = h.symbol.toUpperCase();
    const value = holdingValueTRY(h, fxRates);
    if (value <= 0) continue;
    totalAnnualValue += value;

    const bond = BOND_COUPONS[sym];
    if (bond) {
      coverageCount++;
      const perNative = bondCouponCash(bond, Number(h.quantity) || 0);
      const perPayment = cashToTRY(perNative, bond.currency, fxRates);
      const yieldPct = value > 0 ? (perPayment * bond.payMonths.length / value) * 100 : 0;
      for (let i = 0; i < 12; i++) {
        const slot = new Date(now.getFullYear(), now.getMonth() + i, 1);
        if (!couponDueInMonth(bond, slot.getFullYear(), slot.getMonth() + 1)) continue;
        addPayment(i, { symbol: h.symbol, amount: perPayment, yieldPct, type: 'coupon' });
      }
      continue;
    }

    const equity = EQUITY_DIVIDENDS[sym];
    if (equity) {
      coverageCount++;
      const perNative = Math.max(0, Number(h.quantity) || 0) * equity.amountPerShare;
      const perPayment = cashToTRY(perNative, equity.currency, fxRates);
      const yieldPct = value > 0 ? (perPayment * equity.payMonths.length / value) * 100 : 0;
      for (let i = 0; i < 12; i++) {
        if (!equity.payMonths.includes(monthsArr[i].month)) continue;
        addPayment(i, { symbol: h.symbol, amount: perPayment, yieldPct, type: 'dividend' });
      }
      continue;
    }

    let profile: DividendProfile | null = null;
    let type: DividendPayment['type'] = 'dividend';

    if (h.asset_type === 'stock') {
      profile = BIST_DIVIDEND_PROFILES[sym] || null;
    } else if (h.asset_type === 'crypto') {
      profile = CRYPTO_STAKING_PROFILES[sym] || null;
      type = 'staking';
    }

    if (!profile || profile.yieldPct === 0 || profile.payMonths.length === 0) {
      uncoveredCount++;
      continue;
    }
    coverageCount++;

    const annual = value * (profile.yieldPct / 100);
    const perPayment = annual / profile.payMonths.length;

    for (let i = 0; i < 12; i++) {
      if (profile.payMonths.includes(monthsArr[i].month)) {
        addPayment(i, {
          symbol: h.symbol,
          amount: perPayment,
          yieldPct: profile.yieldPct,
          type,
        });
      }
    }
  }

  for (const m of monthsArr) {
    m.payments.sort((a, b) => b.amount - a.amount);
  }

  const annualTotal = monthsArr.reduce((s, m) => s + m.total, 0);
  const averageMonthly = annualTotal / 12;
  const effectiveYieldPct = totalAnnualValue > 0 ? (annualTotal / totalAnnualValue) * 100 : 0;

  return {
    months: monthsArr,
    annualTotal,
    averageMonthly,
    effectiveYieldPct,
    coverageCount,
    uncoveredCount,
  };
}

/** Kahraman Pasif Gelir ile takvim aynı yıllık toplamı kullanır (USD). */
export function forecastPassiveYearlyUSD(holdings: Holding[], now: Date = new Date()): number {
  const fx = getFxRatesFromHoldings(holdings);
  const yearlyTRY = forecastDividends(holdings, now).annualTotal;
  return fx.usd > 0 ? yearlyTRY / fx.usd : 0;
}
