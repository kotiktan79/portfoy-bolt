import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { policyCashContents, policySnapshot } from './policyAllocation';
import { planRebalance } from './rebalance';
import { RebalancePlan } from '../components/RebalancePlan';
import { AssetAllocationPage } from '../components/AssetAllocationPage';
import { salaryHoldings } from '../test/helpers/salaryFixture';
const holdings = [
  { ...salaryHoldings[0], quantity: 7000 },
  { ...salaryHoldings[3], quantity: 1000 },
  { ...salaryHoldings[3], id: 'usd2', quantity: 1000 },
  salaryHoldings[1], salaryHoldings[2],
  { ...salaryHoldings[0], id: 'house', symbol: 'Ev Parası', quantity: 1000000, house_money: true },
  { ...salaryHoldings[0], id: 'kasa', symbol: 'KASA', asset_type: 'cash' as const, quantity: 1000000 },
  { ...salaryHoldings[3], id: 'closed', quantity: 0, cost_basis: 999999 },
];
afterEach(cleanup);
describe('Nakit içeriği yalnız bilgi', () => {
  it('EURO ve USD tutarları nakit satırına eşit; kasa, Ev Parası ve kapalılar dışarıda', () => {
    const at = new Date('2026-12-05T12:00:00Z');
    const before = policySnapshot(holdings, at);
    const contents = policyCashContents(holdings);
    expect(contents).toEqual([{ symbol: 'EURO', eur: 7000 }, { symbol: 'USD', eur: 1800 }]);
    expect(contents.reduce((s, row) => s + row.eur!, 0)).toBeCloseTo(before.rows.find(row => row.key === 'currency')!.valueEUR);
    expect(policySnapshot(holdings, at)).toEqual(before);
    const expected = planRebalance({ valuesEUR: { stock: 92390, safe: 110, currency: 8800 }, xeonEUR: 110, asOf: at });
    expect(before.rows).toEqual(expected.rows);
    expect(before.actions).toEqual(expected.actions);
  });
  it('dengelemede Nakit altında dövizler görünür; Ev Parası sıfırken de dışlama yazısı vardır', () => {
    render(<RebalancePlan holdings={holdings.filter(h => h.id !== 'house')} totalCashValue={0} />);
    expect(screen.getByLabelText('Nakit içeriği')).toHaveTextContent('EURO€7.000USD€1.800');
    expect(screen.getByText('Ev Parası ve kasa dengelemeye dahil değil.')).toBeInTheDocument();
  });
  it('dağılım tablosunda Nakit içeriği ve sürekli dışlama yazısı', () => {
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    render(<AssetAllocationPage holdings={holdings.filter(h => h.id !== 'house')} onBack={() => {}} />);
    expect(screen.getByLabelText('Nakit içeriği')).toHaveTextContent('EURO€7.000USD€1.800');
    expect(screen.getByText('Ev Parası ve kasa dengelemeye dahil değil.')).toBeInTheDocument();
  });
});
