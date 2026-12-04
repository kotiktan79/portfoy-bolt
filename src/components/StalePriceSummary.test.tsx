import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { StalePriceSummary } from './StalePriceSummary';
import { HoldingCard } from './HoldingCard';
import { HoldingRow } from './HoldingRow';
import { isHoldingPriceOld } from '../lib/freshness';
import type { Holding } from '../lib/supabase';
vi.mock('../services/priceService', async importOriginal => ({ ...await importOriginal<typeof import('../services/priceService')>(), getCachedUSDRate: async () => 45 }));
const h = (symbol: string, day: string, quantity = 1): Holding => ({ id: symbol, symbol, asset_type: 'stock', currency: 'EUR', quantity, purchase_price: 100, current_price: 100, created_at: '2026-01-01', updated_at: day });
afterEach(() => { cleanup(); vi.useRealTimers(); });
describe('7 günden eski açık pozisyon fiyatları', () => {
  it('7 gün sınırı, kapalı, negatif adet ve bilinmeyen tarih', () => {
    expect(isHoldingPriceOld(h('x', '2026-11-28'), '2026-12-05')).toBe(false);
    expect(isHoldingPriceOld(h('x', '2026-11-27'), '2026-12-05')).toBe(true);
    expect(isHoldingPriceOld(h('x', '2026-11-12', 0), '2026-12-05')).toBe(false);
    expect(isHoldingPriceOld(h('x', '2026-11-12', -1), '2026-12-05')).toBe(false);
    expect(isHoldingPriceOld(h('x', ''), '2026-12-05')).toBe(false);
    expect(isHoldingPriceOld(h('x', 'invalid'), '2026-12-05')).toBe(false);
    expect(isHoldingPriceOld(h('x', '2026-12-06'), '2026-12-05')).toBe(false);
  });
  it('manuel fiyatın giriş günü genel güncellemeden önce gelir', () => {
    expect(isHoldingPriceOld({ ...h('x', '2026-12-05'), manual_price: true, manual_price_updated_at: '2026-11-12' }, '2026-12-05')).toBe(true);
  });
  it('ana sayfa yalnız açık eski fiyatları sayar', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    render(<StalePriceSummary holdings={[h('REVOLUT-ROBO', '2026-11-12'), h('TR-EUROBOND-2Y', '2026-11-20'), h('US900123CL22', '2026-11-20'), h('closed', '2026-11-12', 0), h('fresh', '2026-12-05')]} />);
    expect(screen.getByRole('status')).toHaveTextContent('3 pozisyonun fiyatı 7 günden eski.');
  });
  it('eski fiyat yoksa özet göstermez', () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    render(<StalePriceSummary holdings={[h('fresh', '2026-12-05'), h('closed', '2026-11-12', 0)]} />);
    expect(screen.queryByRole('status')).toBeNull();
  });
  it.each(['card', 'row'] as const)('%s tarihli rozeti gösterir; kapalıda göstermez', mode => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    const props = { holding: h('REVOLUT-ROBO', '2026-11-12'), onEdit: vi.fn(), onDelete: vi.fn(), onTransactionComplete: vi.fn() };
    const view = (holding: Holding) => mode === 'card' ? <HoldingCard {...props} holding={holding} /> : <table><tbody><HoldingRow {...props} holding={holding} /></tbody></table>;
    const { rerender } = render(view(props.holding));
    expect(screen.getByText('Fiyat eski: 12.11')).toBeInTheDocument();
    rerender(view({ ...props.holding, quantity: 0 }));
    expect(screen.queryByText(/Fiyat eski/)).toBeNull();
    rerender(view({ ...props.holding, updated_at: '2026-11-28' }));
    expect(screen.queryByText(/Fiyat eski/)).toBeNull();
  });
});
