import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Holding } from '../lib/supabase';
import { HoldingRow } from './HoldingRow';
import { NBSP } from '../lib/moneyDisplay';

vi.mock('../services/priceService', async () => {
  const actual = await vi.importActual<typeof import('../services/priceService')>('../services/priceService');
  return { ...actual, getCachedUSDRate: async () => 35 };
});

vi.mock('../services/currencyService', async () => {
  const actual = await vi.importActual<typeof import('../services/currencyService')>('../services/currencyService');
  return { ...actual, getExchangeRate: async () => 1 };
});

const tryHolding: Holding = {
  id: 't1',
  symbol: 'TUPRS',
  asset_type: 'stock',
  purchase_price: 100,
  quantity: 10,
  current_price: 250.5,
  currency: 'TRY',
  created_at: '2026-01-01',
  updated_at: '2026-12-29',
};

describe('HoldingRow para birimi satırı', () => {
  it('TRY kâr tutarı ile ₺ aynı satırda kalır', () => {
    render(
      <table>
        <tbody>
          <HoldingRow holding={tryHolding} onEdit={() => {}} onDelete={() => {}} onTransactionComplete={() => {}} />
        </tbody>
      </table>,
    );
    const pnl = screen.getByText((_, el) => el?.textContent === `+1.505,00${NBSP}₺`);
    expect(pnl.className).toContain('whitespace-nowrap');
    expect(pnl.textContent).toContain(NBSP);
    expect(pnl.textContent).not.toMatch(/ \u20BA$/);
  });
});
