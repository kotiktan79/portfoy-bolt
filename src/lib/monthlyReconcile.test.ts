import { describe, expect, it } from 'vitest';
import {
  buildPositionLines,
  parseQuantityCorrections,
  sumPositionCorrections,
  sumPositionGains,
  type BreakdownHolding,
  type FxBook,
} from './monthlyPositionBreakdown';
import { monthlyKasaFxEUR, reconcileMonthTotal } from './monthlyReconcile';
import type { CashBal, CashTx } from './kasaDailyWealth';

const USD_NOTES =
  'Kayıt düzeltmesi 2026-12-29: Eksik $192,53 USD pozisyonundan düşüldü. Kâr/zarar değil, çekim değil. | Veri düzeltmesi: kupon dolara eklendi (kâr değil). +$266,88; 2027-01-01; Tan onayı 2027-01-01.';

function fxBook(): FxBook {
  return {
    eur: [
      { day: '2026-11-30', rate: 50 },
      { day: '2026-12-15', rate: 50 },
      { day: '2026-12-31', rate: 50 },
    ],
    usd: [
      { day: '2026-11-30', rate: 40 },
      { day: '2026-12-29', rate: 40 },
      { day: '2026-12-31', rate: 45 },
    ],
    rub: [
      { day: '2026-11-30', rate: 0.5 },
      { day: '2026-12-31', rate: 0.55 },
    ],
    ron: [],
  };
}

describe('adet düzeltmesi notu', () => {
  it('USD notundaki Aralık ve Ocak düzeltmelerini işaretli okur', () => {
    expect(parseQuantityCorrections(USD_NOTES)).toEqual([
      { day: '2026-12-29', delta: -192.53 },
      { day: '2027-01-01', delta: 266.88 },
    ]);
  });

  it('düzeltme demeyen notu yok sayar', () => {
    expect(parseQuantityCorrections('Revolut alış')).toEqual([]);
  });
});

describe('aylık liste resmi ay kârına bağlanır', () => {
  it('Aralık düzeltmesi kâra yazılmaz, sonraki kupon Aralık adedine girmez', () => {
    const holding: BreakdownHolding = {
      id: 'usd',
      symbol: 'USD',
      asset_type: 'currency',
      currency: 'TRY',
      quantity: 1000 - 192.53 + 266.88,
      current_price: 45,
      price_notes: USD_NOTES,
    };
    const lines = buildPositionLines({
      holdings: [holding],
      prices: [
        { holding_id: 'usd', symbol: 'USD', price: 40, recorded_at: '2026-11-30T18:00:00.000Z' },
        { holding_id: 'usd', symbol: 'USD', price: 40, recorded_at: '2026-12-29T18:00:00.000Z' },
        { holding_id: 'usd', symbol: 'USD', price: 45, recorded_at: '2026-12-31T18:00:00.000Z' },
      ],
      transactions: [],
      startDay: '2026-11-30',
      startAt: '2026-11-30T18:00:00.000Z',
      endDay: '2026-12-31',
      endAt: '2026-12-31T18:00:00.000Z',
      endMode: 'close',
      snapshotAtByDay: {
        '2026-11-30': '2026-11-30T18:00:00.000Z',
        '2026-12-29': '2026-12-29T18:00:00.000Z',
        '2026-12-31': '2026-12-31T18:00:00.000Z',
      },
      fx: fxBook(),
    });
    expect(lines).toHaveLength(1);
    expect(lines[0].qtyStart).toBeCloseTo(1000, 6);
    expect(lines[0].qtyEnd).toBeCloseTo(1000 - 192.53, 6);
    // 29 Ara düzeltmesinden sonra elde 807,47 kalır. Kur 40→45, euro 50.
    // Düzeltme gününe kadar fiyat sabit: kâr yalnız kalan adedin kur etkisidir.
    const fxOnly = (1000 - 192.53) * (45 / 50 - 40 / 50);
    expect(lines[0].gainEUR).toBeCloseTo(fxOnly, 4);
    expect(lines[0].correctionEUR).toBeCloseTo(-192.53 * 40 / 50, 4);
    expect(sumPositionCorrections(lines)).toBeCloseTo(-154.024, 3);
    // Düzeltme kâra sızsaydı bitiş adedi düşünce zarar yazılırdı.
    expect(lines[0].gainEUR).toBeGreaterThan(0);
  });

  it('kasa kur etkisi ayrı satırdır ve liste toplamı resmi ay kârına 1 euro içinde oturur', () => {
    const lines = buildPositionLines({
      holdings: [{
        id: 'a', symbol: 'AKSEN', asset_type: 'stock', currency: 'EUR', quantity: 10, current_price: 110,
      }],
      prices: [
        { holding_id: 'a', price: 100, recorded_at: '2026-11-30T18:00:00.000Z' },
        { holding_id: 'a', price: 110, recorded_at: '2026-12-31T18:00:00.000Z' },
      ],
      transactions: [],
      startDay: '2026-11-30',
      startAt: '2026-11-30T18:00:00.000Z',
      endDay: '2026-12-31',
      endAt: '2026-12-31T18:00:00.000Z',
      endMode: 'close',
      fx: { eur: [], usd: [], rub: [], ron: [] },
    });
    const positionEUR = sumPositionGains(lines);
    expect(positionEUR).toBeCloseTo(100, 6);

    const current: CashBal[] = [{ currency: 'RUB', balance: 0 }];
    const txs: CashTx[] = [
      { created_at: '2026-12-20T10:00:00.000Z', currency: 'RUB', transaction_type: 'transfer', amount: -10000 },
    ];
    const kasa = monthlyKasaFxEUR({
      current,
      txs,
      startDay: '2026-11-30',
      endDay: '2026-12-31',
      startAt: '2026-11-30T18:00:00.000Z',
      endAt: '2026-12-31T18:00:00.000Z',
      snapAt: {
        '2026-11-30': '2026-11-30T18:00:00.000Z',
        '2026-12-31': '2026-12-31T18:00:00.000Z',
      },
      fx: fxBook(),
      closeDays: ['2026-11-30', '2026-12-31'],
    });
    // 10.000 RUB × (0,55/50 − 0,50/50) = +10 €
    expect(kasa).toBeCloseTo(10, 6);

    const official = 110.4;
    const reconciled = reconcileMonthTotal({ positionEUR, kasaFxEUR: kasa, officialEUR: official });
    expect(reconciled.otherEUR).toBeCloseTo(0.4, 6);
    expect(Math.abs(reconciled.otherEUR)).toBeLessThanOrEqual(1);
    expect(reconciled.totalEUR).toBe(official);
  });

  it('Aralık 2026 fikstürü: stopaj resmi kârda yok, yuvarlama 1 euronun altında', () => {
    // Gerçek döküm: pozisyon 2.397,78 + kasa 24,89 + stopaj 158,28 = 2.580,96; resmi 2.580,46.
    const reconciled = reconcileMonthTotal({
      positionEUR: 2397.7819,
      kasaFxEUR: 24.8931,
      withheldFeeEUR: 158.2844,
      officialEUR: 2580.46,
    });
    expect(reconciled.feeEUR).toBeCloseTo(158.2844, 3);
    expect(Math.abs(reconciled.otherEUR)).toBeLessThanOrEqual(1);
    expect(reconciled.totalEUR).toBe(2580.46);
    expect(reconciled.positionEUR + reconciled.kasaFxEUR + reconciled.feeEUR + reconciled.otherEUR).toBeCloseTo(2580.46, 6);
  });

  it('resmi kâr stopajı zaten düştüyse kesinti geri eklenmez', () => {
    const reconciled = reconcileMonthTotal({
      positionEUR: 100,
      kasaFxEUR: 0,
      withheldFeeEUR: 20,
      officialEUR: 100.2,
    });
    expect(reconciled.feeEUR).toBe(0);
    expect(reconciled.otherEUR).toBeCloseTo(0.2, 6);
  });

  it('resmi rakam yokken toplam pozisyon + kasadır, diğer satır uydurulmaz', () => {
    const reconciled = reconcileMonthTotal({ positionEUR: 2401.35, kasaFxEUR: 24.89, officialEUR: null });
    expect(reconciled.otherEUR).toBe(0);
    expect(reconciled.totalEUR).toBeCloseTo(2426.24, 6);
  });
});
