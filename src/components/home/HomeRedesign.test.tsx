import { useMemo, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import HeroDashboard from '../HeroDashboard';
import { HomeBalance } from './HomeBalance';
import { HomeOfficialMonth } from './HomeOfficialMonth';
import { HomeWealthChart } from './HomeWealthChart';
import { HomeHoldingsPreview } from './HomeHoldingsPreview';
import { DailyNetChangeCard } from '../DailyNetAndSchedule';
import { salaryHoldings } from '../../test/helpers/salaryFixture';
import { loadDailyChangeBasis } from '../../services/dailyNetChangeService';
import { getDailyBreakdownFlowEUR, getLiveEurGain } from '../../services/eurPnlService';
import type { DailyReport } from '../../services/reportService';

// Only the old number animation is made synchronous. The old view's data/math stay real.
vi.mock('framer-motion', () => ({
  motion: { div: ({ children }: { children: ReactNode }) => <div>{children}</div>, span: ({ children }: { children: ReactNode }) => <span>{children}</span> },
  useSpring: () => useMemo(() => ({ value: 0, set(n: number) { this.value = n; } }), []),
  useTransform: (spring: { value: number }, format: (n: number) => string) => useMemo(() => ({ on: (_: string, cb: (v: string) => void) => { cb(format(spring.value)); return () => {}; } }), [spring]),
}));
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  LineChart: ({ data, children }: { data: unknown; children: ReactNode }) => <div><output data-testid="chart-points">{JSON.stringify(data)}</output>{children}</div>,
  Line: () => null, CartesianGrid: () => null, XAxis: () => null, YAxis: () => null, Tooltip: () => null,
}));
vi.mock('../../services/dailyNetChangeService', () => ({ loadDailyChangeBasis: vi.fn(), loadDailyKasaBasis: vi.fn() }));
vi.mock('../../services/eurPnlService', () => ({ getDailyBreakdownFlowEUR: vi.fn(), getLiveEurGain: vi.fn() }));
import { loadDailyKasaBasis } from '../../services/dailyNetChangeService';
const report = { report_date: '2028-01-10', pnl_eur_day: -372.87, pnl_eur_mtd: 1234.56, wealth_eur: 100000 } as DailyReport;
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });
function today() { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2028-01-11T10:00:00Z')); }

describe('Ana sayfa eski / yeni rakam eşitliği', () => {
  it('toplam eski HeroDashboard ile aynı portföy + kasadan gelir; EUR yalnız aynı kurla çevrilir', () => {
    today();
    render(<MemoryRouter><div data-testid="old"><HeroDashboard holdings={salaryHoldings} totalCashValue={800000} eurState="error" /></div><HomeBalance holdings={salaryHoldings} totalCashValue={800000} report={report} /></MemoryRouter>);
    expect(within(screen.getByTestId('old')).getByText(/— Toplam Varlığınız —/).nextElementSibling).toHaveTextContent('₺5.800.000');
    expect(screen.getByLabelText('Toplam varlık TL')).toHaveTextContent('5.800.000 TL');
    expect(screen.getByLabelText('Toplam varlık EUR')).toHaveTextContent('€116.000');
    expect(screen.getByText('Son resmi kapanış: 10 Ocak 2028')).toBeInTheDocument();
    expect(screen.getByText('Tahmini')).toBeInTheDocument();
  });
  it.each(['tahmini', 'resmi'] as const)('%s günlük piyasa ve para akışı eski kartla birebir aynı', async mode => {
    today();
    const holdings = [{ ...salaryHoldings[0], quantity: 86749, current_price: 50 }];
    const basis: Awaited<ReturnType<typeof loadDailyChangeBasis>> = mode === 'resmi'
      ? { report: { report_date: '2028-01-11', pnl_eur_day: -372.87, wealth_eur: 100000 }, snap: null, prevPrices: null }
      : { report: null, snap: { v: 86749 * 50, d: '2028-01-10', at: '2028-01-10T18:00:00Z', eurRate: 50 }, prevPrices: [] };
    vi.mocked(loadDailyChangeBasis).mockResolvedValue(basis);
    vi.mocked(getDailyBreakdownFlowEUR).mockResolvedValue(-12502);
    vi.mocked(loadDailyKasaBasis).mockResolvedValue({ nowTRY: 0, prevTRY: 0, flowTRY: -12502 * 50, fxEUR: 0, prev: [], now: [], missing: [] });
    render(<><div data-testid="old-daily"><DailyNetChangeCard holdings={holdings} /></div><div data-testid="new-daily"><DailyNetChangeCard holdings={holdings} variant="home" /></div></>);
    const old = within(screen.getByTestId('old-daily')), next = within(screen.getByTestId('new-daily'));
    await old.findByLabelText('Piyasa kâr/zararı tutarı');
    await next.findByLabelText('Piyasa kâr/zararı tutarı');
    for (const label of ['Piyasa kâr/zararı tutarı', 'Para giriş/çıkışı tutarı']) expect(next.getByLabelText(label).textContent).toBe(old.getByLabelText(label).textContent);
    if (mode === 'tahmini') {
      expect(next.getByLabelText('Para giriş/çıkışı tutarı')).toHaveTextContent('−€12.502');
      expect(next.getByText(/Toplam değişim/)).toHaveTextContent('€0,00');
      expect(next.getByText(/Tahmini/)).toBeInTheDocument();
    } else {
      expect(next.getByLabelText('Piyasa kâr/zararı tutarı')).toHaveTextContent('−€373');
      expect(next.getByLabelText('Para giriş/çıkışı tutarı')).toHaveTextContent('—');
      expect(next.queryByText(/Tahmini/)).toBeNull();
    }
  });
  it('aylık sayı resmi daily_reports.pnl_eur_mtd alanından kuruşuna kadar gelir', () => {
    today();
    const { rerender } = render(<HomeOfficialMonth report={report} />);
    expect(screen.getByLabelText('Resmi aylık kâr')).toHaveTextContent('+€1.234,56');
    rerender(<HomeOfficialMonth report={{ ...report, pnl_eur_mtd: 0 }} />);
    expect(screen.getByLabelText('Resmi aylık kâr')).toHaveTextContent('+€0,00');
    rerender(<HomeOfficialMonth report={{ ...report, report_date: '2027-12-31' }} />);
    expect(screen.getByLabelText('Resmi aylık kâr')).toHaveTextContent('—');
    rerender(<HomeOfficialMonth report={{ ...report, pnl_eur_mtd: null }} />);
    expect(screen.getByLabelText('Resmi aylık kâr')).toHaveTextContent('—');
  });
  it('yükleme veya eksik euro kurunda sahte toplam üretmez', () => {
    render(<HomeBalance holdings={[]} totalCashValue={0} report={null} loading />);
    expect(screen.getByLabelText('Toplam varlık EUR')).toHaveTextContent('—');
    expect(screen.getByLabelText('Toplam varlık TL')).toHaveTextContent('—');
  });
});

describe('Ana sayfa salt görünüm bileşenleri', () => {
  it('grafik sadece resmi wealth_eur değerlerini gösterir; 1A/3A/1Y/Tümü çalışır', () => {
    today();
    const history = [
      { report_date: '2026-01-01', wealth_eur: 100000 },
      { report_date: '2027-06-01', wealth_eur: 101000 },
      { report_date: '2027-11-01', wealth_eur: 102000 },
      { report_date: '2028-01-10', wealth_eur: 86749 },
      { report_date: '2028-01-12', wealth_eur: 999999 },
      { report_date: '2028-01-09', wealth_eur: null },
    ];
    render(<HomeWealthChart history={history} />);
    const points = () => JSON.parse(screen.getByTestId('chart-points').textContent!);
    expect(points()).toEqual([history[2], history[3]]);
    fireEvent.click(screen.getByRole('button', { name: '1A' })); expect(points()).toEqual([history[3]]);
    fireEvent.click(screen.getByRole('button', { name: '1Y' })); expect(points()).toEqual([history[1], history[2], history[3]]);
    fireEvent.click(screen.getByRole('button', { name: 'Tümü' })); expect(points()).toEqual(history.slice(0, 4));
    expect(screen.getByRole('button', { name: 'Tümü' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Para giriş ve çıkışları değeri değiştirir. Bu grafik kârı göstermez.')).toBeInTheDocument();
  });
  it('en büyük sekiz açık pozisyon; değer ve maliyet mevcut metriklerle, günlük yüzde mevcut movers ile aynı', async () => {
    vi.mocked(getLiveEurGain).mockResolvedValue({ gainEUR: 0, wealthEUR: 0, totalValueTRY: 0, sinceDate: '2028-01-10', movers: [{ symbol: 'V9', pricePct: 1.25, assetType: 'stock', eurDelta: 1, fxEUR: 0, valueEUR: 900 }] });
    const holdings = [...salaryHoldings.slice(0, 1).map(h => ({ ...h, quantity: 0 })), ...Array.from({ length: 10 }, (_, i) => ({ ...salaryHoldings[1], id: `v${i}`, symbol: `V${i}`, quantity: 1, current_price: (i + 1) * 100, purchase_price: 100 }))];
    render(<MemoryRouter><HomeHoldingsPreview holdings={holdings} /></MemoryRouter>);
    expect(await screen.findByLabelText('V9 günlük yüzde')).toHaveTextContent('+1,25%');
    expect(screen.getByLabelText('V9 euro değeri')).toHaveTextContent('€1.000');
    expect(screen.getByLabelText('V9 maliyete göre yüzde')).toHaveTextContent('+900,00%');
    expect(screen.getByLabelText('V8 günlük yüzde')).toHaveTextContent('—');
    expect(screen.queryByLabelText('V1 ayrıntıları')).toBeNull();
    expect(screen.getAllByRole('link', { name: /ayrıntıları/ })).toHaveLength(8);
    expect(screen.getByRole('link', { name: 'Tümünü gör' })).toHaveAttribute('href', '/holdings#holdings');
  });
});
