import { describe, it, expect } from 'vitest';
import { dailyBreakdown, breakdownFlowEUR, topWithOthers, closePricesAt } from './dailyBreakdown';
import { buildEurModel, liveEurGain } from './eurPnl';
import type { Holding } from './supabase';
const H = (id: string, symbol: string, currency: string, asset_type: string, quantity: number, current_price: number) =>
  ({ id, symbol, currency, asset_type, quantity, current_price, purchase_price: 1 } as unknown as Holding);
const hs = [
  H('e', 'EURO', 'TRY', 'currency', 1000, 56.4), H('u', 'USD', 'TRY', 'currency', 100, 50.1),
  H('a', 'ALTIN', 'TRY', 'commodity', 10, 6600), H('v', 'VWCE', 'EUR', 'stock', 10, 170), H('j', 'JNJ', 'USD', 'stock', 2, 275),
  H('x', 'XEON', 'EUR', 'stock', 1, 150),
];
const prev = { e: 56.2, u: 50, a: 6540, v: 169, j: 274 }; // XEON kapanışı yok
const prevTRY = 1000 * 56.2 + 100 * 50 + 10 * 6540 + 10 * 169 * 56.2 + 2 * 274 * 50 + 150 * 56.2;
describe('dailyBreakdown', () => {
  it('satırlar + kur + fark = toplam; kayıt birebir ise fark 0', () => {
    const b = dailyBreakdown(hs, prev, prevTRY)!;
    const sum = b.rows.reduce((s, r) => s + r.eur, 0) + b.fxEUR + b.gapEUR + b.correctionEUR;
    expect(sum).toBeCloseTo(b.totalEUR, 8);
    expect(b.gapEUR).toBeCloseTo(0, 8);
    expect(b.correctionEUR).toBeCloseTo(0, 8);
    const gold = b.rows.find(r => r.symbol === 'ALTIN')!;
    // Gram altın tek net euro. TL fiyat payı (600/56.4) ve EUR/TRY kuru ayrı satırda değil.
    expect(gold.net).toBe(true);
    expect(gold.eur).toBeCloseTo(10 * (6600 / 56.4 - 6540 / 56.2), 6);
    expect(gold.fxPartEUR).toBeCloseTo(10 * (6540 / 50) * (50.1 / 56.4 - 50 / 56.2), 6);
    expect(gold.priceEUR! + gold.fxPartEUR!).toBeCloseTo(gold.eur, 8);
    expect(b.rows.find(r => r.symbol === 'VWCE')!.eur).toBeCloseTo(10, 6); // 10×1 €
    expect(b.rows.find(r => r.symbol === 'JNJ')!.eur).toBeCloseTo(2 * (275 - 274) * 50.1 / 56.4, 6);
    expect(b.rows.find(r => r.symbol === 'XEON')).toMatchObject({ eur: 0, noPrev: true });
    const tryFxAll = (prevTRY + 10 * 169 * 0.2 + 150 * 0.2 + 2 * 274 * 0.1) / 56.4 - prevTRY / 56.2;
    const goldTryFx = 10 * 6540 * (1 / 56.4 - 1 / 56.2);
    expect(b.fxEUR).toBeCloseTo(tryFxAll - goldTryFx, 6); // altının kuru satırın içinde, kur satırında değil
  });
  it('snapshot farklıysa fark satırı görünür', () => {
    const b = dailyBreakdown(hs, prev, prevTRY - 564)!;
    expect(b.gapEUR).toBeCloseTo(564 / 56.2, 6);
    expect(b.rows.reduce((s, r) => s + r.eur, 0) + b.fxEUR + b.gapEUR + b.correctionEUR).toBeCloseTo(b.totalEUR, 8);
  });
  it.each([50, 55])('sabit fiyatlı VWCE +€1.000 alımı kâr veya fark değildir (EUR/TRY %s)', eurNow => {
    const holdings = [H('e', 'EURO', 'TRY', 'currency', 0, eurNow),
      { ...H('v', 'VWCE', 'EUR', 'stock', 20, 100), purchase_price: 100 }];
    const model = buildEurModel({
      snapshots: [{ snapshot_date: '2026-11-17', total_value: 50000, total_investment: 50000, created_at: '2026-11-17T18:00:00Z' }],
      eurRates: [{ recorded_at: '2026-11-17', rate: 50 }],
      usdRates: [{ recorded_at: '2026-11-17', rate: 45 }],
      transactions: [{ transaction_date: '2026-11-17', transaction_type: 'buy', holding_id: 'v', quantity: 10, total_amount: 1000, currency: 'EUR' }],
      holdings: [{ id: 'v', currency: 'EUR', quantity: 10, purchase_price: 100, created_at: '2026-11-17' }],
      usdNow: 45, cashSells: [], reliableFrom: '2026-04-06', annualInflation: 0.03,
    });
    const inp = { holdings, eurNow, usdNow: 45 };
    const flowEUR = breakdownFlowEUR(model, inp)!;
    expect(flowEUR).toBeCloseTo(1000, 8);
    const b = dailyBreakdown(holdings, { e: 50, v: 100 }, 50000, 50, flowEUR)!;
    expect(b.gapEUR).toBeCloseTo(0, 8);
    expect(b.rows.reduce((s, r) => s + r.eur, 0) + b.fxEUR + b.flowEUR + b.gapEUR + b.correctionEUR).toBeCloseTo(b.totalEUR, 8);
    expect(b.totalEUR).toBeCloseTo(1000, 8);
    expect(liveEurGain(model, inp)?.gainEUR).toBeCloseTo(0, 8);
    // Satış realize'ı ve kasaya ödenen kupon da liveEurGain ile aynı işaretle düşülür.
    const adjusted = { ...inp, realizedTodayTRY: 100, payoutTodayTRY: 50 };
    expect(breakdownFlowEUR(model, adjusted)).toBeCloseTo(1000 - 150 / eurNow, 8);
  });
  it('8 Aralık 2026 kapanışları: altın tek net euro, kur payı yalnız EUR/USD, toplam eski değerlemeyle aynı', () => {
    const q = 150;
    const e0 = 55.173694, e1 = 55.5068, u0 = 51.0047, u1 = 51.0411, p0 = 6152.1, p1 = 6185.62;
    const holdings = [
      H('e', 'EURO', 'TRY', 'currency', 1, e1),
      H('u', 'USD', 'TRY', 'currency', 1, u1),
      H('a', 'ALTIN', 'TRY', 'commodity', q, p1),
      H('t', 'TUPRS', 'TRY', 'stock', 10, 200),
    ];
    const prevPrices = { e: e0, u: u0, a: p0, t: 200 };
    const prevTRY = e0 + u0 + q * p0 + 10 * 200;
    const b = dailyBreakdown(holdings, prevPrices, prevTRY, e0)!;
    const nowTRY = e1 + u1 + q * p1 + 10 * 200;
    expect(b.totalEUR).toBeCloseTo(nowTRY / e1 - prevTRY / e0, 6);
    const gold = b.rows.find(r => r.symbol === 'ALTIN')!;
    const net = q * (p1 / e1 - p0 / e0);
    const fxUsd = q * (p0 / u0) * (u1 / e1 - u0 / e0);
    const fxTry = q * p0 * (1 / e1 - 1 / e0);
    expect(gold.net).toBe(true);
    expect(gold.eur).toBeCloseTo(net, 4);
    expect(gold.fxPartEUR).toBeCloseTo(fxUsd, 4);
    expect(gold.priceEUR).toBeCloseTo(net - fxUsd, 4);
    expect(Math.abs(fxUsd - fxTry)).toBeGreaterThan(10); // TL bazıyla şişen kur payı değil
    const tuprs = b.rows.find(r => r.symbol === 'TUPRS')!;
    expect(tuprs.net).toBeUndefined();
    expect(tuprs.eur).toBeCloseTo(0, 6); // fiyat sabit; kur payı kur satırında
    expect(tuprs.fxPartEUR).toBeCloseTo(10 * 200 * (1 / e1 - 1 / e0), 6);
    // Kur satırı: EURO nakitinin kur payı + USD nakdin EUR/TRY payı + TL hissenin EUR/TRY payı. Altın yok.
    const fxWithoutGold = (e0 / e1 - 1) + u0 * (1 / e1 - 1 / e0) + tuprs.fxPartEUR!;
    expect(b.fxEUR).toBeCloseTo(fxWithoutGold, 4);
    expect(Math.abs((fxWithoutGold + fxTry) - b.fxEUR)).toBeGreaterThan(10);
    const sum = b.rows.reduce((s, r) => s + r.eur, 0) + b.fxEUR + b.gapEUR + b.correctionEUR;
    expect(sum).toBeCloseTo(b.totalEUR, 6);
    expect(b.gapEUR).toBeCloseTo(0, 6);
  });
  it('kur/snapshot yoksa null', () => { expect(dailyBreakdown(hs, prev, 0)).toBeNull(); });
  it('ilk 5 + diğerleri', () => {
    const rows = [5, -9, 1, 3, -2, 7, 0.5].map((eur, i) => ({ id: String(i), symbol: 'S' + i, eur }));
    const t = topWithOthers(rows, 5);
    expect(t.top).toHaveLength(5); expect(t.othersCount).toBe(2); expect(t.othersEUR).toBeCloseTo(7.5);
  });
  it('snapshot anına en yakın fiyat, 30 dk dışı yok', () => {
    const p = closePricesAt([
      { holding_id: 'a', price: 1, recorded_at: '2026-11-04T17:40:00Z' },
      { holding_id: 'a', price: 2, recorded_at: '2026-11-04T18:00:50Z' },
      { holding_id: 'b', price: 3, recorded_at: '2026-11-04T19:00:00Z' },
    ], '2026-11-04T18:00:57Z');
    expect(p).toEqual({ a: 2 });
  });
});
