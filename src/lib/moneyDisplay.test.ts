import { describe, expect, it } from 'vitest';
import { moneyWithSymbol, NBSP } from './moneyDisplay';

describe('moneyWithSymbol', () => {
  it('tutar ile ₺ arasına kırılmaz boşluk koyar', () => {
    expect(moneyWithSymbol('1.234,56', '₺')).toBe(`1.234,56${NBSP}₺`);
    expect(moneyWithSymbol('1.234,56', '₺')).not.toContain(' ₺');
  });
});
