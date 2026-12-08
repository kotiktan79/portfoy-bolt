import { afterEach, describe, expect, it } from 'vitest';
import {
  decideFxRate,
  FX_DEVIATION_LIMIT,
  FX_STALE_HOURS,
  FX_STALE_REPEAT,
  isStuckPrimary,
  type FxSample,
} from '../../../api/lib/fxStaleGuard';
import { parseEcbObservation, parseFrankfurterTry, parseYahooTryPrice, resolveTryRate } from '../../../api/lib/fxQuote';

const NOW = Date.parse('2026-10-13T21:00:00Z');

function hourly(rate: number, count: number, end = NOW): FxSample[] {
  return Array.from({ length: count }, (_, i) => ({
    rate,
    recordedAt: new Date(end - (i + 1) * 3_600_000).toISOString(),
  }));
}

describe('decideFxRate', () => {
  it('keeps a fresh primary despite a disagreeing Yahoo tick', () => {
    const d = decideFxRate({ pair: 'EUR/TRY', primary: 55.53, secondary: 55.10,
      secondaryName: 'yahoo', recent: hourly(55.52, 8), now: NOW });
    expect(d.stale).toBe(false);
    expect(d.action).toBe('primary');
    expect(d.rate).toBe(55.53);
  });

  it.each([
    [55.31, 55.31, 'secondary', 55.31],
    [56, 55.31, 'primary', 55.11],
    [55.31, 55.12, 'primary', 55.11],
  ] as const)('stuck primary: secondary %s vs last good %s → %s', (secondary, lastGood, action, rate) => {
    const recent = [...hourly(55.11, 6), ...hourly(lastGood, 1, NOW - 6 * 3_600_000)];
    const d = decideFxRate({ pair: 'EUR/TRY', primary: 55.11, secondary,
      secondaryName: 'yahoo', recent: recent.reverse(), now: NOW });
    expect(d.stale).toBe(true);
    expect(d.action).toBe(action);
    expect(d.rate).toBe(rate);
    // 8 Ara 2026: son iyi 55.12 birincile (55.11) %0.02 yakın → bağımsız hakem değil, atlanır.
    // Yahoo 55.31 yine reddedilir ama tik doğrulamasıyla (doğrulayan kaynak yok).
    if (action === 'primary') expect(d.log).toMatch(/son iyi kur|tek tik/);
  });

  it('yedek %0.2 içindeyse birincil kalır', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY',
      primary: 55.30,
      secondary: 55.31,
      secondaryName: 'yahoo',
      now: NOW,
    });
    expect(d.action).toBe('primary');
    expect(d.rate).toBe(55.30);
    expect(d.log).toBeNull();
  });

  it('tam %0.2 sapmada birincil kalır', () => {
    const secondary = 55.31;
    const primary = secondary * (1 + FX_DEVIATION_LIMIT);
    const d = decideFxRate({ pair: 'EUR/TRY', primary, secondary, secondaryName: 'yahoo', now: NOW });
    expect(d.action).toBe('primary');
  });

  it('13 Ekim: 55.11 birincil, Yahoo 55.31, Frankfurter 55.29 doğruluyor → yedek', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY',
      primary: 55.11,
      secondary: 55.31,
      secondaryName: 'yahoo',
      recent: hourly(55.11, 36),
      now: NOW,
      confirm: 55.2921,
      confirmName: 'frankfurter',
    });
    expect(d.action).toBe('secondary');
    expect(d.rate).toBe(55.31);
    expect(d.stale).toBe(true);
    expect(d.deviation).toBeGreaterThan(FX_DEVIATION_LIMIT);
    expect(d.log).toMatch(/yahoo 55\.3100/);
    expect(d.log).toMatch(/55\.1100/);
  });

  it('25 Kasım: takılı 55.5585, Yahoo tik 55.6556, doğrulama yok → birincil, doğrulama istenir', () => {
    const d = decideFxRate({ pair: 'EUR/TRY', primary: 55.558487, secondary: 55.6556,
      secondaryName: 'yahoo', recent: hourly(55.558487, 12), now: NOW });
    expect(d.stale).toBe(true);
    expect(d.action).toBe('primary');
    expect(d.rate).toBe(55.558487);
    expect(d.needsConfirm).toBe(true);
    expect(d.log).toMatch(/tek tik/);
  });

  it('25 Kasım: ECB 55.4163 birincile daha yakın → tik reddedilir', () => {
    const d = decideFxRate({ pair: 'EUR/TRY', primary: 55.558487, secondary: 55.6556,
      secondaryName: 'yahoo', recent: hourly(55.558487, 12), now: NOW, confirm: 55.4163, confirmName: 'ecb' });
    expect(d.action).toBe('primary');
    expect(d.rate).toBe(55.558487);
    expect(d.needsConfirm).toBe(false);
    expect(d.log).toMatch(/ecb 55\.4163/);
  });

  it('Yahoo %0.15 içindeyse doğrulama gerekmez', () => {
    const d = decideFxRate({ pair: 'EUR/TRY', primary: 55.558487, secondary: 55.60,
      secondaryName: 'yahoo', recent: hourly(55.558487, 12), now: NOW });
    expect(d.action).toBe('secondary');
    expect(d.rate).toBe(55.60);
    expect(d.needsConfirm).toBeUndefined();
  });

  it('resmi kaynak (Frankfurter) tik sayılmaz, doğrulama istemez', () => {
    const d = decideFxRate({ pair: 'EUR/TRY', primary: 55.11, secondary: 55.31,
      secondaryName: 'frankfurter', recent: hourly(55.11, 8), now: NOW });
    expect(d.action).toBe('secondary');
    expect(d.rate).toBe(55.31);
  });

  it('geçmiş yokken %0.2 üstü sapmada da birincil kalır', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY',
      primary: 55.11,
      secondary: 55.31,
      secondaryName: 'yahoo',
      recent: [],
      now: NOW,
    });
    expect(d.stale).toBe(false);
    expect(d.action).toBe('primary');
    expect(d.rate).toBe(55.11);
  });

  it('6 saatten kısa tekrar bayat sayılmaz', () => {
    const recent = Array.from({ length: 8 }, (_, i) => ({
      rate: 55.11,
      recordedAt: new Date(NOW - (i + 1) * 60_000).toISOString(),
    }));
    expect(isStuckPrimary(55.11, recent, NOW)).toBe(false);
    const d = decideFxRate({
      pair: 'EUR/TRY',
      primary: 55.11,
      secondary: 55.20,
      secondaryName: 'frankfurter',
      recent,
      now: NOW,
    });
    expect(d.stale).toBe(false);
    expect(d.action).toBe('primary');
  });

  it('bayat birincil, sapma %0.2 altında olsa da yedeği kullanır', () => {
    const recent = hourly(55.11, FX_STALE_REPEAT);
    const oldest = Date.parse(recent[recent.length - 1].recordedAt);
    expect(NOW - oldest).toBeGreaterThanOrEqual(FX_STALE_HOURS * 3_600_000);
    const d = decideFxRate({
      pair: 'EUR/TRY',
      primary: 55.11,
      secondary: 55.20,
      secondaryName: 'frankfurter',
      recent,
      now: NOW,
    });
    expect(d.stale).toBe(true);
    expect(d.deviation!).toBeLessThan(FX_DEVIATION_LIMIT);
    expect(d.action).toBe('secondary');
    expect(d.rate).toBe(55.20);
  });

  it('bayat ama yedek aynı kuru söylüyorsa birincil kalır ve gürültü yok', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY',
      primary: 55.11,
      secondary: 55.11,
      secondaryName: 'yahoo',
      recent: hourly(55.11, 8),
      now: NOW,
    });
    expect(d.stale).toBe(true);
    expect(d.action).toBe('primary');
    expect(d.log).toBeNull();
  });

  it('%10 üstü tek yedek yok sayılır', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY',
      primary: 55.11,
      secondary: 70,
      secondaryName: 'yahoo',
      recent: hourly(55.11, 8),
      now: NOW,
    });
    expect(d.action).toBe('primary');
    expect(d.rate).toBe(55.11);
    expect(d.log).toMatch(/yok sayıldı/);
  });

  it('birincil yoksa yedek yazılır', () => {
    const d = decideFxRate({ pair: 'USD/TRY', primary: null, secondary: 49.13, secondaryName: 'yahoo', now: NOW });
    expect(d.action).toBe('secondary');
    expect(d.rate).toBe(49.13);
  });

  it('ikisi de yoksa kur uydurulmaz', () => {
    const d = decideFxRate({ pair: 'EUR/TRY', primary: null, secondary: null, now: NOW });
    expect(d.action).toBe('none');
    expect(d.rate).toBeNull();
  });
});

describe('kur gövdesi ayrıştırma', () => {
  it('Yahoo chart fiyatı', () => {
    expect(parseYahooTryPrice({ chart: { result: [{ meta: { regularMarketPrice: 55.31 } }] } })).toBe(55.31);
    expect(parseYahooTryPrice({ chart: { result: [] } })).toBeNull();
  });

  it('Frankfurter v1 ve v2', () => {
    expect(parseFrankfurterTry({ rates: { TRY: 55.2921 } })).toBe(55.2921);
    expect(parseFrankfurterTry([{ date: '2026-10-14', base: 'EUR', quote: 'TRY', rate: 55.297 }])).toBe(55.297);
  });

  it('ECB CSV son gözlem', () => {
    const csv = [
      'KEY,FREQ,CURRENCY,TIME_PERIOD,OBS_VALUE,TITLE',
      'EXR.D.TRY.EUR.SP00.A,D,TRY,2026-10-14,55.2921,"Turkish lira/Euro, 2.15 pm"',
    ].join('\n');
    expect(parseEcbObservation(csv)).toBe(55.2921);
  });
});

describe('resolveTryRate', () => {
  const realFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  function json(body: unknown, ok = true): Response {
    return new Response(JSON.stringify(body), { status: ok ? 200 : 500, headers: { 'Content-Type': 'application/json' } });
  }

  it('open.er 55.11 ve Yahoo 55.31, Frankfurter doğruluyor → Yahoo, ECB çağrılmaz', async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('open.er-api.com')) return json({ rates: { TRY: 55.11 } });
      if (url.includes('finance.yahoo.com')) return json({ chart: { result: [{ meta: { regularMarketPrice: 55.31 } }] } });
      if (url.includes('frankfurter.dev/v2')) return json([{ quote: 'TRY', rate: 55.2921 }]);
      throw new Error('beklenmeyen istek ' + url);
    }) as typeof fetch;

    const d = await resolveTryRate('EUR', hourly(55.11, 36), { now: NOW });
    expect(d.action).toBe('secondary');
    expect(d.secondaryName).toBe('yahoo');
    expect(d.rate).toBe(55.31);
    expect(urls.some(u => u.includes('ecb.europa.eu'))).toBe(false);
  });

  it('25 Kasım 18:00 UTC: Yahoo tik 55.6556, Frankfurter 55.4163 → birincil 55.558487', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('open.er-api.com')) return json({ rates: { TRY: 55.558487 } });
      if (url.includes('finance.yahoo.com')) return json({ chart: { result: [{ meta: { regularMarketPrice: 55.6556 } }] } });
      if (url.includes('frankfurter.dev/v2')) return json([{ quote: 'TRY', rate: 55.4163 }]);
      return json({}, false);
    }) as typeof fetch;

    const d = await resolveTryRate('EUR', hourly(55.558487, 12), { now: NOW });
    expect(d.action).toBe('primary');
    expect(d.rate).toBe(55.558487);
    expect(d.log).toMatch(/frankfurter 55\.4163/);
  });

  it('doğrulayan kaynak hiç yoksa takılı birincil korunur', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('open.er-api.com')) return json({ rates: { TRY: 55.558487 } });
      if (url.includes('finance.yahoo.com')) return json({ chart: { result: [{ meta: { regularMarketPrice: 55.6556 } }] } });
      return json({}, false);
    }) as typeof fetch;

    const d = await resolveTryRate('EUR', hourly(55.558487, 12), { now: NOW });
    expect(d.action).toBe('primary');
    expect(d.rate).toBe(55.558487);
  });

  it('Yahoo bozuksa Frankfurter devreye girer', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('open.er-api.com')) return json({ rates: { TRY: 55.11 } });
      if (url.includes('finance.yahoo.com')) return json({ chart: { result: [{ meta: { regularMarketPrice: 551 } }] } });
      if (url.includes('frankfurter.dev/v2')) return json([{ quote: 'TRY', rate: 55.31 }]);
      return json({}, false);
    }) as typeof fetch;

    const d = await resolveTryRate('EUR', hourly(55.11, 8), { now: NOW });
    expect(d.action).toBe('secondary');
    expect(d.secondaryName).toBe('frankfurter');
    expect(d.rate).toBe(55.31);
  });

  it('verilen birincil yeniden çekilmez (istemci exchangerate-api değeri)', async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      urls.push(url);
      if (url.includes('frankfurter.dev/v2')) return json([{ quote: 'TRY', rate: 55.31 }]);
      throw new Error('beklenmeyen istek ' + url);
    }) as typeof fetch;

    const d = await resolveTryRate('eur', hourly(55.11, 8), {
      now: NOW,
      allowYahoo: false,
      allowEcb: false,
      primary: 55.11,
    });
    expect(d.rate).toBe(55.31);
    expect(d.secondaryName).toBe('frankfurter');
    expect(urls.some(u => u.includes('open.er-api.com'))).toBe(false);
  });
});

describe('7 Aralık 2026: gün içi kur kapanışa geç yansıyordu', () => {
  const CLOSE = Date.parse('2026-12-07T18:00:48Z');
  // exchange_rates kayıtları: 6 Ara 18:00 → 55.172984, sonrası hep 55.173694 (open.er günlük kur)
  const recent: FxSample[] = [
    { rate: 55.172984, recordedAt: '2026-12-06T18:00:49Z' },
    ...['2026-12-06T22:23:13Z', '2026-12-06T23:23:13Z', '2026-12-07T00:23:13Z', '2026-12-07T01:23:13Z',
      '2026-12-07T02:43:20Z', '2026-12-07T03:36:27Z', '2026-12-07T04:36:39Z', '2026-12-07T05:40:14Z',
      '2026-12-07T06:36:36Z', '2026-12-07T07:06:52Z', '2026-12-07T08:04:55Z', '2026-12-07T11:42:23Z']
      .map(recordedAt => ({ rate: 55.173694, recordedAt })),
  ];

  it('Yahoo 55.49, ECB 55.4345 doğruluyor → gün içi kur kullanılır', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY', primary: 55.173694, secondary: 55.4904, secondaryName: 'yahoo',
      recent, now: CLOSE, confirm: 55.4345, confirmName: 'frankfurter',
    });
    expect(d.action).toBe('secondary');
    expect(d.rate).toBe(55.4904);
  });

  it('Frankfurter/ECB 55.4345 yedekse → gün içi resmi kur kullanılır', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY', primary: 55.173694, secondary: 55.4345, secondaryName: 'frankfurter',
      recent, now: CLOSE,
    });
    expect(d.action).toBe('secondary');
    expect(d.rate).toBe(55.4345);
  });

  it('Yahoo doğrulanamazsa eski koruma kalır: birincil', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY', primary: 55.173694, secondary: 55.4904, secondaryName: 'yahoo',
      recent, now: CLOSE,
    });
    expect(d.action).toBe('primary');
    expect(d.needsConfirm).toBe(true);
  });

  it('open.er kendi yayın zamanı ≥6 saat eskiyse kayıt geçmişi kısa olsa da bayat', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY', primary: 55.173694, secondary: 55.4345, secondaryName: 'frankfurter',
      recent: [], now: CLOSE, primaryUpdatedAt: Date.parse('2026-12-07T00:02:31Z'),
    });
    expect(d.stale).toBe(true);
    expect(d.rate).toBe(55.4345);
  });

  it('open.er yeni yayınlandıysa (<6 saat) ve geçmiş kısa ise bayat değil', () => {
    const d = decideFxRate({
      pair: 'EUR/TRY', primary: 55.459319, secondary: 55.42, secondaryName: 'frankfurter',
      recent: [], now: Date.parse('2026-12-08T03:00:00Z'), primaryUpdatedAt: Date.parse('2026-12-08T00:02:31Z'),
    });
    expect(d.stale).toBe(false);
    expect(d.rate).toBe(55.459319);
  });
});
