import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = vi.hoisted(() => ({
  recordedAt: new Map<string, string>(),
  inserted: [] as Array<{ from_currency: string; to_currency: string; rate: number }>,
  storedRates: new Map<string, number>([['GBP', 66]]),
}));

vi.mock('../lib/supabase', () => ({
  supabase: {
    from(table: string) {
      let from = '';
      let to = '';
      let cols = '';
      const api = {
        select: (value: string) => { cols = value; return api; },
        eq: (col: string, value: string) => {
          if (col === 'from_currency') from = value;
          if (col === 'to_currency') to = value;
          return api;
        },
        order: () => api,
        limit: () => api,
        maybeSingle: async () => {
          if (table !== 'exchange_rates') return { data: null, error: null };
          if (cols.includes('recorded_at')) {
            const at = state.recordedAt.get(`${from}/${to}`);
            return { data: at ? { recorded_at: at } : null, error: null };
          }
          const rate = state.storedRates.get(from);
          return { data: rate == null ? null : { rate }, error: null };
        },
        insert: async (rows: Array<{ from_currency: string; to_currency: string; rate: number }>) => {
          state.inserted.push(...rows);
          return { error: null };
        },
      };
      return api;
    },
  },
}));

vi.mock('../../api/lib/fxQuote', () => ({ resolveTryRate: vi.fn() }));

import { getExchangeRate, updateExchangeRates } from './currencyService';

beforeEach(() => {
  state.recordedAt = new Map();
  state.inserted = [];
  state.storedRates = new Map([['GBP', 66]]);
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const target = String(url);
    if (target.includes('price-proxy')) {
      const usd = target.includes('from=USD');
      return { ok: true, json: async () => ({ success: true, data: { rate: usd ? 51.2 : 55.4 } }) };
    }
    const usd = target.endsWith('/USD');
    return { ok: true, json: async () => ({ rates: { TRY: usd ? 51.2 : 55.4 } }) };
  }));
});

describe('kur tazeleme', () => {
  it('taze kayıtlı USD ve EUR kurunu yeniden yazmaz', async () => {
    const recent = new Date(Date.now() - 5 * 60 * 1000).toISOString();
    state.recordedAt.set('USD/TRY', recent);
    state.recordedAt.set('EUR/TRY', recent);
    await updateExchangeRates();
    expect(state.inserted).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('eski kurda yalnız USD/TRY ve EUR/TRY ekler', async () => {
    const stale = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    state.recordedAt.set('USD/TRY', stale);
    state.recordedAt.set('EUR/TRY', stale);
    await updateExchangeRates();
    expect(state.inserted.map(r => `${r.from_currency}/${r.to_currency}`).sort()).toEqual(['EUR/TRY', 'USD/TRY']);
    expect(state.inserted).toHaveLength(2);
  });

  it('ekran GBP için son kayıtlı kuru okur', async () => {
    await expect(getExchangeRate('GBP', 'TRY')).resolves.toBe(66);
    expect(fetch).not.toHaveBeenCalled();
    expect(state.inserted).toEqual([]);
  });
});
