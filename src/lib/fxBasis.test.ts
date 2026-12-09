import { describe, expect, it } from 'vitest';
import { fxBasisCurrency, splitPriceAndFx } from './fxBasis';

const dec8 = {
  q: 150,
  e0: 55.173694, e1: 55.5068,
  u0: 51.0047, u1: 51.0411,
  p0: 6152.1, p1: 6185.62,
};

describe('fxBasis — emtia dolar bazı, değerleme aynı', () => {
  it('emtia USD, hisse kotasyonu, nakit kendi birimi', () => {
    expect(fxBasisCurrency({ asset_type: 'commodity', currency: 'TRY' })).toBe('USD');
    expect(fxBasisCurrency({ asset_type: 'stock', currency: 'TRY' })).toBe('TRY');
    expect(fxBasisCurrency({ asset_type: 'fund', currency: 'TRY' })).toBe('TRY');
    expect(fxBasisCurrency({ asset_type: 'stock', currency: 'USD' })).toBe('USD');
    expect(fxBasisCurrency({ asset_type: 'currency', currency: 'TRY' })).toBe('TRY');
    expect(fxBasisCurrency({ asset_type: 'commodity', currency: 'USD' })).toBe('USD');
  });

  it('8 Aralık 2026 kapanış: kur payı EUR/USD, kalan fiyat, toplam euro değişimi', () => {
    const { q, e0, e1, u0, u1, p0, p1 } = dec8;
    const split = splitPriceAndFx({
      quantity: q, priceNow: p1, pricePrev: p0, quote: 'TRY', basis: 'USD',
      now: { usd: u1, eur: e1 }, prev: { usd: u0, eur: e0 },
    });
    const net = q * (p1 / e1 - p0 / e0);
    const fxTry = q * p0 * (1 / e1 - 1 / e0);
    expect(split.combined).toBe(true);
    expect(split.netEUR).toBeCloseTo(net, 6);
    expect(split.fxEUR).toBeCloseTo(q * (p0 / u0) * (u1 / e1 - u0 / e0), 6);
    expect(split.priceEUR).toBeCloseTo(q * (p1 / u1 - p0 / u0) * (u1 / e1), 6);
    expect(split.priceEUR + split.fxEUR).toBeCloseTo(net, 6);
    expect(Math.abs(split.fxEUR - fxTry)).toBeGreaterThan(10);
    expect(split.netEUR).toBeCloseTo(-9.79, 1);
  });

  it('USD kuru yoksa kotasyon bazına düşer, kur uydurulmaz', () => {
    const { q, e0, e1, p0, p1 } = dec8;
    const split = splitPriceAndFx({
      quantity: q, priceNow: p1, pricePrev: p0, quote: 'TRY', basis: 'USD',
      now: { usd: 0, eur: e1 }, prev: { usd: 0, eur: e0 },
    });
    expect(split.combined).toBe(false);
    expect(split.fxEUR).toBeCloseTo(q * p0 * (1 / e1 - 1 / e0), 6);
    expect(split.netEUR).toBeCloseTo(q * (p1 / e1 - p0 / e0), 6);
  });

  it('USD hisse eski ayrımla aynıdır', () => {
    const split = splitPriceAndFx({
      quantity: 2, priceNow: 275, pricePrev: 274, quote: 'USD', basis: 'USD',
      now: { usd: 50.1, eur: 56.4 }, prev: { usd: 50, eur: 56.2 },
    });
    expect(split.combined).toBe(false);
    expect(split.fxEUR).toBeCloseTo(2 * 274 * (50.1 / 56.4 - 50 / 56.2), 8);
    expect(split.priceEUR).toBeCloseTo(2 * (275 - 274) * 50.1 / 56.4, 8);
  });
});
