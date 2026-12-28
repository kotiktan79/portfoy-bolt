import { describe, expect, it } from 'vitest';
import { dailyBreakdown, holdingsAtCloseTRY } from './dailyBreakdown';
import { buildKasaDailyWealth, cashAtClose, cashIncludedInSnapshotTRY, externalCashFlowTRY, unsyncedTradeOverlapTRY } from './kasaDailyWealth';
import type { Holding } from './supabase';

const H = (id: string, symbol: string, currency: string, asset_type: string, quantity: number, current_price: number) =>
  ({ id, symbol, currency, asset_type, quantity, current_price, purchase_price: current_price } as unknown as Holding);

const eur0 = 55, eur1 = 55, usd0 = 51, usd1 = 51, rub0 = 0.62, rub1 = 0.62;
const rates = { TRY: 1, EUR: eur1, USD: usd1, RUB: rub1 };
const ratesPrev = { TRY: 1, EUR: eur0, USD: usd0, RUB: rub0 };

describe('kasa günlük servet — iç alım/satım', () => {
  it('TRY hisse kasaya satılınca ve RUB/EUR kasadan ETF alınınca servet sürekli kalır, dış akış ~0, piyasa gerçek fiyat hareketidir', () => {
    // Kapanış: ASELS 322 × 359 + VWCE 10 × 170 € + kasa 262,50 € + 84.445 RUB.
    const aselsClose = 322 * 359;
    const vwceCloseEUR = 10 * 170;
    const snapshotTRY = 1 * eur0 + aselsClose + vwceCloseEUR * eur0 + 10 * 6000;

    // Ertesi gün: 322 ASELS → 115.598 TRY kasa; €600 + €400 VWCE kasadan; altın +%1.
    const spentEUR = 84445 * rub0 / eur0 + 48.63;
    const holdingsNow = [
      H('e', 'EURO', 'TRY', 'currency', 1, eur1),
      H('v', 'VWCE', 'EUR', 'stock', 10 + spentEUR / 170, 170),
      H('g', 'ALTIN', 'TRY', 'commodity', 10, 6060),
    ];
    const cashNow = [{ currency: 'EUR', balance: 213.87 }, { currency: 'RUB', balance: 0 }, { currency: 'TRY', balance: 115598 }];
    const snapAt = '2026-12-23T18:00:00Z';
    const txs = [
      { created_at: '2026-12-23T19:00:00Z', currency: 'TRY', transaction_type: 'sell', amount: 115598, notes: 'ASELS satış' },
      { created_at: '2026-12-23T19:10:00Z', currency: 'RUB', transaction_type: 'transfer', amount: -53239, notes: 'VWCE alımı' },
      { created_at: '2026-12-23T19:20:00Z', currency: 'RUB', transaction_type: 'transfer', amount: -31206, notes: 'VWCE alımı' },
      { created_at: '2026-12-23T19:20:00Z', currency: 'EUR', transaction_type: 'transfer', amount: -48.63, notes: 'VWCE alımı' },
    ];
    // Kapanış kasası defterle uyumlu olsun diye kapanış bakiyesini şimdiki + geri alınan hareket olarak kur.
    const rebuiltClose = cashAtClose(cashNow, txs, snapAt);
    expect(rebuiltClose.find(r => r.currency === 'TRY')?.balance || 0).toBeCloseTo(0, 6);
    expect(rebuiltClose.find(r => r.currency === 'EUR')?.balance || 0).toBeCloseTo(262.5, 6);
    expect(rebuiltClose.find(r => r.currency === 'RUB')?.balance || 0).toBeCloseTo(84445, 6);

    const prevPrices = { e: eur0, a: 359, v: 170, g: 6000 };
    const holdingsCloseTRY = holdingsAtCloseTRY(holdingsNow, prevPrices, eur0)!;
    const kasa = buildKasaDailyWealth({
      current: cashNow, txs, snapshotAt: snapAt, snapshotTRY, holdingsCloseTRY,
      ratesNow: rates, ratesPrev, eurNow: eur1, eurPrev: eur0,
    });
    expect(kasa.flowTRY).toBeCloseTo(0, 6);
    expect(externalCashFlowTRY(txs, snapAt, rates).flowTRY).toBe(0);

    const closeTotalEUR = (snapshotTRY + kasa.prevTRY) / eur0;
    const liveHoldingsTRY = 1 * eur1 + (10 + spentEUR / 170) * 170 * eur1 + 10 * 6060;
    const liveTotalEUR = (liveHoldingsTRY + kasa.nowTRY) / eur1;
    const goldMoveEUR = 10 * (6060 / eur1 - 6000 / eur0);
    expect(liveTotalEUR - closeTotalEUR).toBeCloseTo(goldMoveEUR, 4);

    const b = dailyBreakdown(holdingsNow, prevPrices, snapshotTRY, eur0, kasa.flowTRY / eur1, kasa)!;
    expect(b.flowEUR).toBeCloseTo(0, 6);
    expect(b.totalEUR).toBeCloseTo(goldMoveEUR, 4);
    expect(b.rows.find(r => r.symbol === 'ALTIN')!.eur).toBeCloseTo(goldMoveEUR, 4);
    expect(Math.abs(b.gapEUR)).toBeLessThan(1);
    const market = b.rows.reduce((s, r) => s + r.eur, 0) + b.fxEUR + b.gapEUR;
    expect(market).toBeCloseTo(goldMoveEUR, 4);
  });

  it('snapshot satışı hâlâ taşıyorsa kapanış kasasındaki hasılat çift sayılmaz', () => {
    const holdingsNow = [H('e', 'EURO', 'TRY', 'currency', 1, 55), H('g', 'ALTIN', 'TRY', 'commodity', 1, 1000)];
    const holdingsCloseTRY = holdingsAtCloseTRY(holdingsNow, { e: 55, g: 1000 }, 55)!;
    const snapshotTRY = holdingsCloseTRY + 115598; // ASELS kapanışta hâlâ snapshot'ta
    const kasa = buildKasaDailyWealth({
      current: [{ currency: 'TRY', balance: 115598 }, { currency: 'EUR', balance: 213.87 }],
      txs: [{ created_at: '2026-12-23T11:00:00Z', currency: 'TRY', transaction_type: 'sell', amount: 115598 }],
      snapshotAt: '2026-12-23T18:00:00Z',
      snapshotTRY, holdingsCloseTRY,
      ratesNow: { EUR: 55 }, ratesPrev: { EUR: 55 }, eurNow: 55, eurPrev: 55,
    });
    expect(holdingsCloseTRY).toBeCloseTo(55 + 1000, 6);
    expect(kasa.prevTRY).toBeCloseTo(213.87 * 55, 4);
    expect(kasa.nowTRY).toBeCloseTo(115598 + 213.87 * 55, 4);
    const live = holdingsCloseTRY + kasa.nowTRY;
    const prev = snapshotTRY + kasa.prevTRY;
    expect(live - prev).toBeCloseTo(0, 4);
  });

  it('yalnız yatırma/çekme dış akıştır; EURO holding ile EUR kasa ayrı durur', () => {
    const snapAt = '2026-12-23T18:00:00Z';
    const kasa = buildKasaDailyWealth({
      current: [{ currency: 'EUR', balance: 1500 }],
      txs: [{ created_at: '2026-12-24T09:00:00Z', currency: 'EUR', transaction_type: 'deposit', amount: 500 }],
      snapshotAt: snapAt, snapshotTRY: 55000, holdingsCloseTRY: 55000,
      ratesNow: { EUR: 55 }, ratesPrev: { EUR: 55 }, eurNow: 55, eurPrev: 55,
    });
    expect(kasa.prevTRY).toBeCloseTo(1000 * 55, 6);
    expect(kasa.nowTRY).toBeCloseTo(1500 * 55, 6);
    expect(kasa.flowTRY).toBeCloseTo(500 * 55, 6);
    const holdings = [H('e', 'EURO', 'TRY', 'currency', 1000, 55)];
    const b = dailyBreakdown(holdings, { e: 55 }, 55000, 55, kasa.flowTRY / 55, kasa)!;
    expect(b.totalEUR).toBeCloseTo(500, 6);
    expect(b.flowEUR).toBeCloseTo(500, 6);
  });
});

describe('snapshot kasa dahil kapanış', () => {
  const rates = { TRY: 1, EUR: 55, USD: 51, RUB: 0.62 };
  it('TRY, EUR, RUB, USD kasayı o günün kuruyla toplar', () => {
    const r = cashIncludedInSnapshotTRY({
      cash: [
        { currency: 'TRY', balance: 115598 },
        { currency: 'EUR', balance: 213.87 },
        { currency: 'RUB', balance: 1000 },
        { currency: 'USD', balance: 10 },
      ],
      rates, holdings: [], trades: [], cashTxs: [],
    });
    expect(r.missing).toEqual([]);
    expect(r.includedTRY).toBeCloseTo(115598 + 213.87 * 55 + 1000 * 0.62 + 10 * 51, 6);
  });

  it('satış hasılatı kasada ve holding henüz düşmemişse çift sayılmaz', () => {
    const r = cashIncludedInSnapshotTRY({
      cash: [{ currency: 'TRY', balance: 115598 }, { currency: 'EUR', balance: 213.87 }],
      rates,
      holdings: [{ id: 'a', quantity: 322, current_price: 359, currency: 'TRY', updated_at: '2026-12-23T10:00:00Z' }],
      trades: [{ holding_id: 'a', transaction_type: 'sell', quantity: 322, transaction_date: '2026-12-23T11:00:00Z' }],
      cashTxs: [{ created_at: '2026-12-23T11:00:00Z', currency: 'TRY', transaction_type: 'sell', amount: 115598, related_holding_id: 'a' }],
    });
    expect(r.overlapTRY).toBeCloseTo(322 * 359, 4);
    expect(r.includedTRY).toBeCloseTo(213.87 * 55, 4);
    const holdingsTRY = 322 * 359;
    expect(holdingsTRY + r.includedTRY).toBeCloseTo(322 * 359 + 213.87 * 55, 4);
  });

  it('US900123CJ75 kapalı satış transaction_date updated_at’ten 6 saat sonra olsa da örtüşme ve kasa 0 kalır', () => {
    const holdings = [{
      id: 'bond', quantity: 0, current_price: 46940.5, purchase_price: 37500, currency: 'TRY',
      updated_at: '2026-09-27T23:55:10Z',
    }];
    const trades = [{
      holding_id: 'bond', transaction_type: 'sell', quantity: 2, total_amount: 93881,
      transaction_date: '2026-09-28T06:00:00Z', created_at: '2026-09-28T06:05:00Z',
    }];
    const cashTxs = [{
      created_at: '2026-09-28T06:05:00Z', currency: 'TRY', transaction_type: 'sell',
      amount: 93881, related_holding_id: 'bond',
    }];
    const asOf = '2026-12-28T18:00:00Z';
    expect(unsyncedTradeOverlapTRY({ holdings, trades, cashTxs, rates, asOf })).toBe(0);
    const r = cashIncludedInSnapshotTRY({
      cash: [{ currency: 'TRY', balance: 0 }, { currency: 'EUR', balance: 0 }],
      rates, holdings, trades, cashTxs, asOf,
    });
    expect(r.overlapTRY).toBe(0);
    expect(r.includedTRY).toBe(0);
    expect(r.cashTRY).toBe(0);
  });

  it('kasa 0 iken geçmiş satış includedTRY değerini eksiye çekmez', () => {
    const r = cashIncludedInSnapshotTRY({
      cash: [{ currency: 'TRY', balance: 0 }],
      rates,
      holdings: [{
        id: 'bond', quantity: 0, current_price: 46940.5, currency: 'TRY',
        updated_at: '2026-09-27T23:55:10Z',
      }],
      trades: [{
        holding_id: 'bond', transaction_type: 'sell', quantity: 2,
        transaction_date: '2026-09-28T06:00:00Z', created_at: '2026-09-28T06:05:00Z',
      }],
      cashTxs: [{
        created_at: '2026-09-28T06:05:00Z', currency: 'TRY', transaction_type: 'sell',
        amount: 93881, related_holding_id: 'bond',
      }],
      asOf: '2026-12-28T18:00:00Z',
    });
    expect(r.includedTRY).toBeGreaterThanOrEqual(0);
    expect(r.includedTRY).toBe(0);

    const stillOpen = cashIncludedInSnapshotTRY({
      cash: [{ currency: 'TRY', balance: 0 }],
      rates,
      holdings: [{
        id: 'a', quantity: 322, current_price: 359, currency: 'TRY',
        updated_at: '2026-09-27T23:55:10Z',
      }],
      trades: [{
        holding_id: 'a', transaction_type: 'sell', quantity: 322,
        transaction_date: '2026-09-28T06:00:00Z', created_at: '2026-09-28T06:05:00Z',
      }],
      cashTxs: [{
        created_at: '2026-09-28T06:05:00Z', currency: 'TRY', transaction_type: 'sell',
        amount: 115598, related_holding_id: 'a',
      }],
      asOf: '2026-12-28T18:00:00Z',
    });
    expect(stillOpen.overlapTRY).toBe(0);
    expect(stillOpen.includedTRY).toBeGreaterThanOrEqual(0);
    expect(stillOpen.includedTRY).toBe(0);
  });

  it('satış örtüşmesi eldeki adedi aşmaz ve created_at senkron kabul edilir', () => {
    const overlap = unsyncedTradeOverlapTRY({
      holdings: [{ id: 'a', quantity: 100, current_price: 359, currency: 'TRY', updated_at: '2026-12-23T10:00:00Z' }],
      trades: [{
        holding_id: 'a', transaction_type: 'sell', quantity: 322,
        transaction_date: '2026-12-23T12:00:00Z', created_at: '2026-12-23T11:00:00Z',
      }],
      cashTxs: [],
      rates,
      asOf: '2026-12-23T18:00:00Z',
    });
    expect(overlap).toBeCloseTo(100 * 359, 4);

    const syncedByCreatedAt = unsyncedTradeOverlapTRY({
      holdings: [{ id: 'a', quantity: 322, current_price: 359, currency: 'TRY', updated_at: '2026-12-23T11:00:00Z' }],
      trades: [{
        holding_id: 'a', transaction_type: 'sell', quantity: 322,
        transaction_date: '2026-12-23T12:00:00Z', created_at: '2026-12-23T10:30:00Z',
      }],
      cashTxs: [],
      rates,
      asOf: '2026-12-23T18:00:00Z',
    });
    expect(syncedByCreatedAt).toBe(0);
  });

  it('Dec 23 ASELS örtüşmesi açık adet ve kasadaki hasılatla durur', () => {
    const r = cashIncludedInSnapshotTRY({
      cash: [{ currency: 'TRY', balance: 115598 }, { currency: 'EUR', balance: 213.87 }],
      rates,
      holdings: [{ id: 'a', quantity: 322, current_price: 359, currency: 'TRY', updated_at: '2026-12-23T10:00:00Z' }],
      trades: [{ holding_id: 'a', transaction_type: 'sell', quantity: 322, transaction_date: '2026-12-23T11:00:00Z' }],
      cashTxs: [{ created_at: '2026-12-23T11:00:00Z', currency: 'TRY', transaction_type: 'sell', amount: 115598, related_holding_id: 'a' }],
      asOf: '2026-12-23T18:00:00Z',
    });
    expect(r.overlapTRY).toBe(115598);
    expect(r.includedTRY).toBeCloseTo(213.87 * 55, 4);
  });

  it('kasa dahil snapshot ile canlı holdings+kasa, kasayı kasa→VWCE aktarınca sahte sıçrama üretmez', () => {
    const eur = 55;
    const cashCloseTRY = 115598 + 213.87 * eur;
    const holdingsCloseTRY = 10 * 170 * eur;
    const snapshotTRY = holdingsCloseTRY + cashCloseTRY;
    const spentTRY = cashCloseTRY;
    const holdingsNowTRY = 10 * 170 * eur + spentTRY;
    const kasa = buildKasaDailyWealth({
      current: [{ currency: 'TRY', balance: 0 }, { currency: 'EUR', balance: 0 }],
      txs: [
        { created_at: '2026-12-28T10:00:00Z', currency: 'TRY', transaction_type: 'transfer', amount: -115598 },
        { created_at: '2026-12-28T10:05:00Z', currency: 'EUR', transaction_type: 'transfer', amount: -213.87 },
      ],
      snapshotAt: '2026-12-27T18:00:00Z',
      snapshotTRY, holdingsCloseTRY,
      ratesNow: { EUR: eur }, ratesPrev: { EUR: eur }, eurNow: eur, eurPrev: eur,
      snapshotIncludesCash: true,
    });
    expect(kasa.flowTRY).toBe(0);
    const nowTRY = holdingsNowTRY + kasa.nowTRY;
    const prevTRY = snapshotTRY; // kapanış zaten kasa dahil; ikinci kez eklenmez
    expect((nowTRY - prevTRY) / eur).toBeCloseTo(0, 6);
    const doubled = snapshotTRY + kasa.prevTRY;
    expect((nowTRY - doubled) / eur).toBeLessThan(-2000);
  });

  it('kapanış kasası 0 iken geçmiş satış örtüşmesi eksi kasa üretmez', () => {
    const kasa = buildKasaDailyWealth({
      current: [{ currency: 'TRY', balance: 0 }, { currency: 'EUR', balance: 0 }],
      txs: [{ created_at: '2026-09-28T06:05:00Z', currency: 'TRY', transaction_type: 'sell', amount: 93881 }],
      snapshotAt: '2026-12-28T18:00:00Z',
      snapshotTRY: 200000, holdingsCloseTRY: 100000,
      ratesNow: { EUR: 55 }, ratesPrev: { EUR: 55 }, eurNow: 55, eurPrev: 55,
      snapshotIncludesCash: true,
    });
    expect(kasa.prevTRY).toBeGreaterThanOrEqual(0);
    expect(kasa.prevTRY).toBe(0);
    expect(kasa.prev.find(r => r.currency === 'TRY')?.balance || 0).toBeGreaterThanOrEqual(0);
  });
});
