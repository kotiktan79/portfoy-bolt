import { describe, expect, it } from 'vitest';
import { formatLiveTickerUpdate } from './liveTicker';

describe('canlı fiyat şeridi para birimi', () => {
  it('EUR holding için € kullanır, ₺ basmaz', () => {
    const text = formatLiveTickerUpdate('ASML', 1306, 'REST API', { symbol: 'ASML', currency: 'EUR' });
    expect(text).toContain('ASML:');
    expect(text).toContain('€');
    expect(text).not.toContain('₺');
    expect(text).toMatch(/1\.306,00/);
  });

  it('USD holding için $ kullanır', () => {
    const text = formatLiveTickerUpdate('JNJ', 259.13, 'REST API', { symbol: 'JNJ', currency: 'USD' });
    expect(text).toContain('$');
    expect(text).not.toContain('₺');
  });

  it('TRY holding için ₺ kullanır', () => {
    const text = formatLiveTickerUpdate('TUPRS', 180.5, 'Yahoo Finance', { symbol: 'TUPRS', currency: 'TRY' });
    expect(text).toContain('₺');
  });

  it('para birimi boş ASML kaydını EUR sayar', () => {
    const text = formatLiveTickerUpdate('ASML', 1306, 'REST API', { symbol: 'ASML', currency: '' });
    expect(text).toContain('€');
    expect(text).not.toContain('₺');
  });
});
