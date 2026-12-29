import { displayCurrency } from './holdingPnl';
import { moneyWithSymbol } from './moneyDisplay';
import { getCurrencySymbol } from '../services/currencyService';
import { formatCurrency } from '../services/priceService';

/** Alt durum çubuğu: her holding kendi para birimiyle (EUR €, USD $, TRY ₺). */
export function formatLiveTickerUpdate(
  symbol: string,
  price: number,
  source: string,
  holding?: { symbol?: string | null; currency?: string | null } | null,
): string {
  const ccy = displayCurrency({ symbol, currency: holding?.currency });
  const mark = getCurrencySymbol(ccy);
  return `${symbol}: ${moneyWithSymbol(formatCurrency(price), mark)} (${source})`;
}
