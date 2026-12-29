import { describe, expect, it } from 'vitest';
import { applyOfficialDaily, applyOfficialMonths, buildOfficialPnlBook } from './officialPnl';
import type { EurDaily, MonthRow } from './eurPnl';

const month = (ym: string, gain: number): MonthRow => ({
  month: ym, firstDate: `${ym}-01`, lastDate: `${ym}-28`,
  startWealthEUR: 100000, endWealthEUR: 100000 + gain, gainEUR: gain,
  inflationEUR: 0, realGainEUR: gain, carryInEUR: 0, withdrawableEUR: 0, carryOutEUR: 0, salaryEUR: 0,
});

describe('resmi daily_reports EUR kârı', () => {
  it('kapanmış ay motor yerine pnl_eur_mtd kullanır (report_date desc)', () => {
    const book = buildOfficialPnlBook([
      { report_date: '2026-09-29', pnl_eur_day: -242.90, pnl_eur_mtd: 170.32 },
      { report_date: '2026-09-30', pnl_eur_day: 59.66, pnl_eur_mtd: 229.98 },
      { report_date: '2026-10-31', pnl_eur_day: -135.06, pnl_eur_mtd: -1287.30 },
      { report_date: '2026-11-30', pnl_eur_day: 237.17, pnl_eur_mtd: -475.05 },
      { report_date: '2026-12-28', pnl_eur_day: 20.62, pnl_eur_mtd: 1702.16 },
    ]);
    const months = applyOfficialMonths([
      month('2026-09', 217), month('2026-10', -1282), month('2026-11', -440), month('2026-12', 1697),
    ], book);
    expect(months.map(m => m.gainEUR)).toEqual([229.98, -1287.30, -475.05, 1702.16]);
    expect(book.dayByDate.get('2026-12-28')).toBe(20.62);
  });

  it('kapanmış gün gainEUR resmi pnl_eur_day olur', () => {
    const daily: EurDaily[] = [
      { date: '2026-12-27', gainEUR: 40, wealthEUR: 142170, totalValueTRY: 1, eurRate: 55, usdRate: 51 },
      { date: '2026-12-28', gainEUR: 18, wealthEUR: 142191, totalValueTRY: 1, eurRate: 55, usdRate: 51 },
    ];
    const book = buildOfficialPnlBook([
      { report_date: '2026-12-28', pnl_eur_day: 20.62, pnl_eur_mtd: 1702.16 },
    ]);
    expect(applyOfficialDaily(daily, book)[1].gainEUR).toBe(20.62);
    expect(applyOfficialDaily(daily, book)[0].gainEUR).toBe(40);
  });
});
