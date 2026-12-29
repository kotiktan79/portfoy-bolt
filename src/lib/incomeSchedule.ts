// Kupon ve temettü takvimi — şema değişmez. Oran/tarih sembole göre kodda.
// Kahraman 'Pasif Gelir' ve 12 aylık takvim aynı kaynaktan okur.

export interface BondCouponSpec {
  /** Yıllık kupon oranı, kesir (0,07625 = %7,625). */
  couponRate: number;
  /** Kupon ayları (1–12). */
  payMonths: number[];
  payDays: number[];
  /** 1 adet holding'in nominal karşılığı. */
  nominalPerUnit: number;
  currency: 'USD' | 'EUR' | 'TRY';
  maturity?: string;
}

export interface EquityDividendSpec {
  amountPerShare: number;
  currency: 'USD' | 'EUR' | 'TRY';
  payMonths: number[];
  notes?: string;
}

/** US900123CT57: 7,625% 26 Nis/26 Eki, birim = $1.000 nominal, elde 7 adet = $7.000. */
export const BOND_COUPONS: Record<string, BondCouponSpec> = {
  US900123CT57: {
    couponRate: 0.07625,
    payMonths: [4, 10],
    payDays: [26, 26],
    nominalPerUnit: 1000,
    currency: 'USD',
    maturity: '2029-04-26',
  },
  /** US900123CL22: 6,0% 25 Mar/25 Eyl, birim = $100 nominal, vade 2027-03-25. */
  US900123CL22: {
    couponRate: 0.06,
    payMonths: [3, 9],
    payDays: [25, 25],
    nominalPerUnit: 100,
    currency: 'USD',
    maturity: '2027-03-25',
  },
};

/** income_records'ta JNJ/V3YL yok; bilinen 2026 takvimi. */
export const EQUITY_DIVIDENDS: Record<string, EquityDividendSpec> = {
  JNJ: { amountPerShare: 1.34, currency: 'USD', payMonths: [3, 6, 9, 12], notes: 'Çeyreklik $1,34 (2026)' },
  V3YL: { amountPerShare: 0.015305, currency: 'EUR', payMonths: [3, 6, 9, 12], notes: 'Çeyreklik dağıtım, son 4 ödeme ortalaması' },
};

export function bondCouponCash(spec: BondCouponSpec, quantity: number): number {
  const nominal = Math.max(0, Number(quantity) || 0) * spec.nominalPerUnit;
  return nominal * spec.couponRate / spec.payMonths.length;
}

export function couponDueInMonth(spec: BondCouponSpec, year: number, month: number): boolean {
  if (!spec.payMonths.includes(month)) return false;
  if (!spec.maturity) return true;
  const day = spec.payDays[spec.payMonths.indexOf(month)] || 1;
  const due = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return due <= spec.maturity;
}
