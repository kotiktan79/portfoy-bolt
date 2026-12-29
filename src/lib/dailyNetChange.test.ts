import { describe, it, expect } from 'vitest';
import { groupDailyBreakdown } from './dailyBreakdown';
import { dailyNetChange, dailyChangeDisplay, officialDailyChange } from './dailyNetChange';
describe('dailyNetChange', () => {
  it('euro ve yüzde', () => {
    const r = dailyNetChange(8_309_385, 8_300_566.35, 56.22449, '2026-11-04', 56.22449)!;
    expect(r.changeEUR).toBeCloseTo(156.85, 1);
    expect(r.changePct).toBeCloseTo(0.1062, 3);
  });
  it('kur veya kayıt yoksa null', () => {
    expect(dailyNetChange(100, null, 50, 'x', 50)).toBeNull();
    expect(dailyNetChange(100, 90, 0, 'x', 50)).toBeNull();
  });
});

describe('dünün kuru', () => {
  it('kur değişse de EUR serveti sabitse tahmini kazanç sıfırdır', () => {
    expect(dailyNetChange(530000, 500000, 53, '2026-11-09', 50)?.changeEUR).toBe(0);
  });
  it('eski kur bilinmiyorsa bugünkü kurla doldurmaz', () => {
    expect(dailyNetChange(530000, 500000, 53, '2026-11-09', 0)).toBeNull();
  });
});


describe('günlük sunum grupları mevcut hesapları korur', () => {
  it('−13.251 toplamı −749 piyasa ve −12.502 para çıkışı olarak ayırır', () => {
    const b = { rows: [{ id: 'x', symbol: 'VWCE', eur: -500 }], fxEUR: -200, gapEUR: -49, flowEUR: -12502, correctionEUR: 0, totalEUR: -13251 };
    const r = dailyNetChange(86749 * 50, 100000 * 50, 50, '2026-12-04', 50)!;
    const before = structuredClone({ b, r });
    expect(dailyChangeDisplay(r, b)).toEqual({ marketEUR: -749, flowEUR: -12502, correctionEUR: 0, totalEUR: -13251 });
    expect(groupDailyBreakdown(b).marketEUR + b.flowEUR + groupDailyBreakdown(b).correctionEUR).toBe(b.totalEUR);
    expect({ b, r }).toEqual(before);
  });
  it('resmi raporun kârını değiştirmez ve bilinmeyen akışı sıfır saymaz', () => {
    const r = officialDailyChange({ report_date: '2026-12-04', pnl_eur_day: -749 })!;
    expect(dailyChangeDisplay(r, null)).toEqual({ marketEUR: -749, flowEUR: null, correctionEUR: 0, totalEUR: -749 });
  });
  it('resmi kip canlı dökümdeki sahte düzeltmeyi yok sayar', () => {
    const r = officialDailyChange({ report_date: '2026-12-28', pnl_eur_day: 20.62, wealth_eur: 142190.91 })!;
    const mixed = { rows: [], fxEUR: 0, gapEUR: 0, flowEUR: 0, correctionEUR: -142190.91, totalEUR: -142190.91 };
    expect(dailyChangeDisplay(r, mixed)).toEqual({ marketEUR: 20.62, flowEUR: null, correctionEUR: 0, totalEUR: 20.62 });
  });
});
