import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  fetchRealTimePrice,
  isFallbackPrice,
  isPriceRefreshFailed,
  resetPriceServiceForTests,
  seedFallbackPrices,
} from './priceService';

vi.mock('./persistentCache', () => ({
  getCachedPrice: () => null,
  setCachedPrice: vi.fn(),
}));

describe('kotasyon tazeliği — değişmeyen başarılı fiyat bayat değildir', () => {
  beforeEach(() => {
    resetPriceServiceForTests();
    seedFallbackPrices({ JNJ: 259.13, ALTIN: 6012.2, ASELS: 50, USD: 49.13, EURO: 55.2 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('JNJ kotasyonu kayıtlı fiyatla aynı olsa da taze kalır', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      expect(String(url)).toContain('type=us');
      return { ok: true, json: async () => ({ success: true, data: { JNJ: { price: 259.13 } } }) };
    }));
    await expect(fetchRealTimePrice('JNJ', 'stock', 'USD')).resolves.toBe(259.13);
    expect(isPriceRefreshFailed('JNJ')).toBe(false);
    expect(isFallbackPrice('JNJ', 259.13)).toBe(true);
  });

  it('ALTIN kotasyonu kayıtlı fiyatla aynı olsa da taze kalır', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      expect(String(url)).toContain('type=gold');
      return { ok: true, json: async () => ({ success: true, data: { pricePerGramTRY: 6012.2 } }) };
    }));
    await expect(fetchRealTimePrice('ALTIN', 'commodity')).resolves.toBe(6012.2);
    expect(isPriceRefreshFailed('ALTIN')).toBe(false);
    expect(isFallbackPrice('ALTIN', 6012.2)).toBe(true);
  });

  it('başarılı önbellek okuması taze durumu korur', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: { JNJ: { price: 259.13 } } }) }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchRealTimePrice('JNJ', 'stock', 'USD');
    expect(isPriceRefreshFailed('JNJ')).toBe(false);
    await expect(fetchRealTimePrice('JNJ', 'stock', 'USD')).resolves.toBe(259.13);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(isPriceRefreshFailed('JNJ')).toBe(false);
  });

  it('başarısız önbellek okuması bayat durumu korur', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: {} }) })));
    await expect(fetchRealTimePrice('JNJ', 'stock', 'USD')).resolves.toBe(259.13);
    expect(isPriceRefreshFailed('JNJ')).toBe(true);
    await expect(fetchRealTimePrice('JNJ', 'stock', 'USD')).resolves.toBe(259.13);
    expect(isPriceRefreshFailed('JNJ')).toBe(true);
  });

  it('BIST sağlayıcısı düşünce yedek fiyat kalır ve yenileme başarısızdır', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ success: true, data: {} }) })));
    await expect(fetchRealTimePrice('ASELS', 'stock', 'TRY')).resolves.toBe(50);
    expect(isPriceRefreshFailed('ASELS')).toBe(true);
  });

  it('BIST canlı kotasyon kayıtlı fiyatla aynı olsa da taze kalır', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({
      ok: true, json: async () => ({ success: true, data: { ASELS: { price: 50 } } }),
    })));
    await expect(fetchRealTimePrice('ASELS', 'stock', 'TRY')).resolves.toBe(50);
    expect(isPriceRefreshFailed('ASELS')).toBe(false);
  });

  it('FX canlı kur kayıtlı değerle aynı olsa da taze kalır', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (String(url).includes('type=usd')) {
        return { ok: true, json: async () => ({ success: true, data: { rate: 49.13 } }) };
      }
      return { ok: false, json: async () => ({}) };
    }));
    await expect(fetchRealTimePrice('USD', 'currency')).resolves.toBe(49.13);
    expect(isPriceRefreshFailed('USD')).toBe(false);
  });

  it('FX kaynakları düşünce yedek kur kalır ve yenileme başarısızdır', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    await expect(fetchRealTimePrice('USD', 'currency')).resolves.toBe(49.13);
    expect(isPriceRefreshFailed('USD')).toBe(true);
  });
});
