import { describe, expect, it } from 'vitest';
import { downsampleChartPoints, fmtNiceAxis, niceTicks } from './chartTheme';

describe('niceTicks', () => {
  it('eşit aralıklı yuvarlak tikler üretir', () => {
    const ticks = niceTicks(-650, 1950, 5);
    expect(ticks.length).toBeGreaterThanOrEqual(4);
    const step = ticks[1] - ticks[0];
    for (let i = 1; i < ticks.length; i++) {
      expect(ticks[i] - ticks[i - 1]).toBeCloseTo(step, 8);
    }
    expect(ticks[0]).toBeLessThanOrEqual(-650);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(1950);
    expect(ticks).toContain(0);
  });

  it('P&L aralığını 0 tabanına oturtur', () => {
    const ticks = niceTicks(0, 2100, 5);
    expect(ticks[0]).toBe(0);
    expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(2100);
  });
});

describe('fmtNiceAxis', () => {
  it('sağ K/Z ekseninde kaba K yuvarlaması ve €- işaretini kullanmaz', () => {
    const ticks = niceTicks(-650, 1950, 5);
    const labels = ticks.map((t) => fmtNiceAxis(t, 'EUR', ticks));
    expect(labels.some((l) => l.includes('€-'))).toBe(false);
    expect(labels.some((l) => /€-?\d+K/.test(l) && !l.includes('.'))).toBe(false);
    const kinds = new Set(labels.map((l) => (l.includes('K') ? 'K' : l.includes('M') ? 'M' : 'full')));
    expect(kinds.size).toBe(1);
    const uniq = new Set(labels);
    expect(uniq.size).toBe(labels.length);
  });

  it('1500 değerini €2K yapmaz', () => {
    const ticks = [0, 500, 1000, 1500, 2000];
    expect(fmtNiceAxis(1500, 'EUR', ticks)).not.toBe('€2K');
    expect(fmtNiceAxis(-650, 'EUR', ticks)).toMatch(/^-€/);
  });
});

describe('downsampleChartPoints', () => {
  it('ilk ve son noktayı koruyarak seyrekleştirir', () => {
    const pts = Array.from({ length: 30 }, (_, i) => i);
    const out = downsampleChartPoints(pts, 8);
    expect(out[0]).toBe(0);
    expect(out[out.length - 1]).toBe(29);
    expect(out.length).toBeLessThanOrEqual(8);
    expect(out.length).toBeGreaterThan(2);
  });

  it('kısa seriyi olduğu gibi bırakır', () => {
    expect(downsampleChartPoints([1, 2, 3], 8)).toEqual([1, 2, 3]);
  });
});
