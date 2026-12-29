/** Tutarı ve para birimi simgesini aynı satırda tutar (₺ alta kaymasın). */
export const NBSP = '\u00A0';

export function moneyWithSymbol(amount: string, symbol: string): string {
  return `${amount}${NBSP}${symbol}`;
}
