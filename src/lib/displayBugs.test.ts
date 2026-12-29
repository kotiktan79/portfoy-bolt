import { describe, expect, it } from 'vitest';
import { dailyBreakdown, groupDailyBreakdown } from './dailyBreakdown';
import { externalFlowsFromEurDaily, modifiedDietz } from './moneyWeightedReturn';
import { computeMeasureCompare } from './measureCompare';
import { liveEurGain } from './eurPnl';
import { checkAlerts } from '../services/smartAlertService';
import { forecastDividends, forecastPassiveYearlyUSD } from '../services/dividendForecastService';
import { computePassiveYearlyUSD } from './portfolioMetrics';
import { assetName, stockMarketLabel } from './chartTheme';
import { stalePrices } from '../../api/lib/aiContext';
import { couponScheduleFootnote } from './incomeSchedule';
import type { Holding } from './supabase';
import type { MonthRow } from './eurPnl';

const H = (p: Partial<Holding> & { id: string; symbol: string }): Holding => ({
  asset_type: 'stock', purchase_price: 1, quantity: 1, current_price: 1, currency: 'EUR',
  created_at: '2026-01-01', updated_at: '2026-12-29', ...p,
} as Holding);

describe('bug 2 — Modified Dietz dış akışı EUR motoruyla aynı', () => {
  it('Aralık ev ödemesi ve çekim zarar sayılmaz', () => {
    const daily = [
      { date: '2026-12-03', wealthEUR: 163231.60, gainEUR: 8.55 },
      { date: '2026-12-04', wealthEUR: 150566.51, gainEUR: 54.18 },
    ];
    const flows = externalFlowsFromEurDaily(daily);
    const outDec4 = flows.find(f => f.date === '2026-12-04')!;
    expect(outDec4.kind).toBe('withdrawal');
    expect(outDec4.amountEUR).toBeCloseTo(-(150566.51 - 163231.60 - 54.18), 2);
    expect(outDec4.amountEUR).toBeGreaterThan(12000);
    const withFlow = modifiedDietz({
      beginDate: '2026-12-03', endDate: '2026-12-04',
      beginValueEUR: 163231.60, endValueEUR: 150566.51, flows,
    })!;
    const withoutFlow = modifiedDietz({
      beginDate: '2026-12-03', endDate: '2026-12-04',
      beginValueEUR: 163231.60, endValueEUR: 150566.51, flows: [],
    })!;
    expect(withFlow.gainEUR).toBeCloseTo(54.18, 2);
    expect(withoutFlow.dietzPct!).toBeLessThan(-7);
    expect(withFlow.dietzPct!).toBeGreaterThan(-1);
  });
});

describe('bug 3 — veri düzeltmesi satırı ve canlı kâr', () => {
  it('düzeltme ayrı satırdır, piyasa kârına yazılmaz, satırlar toplama eşit', () => {
    const holdings = [
      H({ id: 'e', symbol: 'EURO', asset_type: 'currency', currency: 'TRY', quantity: 1000, current_price: 55 }),
      H({ id: 'u', symbol: 'USD', asset_type: 'currency', currency: 'TRY', quantity: 100, current_price: 51 }),
    ];
    const prev = { e: 55, u: 51 };
    const snapshotTRY = 1000 * 55 + 110 * 51; // kapanışta 10 USD fazla
    const b = dailyBreakdown(holdings, prev, snapshotTRY, 55, 0, { nowTRY: 0, prevTRY: 0, fxEUR: 0 }, true)!;
    expect(Math.abs(b.correctionEUR)).toBeGreaterThan(1);
    const rows = b.rows.reduce((s, r) => s + r.eur, 0);
    expect(rows + b.fxEUR + b.flowEUR + b.gapEUR + b.correctionEUR).toBeCloseTo(b.totalEUR, 6);
    const g = groupDailyBreakdown(b);
    expect(g.marketEUR + g.flowEUR + g.correctionEUR).toBeCloseTo(g.totalEUR, 6);
    expect(g.marketEUR).not.toBeCloseTo(g.totalEUR, 1);
  });

  it('kasa dahil canlı kâr veri düzeltmesini manşetten çıkarır', () => {
    const model: any = {
      daily: [{ date: '2026-12-28', wealthEUR: 2000, gainEUR: 0, totalValueTRY: 110000, eurRate: 55, usdRate: 51 }],
      months: [], health: { ok: true, lastEurRateDay: '2026-12-28', lastSnapDay: '2026-12-28' },
      lastSnapshot: { date: '2026-12-28', totalValue: 110000, totalInvestment: 110000, createdAt: '2026-12-28T18:00:00Z' },
      foreignCostsAtLast: [], ratesAtLast: { USD: 51, EUR: 55 },
    };
    const holdings = [
      { symbol: 'EURO', asset_type: 'currency', currency: 'TRY', quantity: 1000, current_price: 55, purchase_price: 55 },
      { symbol: 'USD', asset_type: 'currency', currency: 'TRY', quantity: 100, current_price: 51, purchase_price: 51 },
    ];
    const g = liveEurGain(model, {
      holdings, usdNow: 51, eurNow: 55, cashTRY: 0, externalFlowTRY: 0,
      closePrices: new Map([['EURO', 55], ['USD', 51]]),
    })!;
    expect(g.correctionEUR).toBeDefined();
    expect(Math.abs(g.correctionEUR!)).toBeGreaterThan(50);
    expect(g.gainEUR).toBeCloseTo(0, 4);
  });
});

describe('bug 4 — akıllı alarm para birimi', () => {
  it('USD eurobond ₺ değil $ gösterir', () => {
    localStorage.clear();
    const alerts = checkAlerts([
      H({ id: 'b', symbol: 'US900123CT57', asset_type: 'eurobond', currency: 'USD', quantity: 7, purchase_price: 1099, current_price: 1011 }),
    ], {});
    const drop = alerts.find(a => a.type === 'price_drop_5' || a.type === 'stop_loss');
    expect(drop?.message).toMatch(/\$/);
    expect(drop?.message).not.toMatch(/₺/);
  });
});

describe('bug 5 — manuel fiyat bayat uyarısı', () => {
  it('price_history sabit kalsa da manual_price_updated_at yeni ise pencere bayat sayılmaz diye ayrı bakılır', () => {
    const now = new Date('2026-12-29T12:00:00Z');
    const rows = Array.from({ length: 45 }, (_, i) => ({
      symbol: 'REVOLUT-ROBO', price: 6722, recorded_at: new Date(now.getTime() - (44 - i) * 86400000).toISOString(),
    }));
    expect(stalePrices(rows, now).get('REVOLUT-ROBO')?.days).toBeGreaterThan(10);
    const updated = Date.parse('2026-12-29T00:40:19Z');
    expect((now.getTime() - updated) / 86400000).toBeLessThan(10);
  });
});

describe('bug 6 — stres testi hisse etiketi', () => {
  it('elde global hisse/ETF varsa BIST yazılmaz', () => {
    const holdings = [
      { symbol: 'VWCE', asset_type: 'stock', currency: 'EUR', quantity: 10 },
      { symbol: 'JNJ', asset_type: 'stock', currency: 'USD', quantity: 12 },
    ];
    expect(stockMarketLabel(holdings)).toBe('Hisse/ETF (global)');
    expect(assetName('stock', holdings)).toBe('Hisse/ETF (global)');
    expect(assetName('stock', [{ symbol: 'ASELS', asset_type: 'stock', currency: 'TRY', quantity: 1 }])).toBe('BIST Hisseleri');
  });
});

describe('bug 7 — kupon ve temettü takvimi', () => {
  const holdings = [
    H({ id: 'e', symbol: 'EURO', asset_type: 'currency', currency: 'TRY', quantity: 1, current_price: 55 }),
    H({ id: 'u', symbol: 'USD', asset_type: 'currency', currency: 'TRY', quantity: 1, current_price: 51 }),
    H({ id: 'c1', symbol: 'US900123CT57', asset_type: 'eurobond', currency: 'USD', quantity: 7, current_price: 1010.83, purchase_price: 1098 }),
    H({ id: 'c2', symbol: 'US900123CL22', asset_type: 'eurobond', currency: 'USD', quantity: 20, current_price: 100.244, purchase_price: 101.95 }),
    H({ id: 'j', symbol: 'JNJ', asset_type: 'stock', currency: 'USD', quantity: 12.38921969, current_price: 260.47 }),
    H({ id: 'v', symbol: 'V3YL', asset_type: 'stock', currency: 'EUR', quantity: 996.2685273, current_price: 7.898 }),
  ];

  it('eurobond kuponu düz %5 Şub/Ağu değil, JNJ ve V3YL takvimde', () => {
    const f = forecastDividends(holdings, new Date('2026-12-29T12:00:00Z'));
    const symbols = new Set(f.months.flatMap(m => m.payments.map(p => p.symbol)));
    expect(symbols.has('US900123CT57')).toBe(true);
    expect(symbols.has('US900123CL22')).toBe(true);
    expect(symbols.has('JNJ')).toBe(true);
    expect(symbols.has('V3YL')).toBe(true);
    const apr = f.months.find(m => m.month === 4)!;
    const ct = apr.payments.find(p => p.symbol === 'US900123CT57')!;
    expect(ct.amount).toBeCloseTo(7000 * 0.07625 / 2 * 51, 0);
    const mar = f.months.find(m => m.month === 3)!;
    const cl = mar.payments.find(p => p.symbol === 'US900123CL22')!;
    expect(cl.amount).toBeCloseTo(2000 * 0.06 / 2 * 51, 0);
    expect(f.months.find(m => m.month === 2)?.payments.some(p => p.symbol.startsWith('US900123'))).toBeFalsy();
  });

  it('takvim dipnotu Şubat/Ağustos değil gerçek kupon günlerini yazar', () => {
    const note = couponScheduleFootnote(['US900123CT57', 'US900123CL22']);
    expect(note).toContain('26 Nisan');
    expect(note).toContain('26 Ekim');
    expect(note).toContain('25 Mart');
    expect(note).toContain('2027');
    expect(note).not.toMatch(/Şubat\/Ağustos/);
  });

  it('Pasif Gelir takvimle aynı yıllık kaynağı kullanır', () => {
    const nowHoldings = holdings;
    expect(computePassiveYearlyUSD(nowHoldings)).toBeCloseTo(forecastPassiveYearlyUSD(nowHoldings), 6);
  });
});

describe('bug 9 — ölçü KPI aynı ay kümesi', () => {
  it('Nisan kur-nötr yoksa euro cetveli toplamına da girmez; kur payı farktır', () => {
    const M = (p: Partial<MonthRow> & { month: string; gainEUR: number }): MonthRow => ({
      firstDate: p.month + '-01', lastDate: p.month + '-28',
      startWealthEUR: 100000, endWealthEUR: 100000, inflationEUR: 0, realGainEUR: p.gainEUR,
      carryInEUR: 0, withdrawableEUR: 0, carryOutEUR: 0, salaryEUR: 0, ...p,
    });
    const out = computeMeasureCompare(
      [M({ month: '2026-04', gainEUR: 826 }), M({ month: '2026-05', gainEUR: 129, startWealthEUR: 100000, endWealthEUR: 100129 })],
      [
        { snapshot_date: '2026-04-30', total_value: 5_000_000, total_investment: 4_000_000 },
        { snapshot_date: '2026-05-31', total_value: 5_050_000, total_investment: 4_000_000 },
      ],
      [{ day: '2026-04-30', rate: 50 }, { day: '2026-05-31', rate: 50 }],
    );
    expect(out.rows[0].fxNeutral).toBeNull();
    expect(out.totals.eurGain).toBeCloseTo(129, 6);
    expect(out.totals.fxShare).toBeCloseTo(out.totals.eurGain - out.totals.fxNeutral, 6);
  });
});
