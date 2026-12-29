import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { TransactionHistory } from './TransactionHistory';

vi.mock('../contexts/PortfolioContext', () => ({
  usePortfolio: () => ({
    holdings: [
      { id: 'v', symbol: 'VWCE', currency: 'EUR', price_notes: null },
      { id: 'j', symbol: 'JNJ', currency: 'USD', price_notes: null },
      { id: 'e', symbol: 'EURO', currency: 'TRY', price_notes: null },
    ],
  }),
}));

vi.mock('../services/transactionService', () => ({
  getAllTransactions: async () => ([
    { id: '1', holding_id: 'v', transaction_type: 'buy', quantity: 1.78, price: 171.1, total_amount: 304.5, fee: 0, currency: 'EUR', transaction_date: '2026-12-28T08:27:00Z', created_at: '2026-12-28T08:27:00Z' },
    { id: '2', holding_id: 'j', transaction_type: 'buy', quantity: 1, price: 259.13, total_amount: 259.13, fee: 0, currency: 'USD', transaction_date: '2026-12-20T08:27:00Z', created_at: '2026-12-20T08:27:00Z' },
    { id: '3', holding_id: 'e', transaction_type: 'sell', quantity: 90.63, price: 55.2, total_amount: 5003.07, fee: 0, currency: null, transaction_date: '2026-12-28T08:27:00Z', created_at: '2026-12-28T08:27:00Z' },
  ]),
}));

describe('Son İşlemler para birimi', () => {
  it('VWCE euro, JNJ dolar, EURO satırı lira gösterir', async () => {
    render(<TransactionHistory />);
    expect(await screen.findByText('Son İşlemler')).toBeInTheDocument();
    const text = document.body.textContent || '';
    expect(text).toMatch(/171,10 €/);
    expect(text).toMatch(/304,50 €/);
    expect(text).toMatch(/259,13 \$/);
    expect(text).toMatch(/55,20 ₺/);
    expect(text).not.toMatch(/171,10 ₺/);
  });
});
