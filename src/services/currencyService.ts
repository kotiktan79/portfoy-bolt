import { supabase } from '../lib/supabase';
import { API_URLS } from '../config';
import { resolveTryRate } from '../../api/lib/fxQuote';

export interface ExchangeRate {
  from: string;
  to: string;
  rate: number;
  timestamp: Date;
}

const rateCache = new Map<string, { rate: number; timestamp: number }>();
const CACHE_DURATION = 60 * 60 * 1000;

// Approximate last-resort rates vs TRY, used ONLY when both the DB and the live
// API have no value. Deliberately coarse, but prevents the catastrophic 1.0
// fallback that would treat e.g. 200,000 RUB as 200,000 TRY. Cross rates are
// derived through TRY. Not cached, so a real rate is used as soon as it returns.
const FALLBACK_TRY: Record<string, number> = {
  USD: 45, USDC: 45, USDT: 45, EUR: 53, GBP: 62, CHF: 58, RON: 10, RUB: 0.63,
};

function fallbackRate(from: string, to: string): number | null {
  const f = from.toUpperCase();
  const t = to.toUpperCase();
  if (f === t) return 1;
  if (t === 'TRY' && FALLBACK_TRY[f]) return FALLBACK_TRY[f];
  if (f === 'TRY' && FALLBACK_TRY[t]) return 1 / FALLBACK_TRY[t];
  if (FALLBACK_TRY[f] && FALLBACK_TRY[t]) return FALLBACK_TRY[f] / FALLBACK_TRY[t];
  return null;
}

export async function getExchangeRate(from: string, to: string): Promise<number> {
  if (from === to) return 1;

  const cacheKey = `${from}-${to}`;
  const cached = rateCache.get(cacheKey);

  if (cached && Date.now() - cached.timestamp < CACHE_DURATION) {
    return cached.rate;
  }

  try {
    const { data, error } = await supabase
      .from('exchange_rates')
      .select('rate')
      .eq('from_currency', from)
      .eq('to_currency', to)
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) throw error;

    if (data) {
      rateCache.set(cacheKey, { rate: data.rate, timestamp: Date.now() });
      return data.rate;
    }

    const fetchedRate = await fetchExchangeRateFromAPI(from, to);
    const tryPair = to.toUpperCase() === 'TRY' && from.toUpperCase() !== 'TRY';
    const rate = tryPair ? await fetchCrossCheckedTry(from, fetchedRate) : fetchedRate;
    if (rate) {
      await saveExchangeRate(from, to, rate);
      rateCache.set(cacheKey, { rate, timestamp: Date.now() });
      return rate;
    }

    const fb = fallbackRate(from, to);
    if (fb !== null) {
      console.warn(`[FX] No rate for ${from}→${to} — using approximate fallback ${fb} (not cached)`);
      return fb;
    }
    console.error(`[FX] No rate and no fallback for ${from}→${to} — returning 0 (excluded from totals, never treated 1:1)`);
    return 0;
  } catch (error) {
    const fb = fallbackRate(from, to);
    if (fb !== null) {
      console.warn(`[FX] Error fetching ${from}→${to}:`, error, `— using approximate fallback ${fb}`);
      return fb;
    }
    console.error(`[FX] Error fetching ${from}→${to}:`, error, '— returning 0 (excluded, never 1:1)');
    return 0;
  }
}

async function fetchExchangeRateFromAPI(from: string, to: string): Promise<number | null> {
  try {
    const response = await fetch(
      `${API_URLS.EXCHANGE_RATE}/${from}`,
      { signal: AbortSignal.timeout(5000) }
    );

    if (!response.ok) {
      console.warn(`Exchange rate API returned status ${response.status}`);
      return null;
    }

    const data = await response.json();

    if (!data || typeof data !== 'object') {
      console.warn('Invalid response format from exchange rate API');
      return null;
    }

    if (data.rates && typeof data.rates[to] === 'number') {
      return data.rates[to];
    }

    console.warn(`Rate not found for ${from}/${to} in API response`);
    return null;
  } catch (error) {
    if (error instanceof Error) {
      console.error(`Error fetching exchange rate from API: ${error.message}`);
    } else {
      console.error('Error fetching exchange rate from API:', error);
    }
    return null;
  }
}

async function loadRecentTry(from: string): Promise<{ rate: number; recordedAt: string }[]> {
  try {
    const { data, error } = await supabase
      .from('exchange_rates')
      .select('rate, recorded_at')
      .eq('from_currency', from.toUpperCase())
      .eq('to_currency', 'TRY')
      .order('recorded_at', { ascending: false })
      .limit(12);
    if (error || !data) return [];
    return data.map(r => ({ rate: Number(r.rate), recordedAt: String(r.recorded_at) }));
  } catch {
    return [];
  }
}

// Saatlik yazıcı da aynı takılı birincil kaynağı basıyordu (13 Ekim: 36 satır 55.11).
// Önce sunucu çapraz kontrolü (Yahoo); o yoksa Frankfurter. source yine 'api'.
async function fetchCrossCheckedTry(from: string, primary: number | null): Promise<number | null> {
  try {
    const res = await fetch(`/api/price-proxy?type=fx&from=${encodeURIComponent(from.toUpperCase())}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (res.ok) {
      const body = await res.json();
      const rate = Number(body?.data?.rate);
      if (body?.success && Number.isFinite(rate) && rate > 0) {
        if (body.data.note) console.warn(`[FX] ${body.data.note}`);
        return rate;
      }
    }
  } catch { /* proxy yoksa tarayıcıdan yedek */ }

  const decision = await resolveTryRate(from, await loadRecentTry(from), {
    allowYahoo: false,
    allowEcb: false,
    primary,
  });
  if (decision.log) console.warn(`[FX] ${decision.log}`);
  return decision.rate;
}

async function saveExchangeRate(from: string, to: string, rate: number): Promise<void> {
  try {
    await supabase.from('exchange_rates').insert([
      {
        from_currency: from,
        to_currency: to,
        rate,
        recorded_at: new Date().toISOString(),
        source: 'api',
      },
    ]);
  } catch (error) {
    console.error('Error saving exchange rate:', error);
  }
}

export async function convertAmount(
  amount: number,
  fromCurrency: string,
  toCurrency: string
): Promise<number> {
  if (fromCurrency === toCurrency) return amount;

  const rate = await getExchangeRate(fromCurrency, toCurrency);
  return amount * rate;
}

// Ekran getExchangeRate ile son kayıtlı kuru okur. Arka plan yalnız USD ve EUR'u
// TRY'ye karşı, en fazla saatte bir tazeler. GBP/CHF/RON/RUB ve diğer çiftler
// tabloda durur; günlük snapshot onları yazar, eksik çift ilk okumada tek tek çekilir.
const FX_REFRESH_MS = 60 * 60 * 1000;
const FX_REFRESH_PAIRS = [
  ['USD', 'TRY'],
  ['EUR', 'TRY'],
] as const;

async function storedRateAgeMs(from: string, to: string): Promise<number | null> {
  try {
    const { data, error } = await supabase
      .from('exchange_rates')
      .select('recorded_at')
      .eq('from_currency', from)
      .eq('to_currency', to)
      .order('recorded_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error || !data?.recorded_at) return null;
    const age = Date.now() - new Date(String(data.recorded_at)).getTime();
    return Number.isFinite(age) ? age : null;
  } catch {
    return null;
  }
}

let fxRefresh: Promise<void> | null = null;

export function updateExchangeRates(): Promise<void> {
  if (fxRefresh) return fxRefresh;
  fxRefresh = refreshUsdEurTry().finally(() => { fxRefresh = null; });
  return fxRefresh;
}

async function refreshUsdEurTry(): Promise<void> {
  const rates: Array<{ from: string; to: string; rate: number }> = [];
  for (const [from, to] of FX_REFRESH_PAIRS) {
    const age = await storedRateAgeMs(from, to);
    if (age != null && age >= 0 && age < FX_REFRESH_MS) continue;
    let rate = await fetchExchangeRateFromAPI(from, to);
    if (to === 'TRY') rate = await fetchCrossCheckedTry(from, rate);
    if (rate) rates.push({ from, to, rate });
  }
  if (rates.length === 0) return;
  try {
    await supabase.from('exchange_rates').insert(
      rates.map((r) => ({
        from_currency: r.from,
        to_currency: r.to,
        rate: r.rate,
        recorded_at: new Date().toISOString(),
        source: 'api',
      }))
    );
  } catch (error) {
    console.error('Error updating exchange rates:', error);
  }
}

export async function convertToTRY(amount: number, currency: string): Promise<number> {
  if (currency === 'TRY') return amount;
  const rate = await getExchangeRate(currency, 'TRY');
  return amount * (rate || 1);
}

export function getCurrencySymbol(currency: string): string {
  const symbols: Record<string, string> = {
    TRY: '₺',
    USD: '$',
    EUR: '€',
    GBP: '£',
    JPY: '¥',
    CNY: '¥',
    CHF: 'Fr',
    RON: 'Lei',
    RUB: '₽',
  };

  return symbols[currency] || currency;
}

export function formatCurrencyAmount(amount: number, currency: string): string {
  const symbol = getCurrencySymbol(currency);
  const formatted = new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);

  if (currency === 'TRY') {
    return `${formatted} ${symbol}`;
  }

  return `${symbol}${formatted}`;
}

export function detectCurrency(symbol: string, assetType: string): string {
  const upperSymbol = symbol.toUpperCase();

  if (assetType === 'crypto') {
    return 'USD';
  }

  if (assetType === 'currency') {
    if (upperSymbol.includes('USD') || upperSymbol === 'DOLLAR') return 'USD';
    if (upperSymbol.includes('EUR') || upperSymbol === 'EURO') return 'EUR';
    if (upperSymbol.includes('GBP') || upperSymbol === 'POUND') return 'GBP';
    if (upperSymbol.includes('TRY') || upperSymbol === 'LIRA') return 'TRY';
    return 'USD';
  }

  if (assetType === 'commodity') {
    if (upperSymbol.includes('GOLD') || upperSymbol.includes('ALTIN')) return 'TRY';
    if (upperSymbol.includes('SILVER') || upperSymbol.includes('GUMUS')) return 'USD';
    if (upperSymbol.includes('BRENT') || upperSymbol.includes('OIL')) return 'USD';
    return 'USD';
  }

  if (assetType === 'eurobond') {
    if (upperSymbol.includes('USD')) return 'USD';
    if (upperSymbol.includes('EUR')) return 'EUR';
    return 'USD';
  }

  if (assetType === 'stock') {
    // Known non-TRY tickers; everything else (incl. BIST 4-5 letter tickers) is
    // TRY-denominated. Previously ALL stocks defaulted to TRY, so a USD-priced US
    // stock (added without an explicit currency) was undervalued ~45×.
    const KNOWN_EUR = ['ASML', 'V3YL'];
    const KNOWN_US = ['JNJ', 'AAPL', 'MSFT', 'GOOGL', 'NVDA', 'AMZN', 'META', 'TSLA', 'KO', 'PEP', 'PG', 'WMT', 'JPM', 'V', 'MCD', 'O', 'SCHD', 'VYM', 'VIG', 'HDV'];
    if (KNOWN_EUR.includes(upperSymbol)) return 'EUR';
    if (KNOWN_US.includes(upperSymbol)) return 'USD';
    return 'TRY';
  }

  return 'TRY';
}

export async function calculatePnLWithCurrency(
  purchasePrice: number,
  purchaseCurrency: string,
  currentPrice: number,
  currentCurrency: string,
  quantity: number,
  displayCurrency: string = 'TRY'
): Promise<{
  investedAmount: number;
  currentValue: number;
  pnl: number;
  pnlPercent: number;
  currency: string;
}> {
  const investedInPurchaseCurrency = purchasePrice * quantity;
  const investedInDisplayCurrency = await convertAmount(
    investedInPurchaseCurrency,
    purchaseCurrency,
    displayCurrency
  );

  const currentInCurrentCurrency = currentPrice * quantity;
  const currentInDisplayCurrency = await convertAmount(
    currentInCurrentCurrency,
    currentCurrency,
    displayCurrency
  );

  const pnl = currentInDisplayCurrency - investedInDisplayCurrency;
  const pnlPercent = investedInDisplayCurrency > 0
    ? (pnl / investedInDisplayCurrency) * 100
    : 0;

  return {
    investedAmount: investedInDisplayCurrency,
    currentValue: currentInDisplayCurrency,
    pnl,
    pnlPercent,
    currency: displayCurrency,
  };
}

export async function normalizeToBaseCurrency(
  holdings: any[],
  baseCurrency: string = 'TRY'
): Promise<any[]> {
  const normalized = [];

  for (const holding of holdings) {
    const currency = holding.currency || detectCurrency(holding.symbol, holding.asset_type);

    const pnlData = await calculatePnLWithCurrency(
      holding.purchase_price,
      currency,
      holding.current_price,
      currency,
      holding.quantity,
      baseCurrency
    );

    normalized.push({
      ...holding,
      currency,
      normalized_invested: pnlData.investedAmount,
      normalized_current: pnlData.currentValue,
      normalized_pnl: pnlData.pnl,
      normalized_pnl_percent: pnlData.pnlPercent,
      display_currency: baseCurrency,
    });
  }

  return normalized;
}

let exchangeRateInterval: ReturnType<typeof setInterval> | null = null;

export function startExchangeRateUpdates(): void {
  if (exchangeRateInterval) return;

  void updateExchangeRates().catch((error) => {
    console.error('Exchange rate update failed:', error);
  });

  exchangeRateInterval = setInterval(() => {
    void updateExchangeRates().catch((error) => {
      console.error('Exchange rate update failed:', error);
    });
  }, FX_REFRESH_MS);
}

export function stopExchangeRateUpdates(): void {
  if (exchangeRateInterval) {
    clearInterval(exchangeRateInterval);
    exchangeRateInterval = null;
  }
}
