import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchRealTimePrice,
  isPriceRefreshFailed,
  isUsQuotedStock,
  resetPriceServiceForTests,
  seedFallbackPrices,
} from './priceService';

vi.mock('./persistentCache', () => ({
  getCachedPrice: () => null,
  setCachedPrice: vi.fn(),
}));

describe('ABD hissesi kotasyonu', () => {
  beforeEach(() => {
    resetPriceServiceForTests();
    seedFallbackPrices({ JNJ: 260.47 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('USD hisseleri US kotasyonu sayılır', () => {
    expect(isUsQuotedStock('JNJ')).toBe(true);
    expect(isUsQuotedStock('NEWUSD', 'USD')).toBe(true);
    expect(isUsQuotedStock('ASELS', 'TRY')).toBe(false);
  });

  it('JNJ fiyatını type=us proxy üzerinden alır', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      expect(String(url)).toContain('/api/price-proxy?type=us&symbols=JNJ');
      expect(String(url)).not.toContain('type=bist');
      expect(String(url)).not.toContain('finance.yahoo.com');
      return { ok: true, json: async () => ({ success: true, data: { JNJ: { price: 259.13 } } }) };
    });
    vi.stubGlobal('fetch', fetchMock);
    await expect(fetchRealTimePrice('JNJ', 'stock', 'USD')).resolves.toBe(259.13);
    expect(isPriceRefreshFailed('JNJ')).toBe(false);
  });

  it('proxy boş dönerse eski fiyat kalır ve yenileme başarısız işaretlenir', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: {} }) })));
    await expect(fetchRealTimePrice('JNJ', 'stock', 'USD')).resolves.toBe(260.47);
    expect(isPriceRefreshFailed('JNJ')).toBe(true);
  });
});
