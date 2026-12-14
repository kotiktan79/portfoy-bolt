import { afterEach, describe, expect, it } from 'vitest';
import { cleanup } from '@testing-library/react';

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = ResizeObserverStub as unknown as typeof ResizeObserver;
import { render, screen } from '@testing-library/react';
import { AssetAllocationPage } from '../components/AssetAllocationPage';
import { RebalanceModal } from '../components/RebalanceModal';
import { RebalancePlan } from '../components/RebalancePlan';
import { analyzeXRay } from '../services/xrayService';
import type { Holding } from './supabase';

afterEach(cleanup);

function H(o: Partial<Holding> & { symbol: string; asset_type: Holding['asset_type'] }): Holding {
  return {
    id: o.symbol,
    quantity: 1,
    purchase_price: 1,
    current_price: 1,
    currency: 'TRY',
    created_at: '2026-01-01',
    updated_at: '2026-10-19',
    ...o,
  } as Holding;
}

const holdings: Holding[] = [
  H({ symbol: 'EURO', asset_type: 'currency', quantity: 1, current_price: 50 }),
  H({ symbol: 'GPA', asset_type: 'fund', quantity: 100, current_price: 90 }),
  H({ symbol: 'GPY1PPF', asset_type: 'fund', quantity: 1000, current_price: 0.142216, price_notes: 'Ev Parası' }),
  H({ symbol: 'Ev Parası', asset_type: 'cash', quantity: 10_000, current_price: 1 }),
];

describe('Ev Parası ekranda ayrı durur', () => {
  it('dağılım sayfası GPA fonunu tutar, Ev Parası tutarını ayrı yazar', () => {
    render(<AssetAllocationPage holdings={holdings} onBack={() => {}} />);
    expect(screen.getByText(/Ev Parası ₺10\.142 · €203 — hedef ve dengeleme dışı/)).toBeInTheDocument();
    expect(screen.getByText('Toplam değer (TL, kasa ve Ev Parası hariç)')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Romanya Ev Tadilatı' })).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Romanya ev tadilat toplamı' })).not.toBeInTheDocument();
    expect(screen.queryByText('≈ €32.470')).not.toBeInTheDocument();
    expect(screen.getAllByText('₺9.050').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Fon').length).toBeGreaterThan(0);
    expect(screen.getByText(/Hisse 66 · güvenli taraf 14 · altın 10 · kripto 5 · nakit 5/)).toBeInTheDocument();
    expect(screen.queryByText(/fon 0/)).not.toBeInTheDocument();
    expect(screen.queryByText('GPY1PPF')).not.toBeInTheDocument();
  });

  it('adet 0 ve eski cost_basis dağılım toplamına girmez', () => {
    const rows = [
      ...holdings,
      H({ symbol: 'EKGYO', asset_type: 'stock', quantity: 0, purchase_price: 14, current_price: 20, cost_basis: 60_000 }),
      H({ symbol: 'US900123CJ75', asset_type: 'eurobond', quantity: 0, purchase_price: 37_500, current_price: 42_000, cost_basis: 75_000 }),
    ];
    render(<AssetAllocationPage holdings={rows} onBack={() => {}} />);
    expect(screen.queryByText('EKGYO')).not.toBeInTheDocument();
    expect(screen.queryByText('US900123CJ75')).not.toBeInTheDocument();
    expect(screen.queryByText('₺75.000')).not.toBeInTheDocument();
    expect(screen.queryByText('₺60.000')).not.toBeInTheDocument();
    expect(screen.getAllByText('₺9.050').length).toBeGreaterThan(0);
  });

  it('dengeleme kartı Ev Parası tutarını hedef paydasının dışında gösterir', () => {
    render(<RebalancePlan holdings={holdings} totalCashValue={0} />);
    expect(screen.getByText(/kasa ve Ev Parası hariç/)).toBeInTheDocument();
    expect(screen.getByText(/Ev Parası €203 ayrıdır/)).toBeInTheDocument();
    expect(screen.getAllByText('Fon').length).toBeGreaterThan(0);
  });

  it('elde fon yoksa dağılım, dengeleme, modal ve x-ray Fon satırı göstermez', () => {
    const noFund = holdings.filter(h => h.symbol !== 'GPA');
    const page = render(<AssetAllocationPage holdings={noFund} onBack={() => {}} />);
    expect(screen.queryByText('Fon')).not.toBeInTheDocument();
    page.unmount();

    const plan = render(<RebalancePlan holdings={noFund} totalCashValue={0} />);
    expect(screen.queryByText('Fon')).not.toBeInTheDocument();
    plan.unmount();

    const empty = render(
      <RebalanceModal
        allocations={[{ symbol: 'EURO', asset_type: 'currency', value: 50, percentage: 100, target_percentage: 5, rebalance_amount: 0 }]}
        onClose={() => {}}
        onUpdateTargets={() => {}}
      />,
    );
    expect(screen.queryByText('Fon')).not.toBeInTheDocument();
    expect(screen.getAllByText('Nakit').length).toBeGreaterThan(0);
    expect(screen.queryByText(/fon 0/)).not.toBeInTheDocument();
    empty.unmount();

    render(
      <RebalanceModal
        allocations={[{ symbol: 'GPA', asset_type: 'fund', value: 90, percentage: 100, target_percentage: 0, rebalance_amount: -90 }]}
        onClose={() => {}}
        onUpdateTargets={() => {}}
      />,
    );
    expect(screen.getAllByText('Fon').length).toBeGreaterThan(0);

    const xray = analyzeXRay(noFund);
    expect(xray.allocationDrift.find(d => d.asset_type === 'fund')).toBeUndefined();
    const held = analyzeXRay(holdings);
    expect(held.allocationDrift.find(d => d.asset_type === 'fund')!.value).toBeGreaterThan(0);
  });
});
