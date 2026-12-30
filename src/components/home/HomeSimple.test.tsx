import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HomeBalance } from './HomeBalance';
import { HomeOfficialMonth } from './HomeOfficialMonth';
import { HomeAdvice } from './HomeAdvice';
import { HomeTodayChange } from './HomeTodayChange';
import type { DailyReport } from '../../services/reportService';
import { salaryHoldings } from '../../test/helpers/salaryFixture';

const report = { report_date: '2028-01-10', pnl_eur_mtd: 1234.56, wealth_eur: 100000 } as DailyReport;

describe('sade ana sayfa', () => {
  it('yüklenirken rakam göstermez', () => {
    render(<MemoryRouter><><HomeBalance holdings={salaryHoldings} totalCashValue={800000} report={report} loading /><HomeTodayChange holdings={salaryHoldings} loading /><HomeOfficialMonth report={report} loading /><HomeAdvice holdings={salaryHoldings} loading /></></MemoryRouter>);
    expect(screen.getByLabelText('Toplam varlık EUR')).toHaveTextContent('—');
    expect(screen.getByLabelText('Toplam varlık TL')).toHaveTextContent('—');
    expect(screen.getByLabelText('Bugünkü değişim')).toHaveTextContent('—');
    expect(screen.getByLabelText('Resmi aylık kâr')).toHaveTextContent('—');
    expect(screen.getByLabelText('Bugün ne yapmalıyım')).toHaveTextContent('—');
  });

  it('boş portföyde mevcut tut metnini kullanır', () => {
    render(<HomeAdvice holdings={[]} />);
    expect(screen.getByText('Bugün yapılacak bir şey yok, tut')).toBeInTheDocument();
  });
});
