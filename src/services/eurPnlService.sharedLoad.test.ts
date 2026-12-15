import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildEurModel, dayInTZ, INFLATION_EUR, RELIABLE_FROM, withdrawnMap } from '../lib/eurPnl';

const snaps = [
  { snapshot_date: '2026-08-01', total_value: 100_000, total_investment: 80_000, created_at: '2026-08-01T18:00:00Z' },
  { snapshot_date: '2026-08-02', total_value: 100_000, total_investment: 80_000, created_at: '2026-08-02T18:00:00Z' },
];
const eurRows = [{ day: '2026-08-01', rate: 50 }, { day: '2026-08-02', rate: 50 }];
const usdRows = [{ day: '2026-08-01', rate: 40 }, { day: '2026-08-02', rate: 40 }];
const payoutRows = [{ income_date: '2026-08-05', amount: 5_000, amount_try: null, currency: 'TRY' }];

const state = vi.hoisted(() => ({ calls: [] as string[] }));

function rowsFor(table: string): unknown[] {
  if (table === 'portfolio_snapshots') return snaps;
  if (table === 'exchange_rates_daily') return [];
  if (table === 'income_records') return payoutRows;
  return [];
}

vi.mock('../lib/supabase', () => ({
  supabase: {
    from(table: string) {
      state.calls.push(table);
      let pair = '';
      const q: Record<string, unknown> = {};
      const api = {
        select: () => api,
        eq: (col: string, value: string) => { if (col === 'from_currency') pair = value; return api; },
        gte: () => api,
        order: () => api,
        in: () => api,
        maybeSingle: async () => ({ data: null, error: null }),
        range: async (from: number, to: number) => {
          const rows = table === 'exchange_rates_daily'
            ? (pair === 'EUR' ? eurRows : pair === 'USD' ? usdRows : [])
            : rowsFor(table);
          return { data: rows.slice(from, to + 1), error: null };
        },
      };
      return Object.assign(api, q);
    },
  },
}));

vi.mock('./priceService', () => ({ getCachedUSDRate: vi.fn(async () => 40) }));

const dailyRows = (rows: Array<{ day: string; rate: number }>) => rows.map(r => ({ recorded_at: r.day, rate: r.rate }));

function directModel() {
  const eur = dailyRows(eurRows);
  const usd = dailyRows(usdRows);
  return buildEurModel({
    snapshots: snaps,
    eurRates: eur,
    usdRates: usd,
    fxCloses: [],
    holdingPrices: [],
    otherRates: { RUB: [], RON: [], GBP: [], CHF: [] },
    transactions: [],
    cashSells: [],
    holdings: [],
    usdNow: 40,
    reliableFrom: RELIABLE_FROM,
    annualInflation: INFLATION_EUR,
    asOf: dayInTZ(new Date('2026-12-14T12:00:00Z')),
    inflationDecisions: {},
    withdrawnByMonth: withdrawnMap([], eur, usd),
    payouts: [{ date: '2026-08-05', amount: 5_000, currency: 'TRY', amountTRY: null }],
  });
}

function series(daily: Array<{ date: string; gainEUR: number; wealthEUR: number; totalValueTRY: number; eurRate: number; usdRate: number }>) {
  return daily.map(d => ({
    date: d.date,
    gainEUR: d.gainEUR,
    wealthEUR: d.wealthEUR,
    totalValueTRY: d.totalValueTRY,
    eurRate: d.eurRate,
    usdRate: d.usdRate,
  }));
}

describe('euro motoru paylaşılan yükleme', () => {
  beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-14T12:00:00Z'));
    state.calls = [];
    const { invalidateEurPnlCache } = await import('./eurPnlService');
    invalidateEurPnlCache();
  });

  it('aynı veride servis çıktısı formülle birebir', async () => {
    const { getEurDaily } = await import('./eurPnlService');
    const daily = await getEurDaily();
    const direct = directModel();
    expect(series(daily)).toEqual(series(direct.daily));
    expect(daily.map(d => d.wealthEUR)).toEqual([2000, 2000]);
    expect(daily.map(d => d.gainEUR)).toEqual([0, 0]);
    expect(direct.health.pendingAdjustments).toBe(1);
  });

  it('iki çağıran tek yüklemeyi paylaşır', async () => {
    const { getEurDaily, getEurMonths, invalidateEurPnlCache } = await import('./eurPnlService');
    await getEurDaily();
    const oneLoad = state.calls.length;
    invalidateEurPnlCache();
    state.calls = [];
    const [daily, months] = await Promise.all([getEurDaily(), getEurMonths()]);
    expect(state.calls.length).toBe(oneLoad);
    expect(daily.map(d => [d.date, d.gainEUR, d.wealthEUR])).toEqual([
      ['2026-08-01', 0, 2000],
      ['2026-08-02', 0, 2000],
    ]);
    expect(months.reduce((sum, m) => sum + m.gainEUR, 0)).toBe(0);
  });
});
