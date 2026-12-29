import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import KarCuzdani from './KarCuzdani';
import { loadWalletView } from '../services/walletViewService';
import { salaryHoldings, salaryRule } from '../test/helpers/salaryFixture';
import { parseSalaryRule, planSpendDown } from '../lib/spendDownSalary';

vi.mock('../services/walletViewService', () => ({ loadWalletView: vi.fn() }));

const config = parseSalaryRule({ salary_rule: salaryRule });
const plan = planSpendDown({ year: 2028, portfolioEUR: 100000, kasaEUR: 0, config });

afterEach(() => { cleanup(); vi.resetAllMocks(); });

describe('Kâr Cüzdanı kasa kur etkisi', () => {
  it('kasa verisi yoksa kırık hata cümlesi göstermez', async () => {
    vi.mocked(loadWalletView).mockResolvedValue({
      salary: { spendDown: plan, salaryRule: config, entitlementEUR: 400, month: '2028-01', monthLabel: 'Ocak 2028',
        profitEUR: 0, inflationEUR: 0, realGainEUR: 0, carryInEUR: 0, withdrawableEUR: 0, salaryEUR: 400, startWealthEUR: 100000, endWealthEUR: 100000 },
      accrual: null, mtd: null, withdrawals: [], policy: { salaryStartMonth: '2027-04' }, ruleCfg: config, inflationAnnual: .03,
      kasaMoves: [], eurRates: [{ day: '2028-01-10', rate: 50 }], usdRates: [{ day: '2028-01-10', rate: 45 }], kasa: null,
    } as Awaited<ReturnType<typeof loadWalletView>>);
    render(<KarCuzdani holdings={salaryHoldings} />);
    fireEvent.click(await screen.findByRole('button', { name: /Kâr Cüzdanı/ }));
    expect(screen.queryByText(/Kasa kur etkisi okunamadı/)).toBeNull();
  });
});
