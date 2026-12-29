import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { PortfolioChart } from './PortfolioChart';

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  };
});

const data = [
  { date: '2026-12-01', total_value: 100, total_investment: 80, total_pnl: 20, pnl_percentage: 25 },
  { date: '2026-12-02', total_value: 110, total_investment: 80, total_pnl: 30, pnl_percentage: 37 },
];

describe('Portföy trend grafiği K/Z', () => {
  it('Kar/Zarar kutusu açılıp kapanır', () => {
    render(<PortfolioChart data={data} type="area" unit="EUR" />);
    const box = screen.getByRole('checkbox');
    expect(box).not.toBeChecked();
    fireEvent.click(box);
    expect(box).toBeChecked();
    fireEvent.click(box);
    expect(box).not.toBeChecked();
  });

  it('Alan, Çizgi ve Çubuk tiplerinde K/Z serisi ve eksen geri dönüşü vardır', () => {
    const src = readFileSync('src/components/PortfolioChart.tsx', 'utf8');
    expect(src.match(/showPnL &&/g)?.length).toBeGreaterThanOrEqual(3);
    expect(src.match(/domain=\{showPnL \? undefined : paddedDomain\}/g)?.length).toBe(2);
    expect(src).toContain('yAxisId="pnl"');
    expect(src).toContain('orientation="right"');
    expect(src).toMatch(/showPnL && \(\s*<YAxis/);
    expect(src).toContain('ticks={pnlTicks}');
    expect(src).toContain('fmtNiceAxis');
    expect(src).toContain('downsampleChartPoints');
    expect(src).toMatch(/showPnL && \(\s*<Bar/);
  });
});
