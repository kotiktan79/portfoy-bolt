import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { HouseNoteCard } from './HouseNoteCard';
import { computePortfolioMetrics } from '../lib/portfolioMetrics';
import { policySnapshot } from '../lib/policyAllocation';
import { dailyBreakdown } from '../lib/dailyBreakdown';
import { dailyNetChange } from '../lib/dailyNetChange';
import { parseSalaryRule, planSpendDown } from '../lib/spendDownSalary';
import { salaryHoldings } from '../test/helpers/salaryFixture';
const note = vi.hoisted(() => ({ costTRY: 700000, valueTRY: 3400000, paidOn: '2026-12-04' }));
vi.mock('../config/portfolioPolicy', async importOriginal => ({ ...await importOriginal<typeof import('../config/portfolioPolicy')>(), HOUSE_NOTE: note }));
afterEach(() => { cleanup(); note.costTRY = 700000; note.valueTRY = 3400000; });
describe('Türkiye evi yalnız bilgi kartı', () => {
  it('beyan, maliyet, ödeme tarihi ve dışlama açıklamasını gösterir', () => {
    render(<HouseNoteCard />);
    expect(screen.getByRole('region', { name: 'Türkiye evi' })).toHaveTextContent('700.000 TL');
    expect(screen.getByText('3.400.000 TL')).toBeInTheDocument();
    expect(screen.getByText('Değer (sahibinin beyanı)')).toBeInTheDocument();
    expect(screen.getByText('4 Aralık 2026')).toBeInTheDocument();
    expect(screen.getByText('Portföy dışı. Toplama, kâra, maaşa ve dağılıma dahil değil.')).toBeInTheDocument();
  });
  it('ev değerini değiştirmek toplamı, kârı, maaşı, dağılımı, dengelemeyi ve günlük sonucu değiştirmez', () => {
    const asOf = new Date('2026-12-05T12:00:00Z');
    const read = () => {
      const metrics = computePortfolioMetrics(salaryHoldings);
      const policy = policySnapshot(salaryHoldings, asOf);
      return { metrics, policy, daily: dailyNetChange(metrics.totalValueTRY, 5000000, 50, '2026-12-04', 50),
        breakdown: dailyBreakdown(salaryHoldings, {}, 5000000, 50),
        salary: planSpendDown({ year: 2027, portfolioEUR: policy.totalEUR, kasaEUR: 0, config: parseSalaryRule(null) }) };
    };
    const before = read();
    const { rerender } = render(<HouseNoteCard />);
    note.costTRY = 1e12; note.valueTRY = 2e12;
    rerender(<HouseNoteCard />);
    expect(screen.getByText('2.000.000.000.000 TL')).toBeInTheDocument();
    expect(read()).toEqual(before);
  });
});
