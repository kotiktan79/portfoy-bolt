import { AssetType } from '../lib/supabase';
import { getCachedPrice, setCachedPrice } from './persistentCache';
import { trackAPICall, shouldUseService } from './priceMonitor';
import { API_URLS } from '../config';

interface PriceData {
  [symbol: string]: number;
}

export interface PriceUpdate {
  symbol: string;
  price: number;
  timestamp: number;
  source: string;
}

export type ConnectionStatus = 'connected' | 'disconnected' | 'connecting' | 'error';

const BINANCE_API = API_URLS.BINANCE_REST;
const BINANCE_WS = API_URLS.BINANCE_WS;

interface RateLimitInfo {
  requests: number[];
  limit: number;
  window: number;
}

const rateLimits: { [key: string]: RateLimitInfo } = {
  'binance': { requests: [], limit: 50, window: 60000 },
  'exchangerate': { requests: [], limit: 100, window: 3600000 },
  'proxy': { requests: [], limit: 200, window: 60000 },
};

function canMakeRequest(service: string): boolean {
  const limit = rateLimits[service];
  if (!limit) return true;

  const now = Date.now();
  limit.requests = limit.requests.filter(time => now - time < limit.window && now - time >= 0);

  if (limit.requests.length >= limit.limit) {
    return false;
  }

  limit.requests.push(now);
  return true;
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit = {},
  timeoutMs: number = 8000
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(new DOMException('Request timed out', 'TimeoutError')), timeoutMs);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    return response;
  } catch (error) {
    clearTimeout(timeoutId);
    if (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
      throw new Error(`Request timed out after ${timeoutMs}ms`);
    }
    throw error;
  }
}

async function waitForRateLimit(service: string): Promise<void> {
  const limit = rateLimits[service];
  if (!limit) return;

  const now = Date.now();
  const oldestRequest = limit.requests[0];
  if (oldestRequest) {
    const waitTime = limit.window - (now - oldestRequest);
    if (waitTime > 0 && waitTime < 10000) {
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }
  }
}

async function retryFetch<T>(
  fetchFn: () => Promise<T>,
  retries: number = 2,
  delay: number = 1000
): Promise<T | null> {
  for (let i = 0; i <= retries; i++) {
    try {
      return await fetchFn();
    } catch {
      if (i === retries) return null;
      const waitTime = delay * Math.pow(2, i) * (0.5 + Math.random() * 0.5);
      await new Promise(resolve => setTimeout(resolve, waitTime));
    }
  }
  return null;
}

const CRYPTO_SYMBOLS: { [key: string]: string } = {
  'BTC': 'BTCUSDT',
  'ETH': 'ETHUSDT',
  'SOL': 'SOLUSDT',
  'XRP': 'XRPUSDT',
  'LINK': 'LINKUSDT',
  'ADA': 'ADAUSDT',
  'AVAX': 'AVAXUSDT',
  'DOT': 'DOTUSDT',
  'MATIC': 'MATICUSDT',
  'BNB': 'BNBUSDT',
  'DOGE': 'DOGEUSDT',
  'FF': 'FFUSDT',
};

const EURONEXT_STOCKS: { [key: string]: string } = {
  'ASML': 'ASML.AS',
  'LVMH': 'MC.PA',
  'SAP': 'SAP.DE',
  'TTE': 'TTE.PA',
  'OR': 'OR.PA',
  'SAN': 'SAN.PA',
  'AIR': 'AIR.PA',
  'SU': 'SU.PA',
  'NOKIA': 'NOKIA.HE',
  'BMW': 'BMW.DE',
  'SIEMENS': 'SIE.DE',
  'ADYEN': 'ADYEN.AS',
  'PROSUS': 'PRX.AS',
  'V3YL': 'V3YL.DE',   // Vanguard ESG North America All Cap, EUR-quoted Xetra
  'VWCE': 'VWCE.DE',   // Vanguard FTSE All-World (Acc), ISIN IE00BK5BQT80, EUR Xetra
};

const US_STOCKS: Record<string, string> = {
  'AAPL': 'AAPL',
  'MSFT': 'MSFT',
  'GOOGL': 'GOOGL',
  'AMZN': 'AMZN',
  'NVDA': 'NVDA',
  'TSLA': 'TSLA',
  'META': 'META',
  'NFLX': 'NFLX',
  'AMD': 'AMD',
  'INTC': 'INTC',
  'CRM': 'CRM',
  'ORCL': 'ORCL',
  'PYPL': 'PYPL',
  'DIS': 'DIS',
  'NKE': 'NKE',
  'KO': 'KO',
  'PEP': 'PEP',
  'JNJ': 'JNJ',
  'V': 'V',
  'MA': 'MA',
  'JPM': 'JPM',
  'BAC': 'BAC',
  'WMT': 'WMT',
  'PG': 'PG',
  'NOVO': 'NOVO-B.CO',
  'PLTR': 'PLTR',
  'COIN': 'COIN',
  'MSTR': 'MSTR',
};

// Fallback fiyatlar — statik el-yazması liste DEĞİL, DB'deki son bilinen
// fiyatlarla beslenir (seedFallbackPrices, PortfolioContext holdings yükleyince
// çağırır). API'ler erişilemezken EKRAN için kullanılır; isFallbackPrice
// guard'ı sayesinde asla DB'ye geri yazılmaz.
// (Tarihçe: eski sabit liste çürümüştü — USD 38.50 kalmış, gerçek 46.71 iken
// 2026-07-02'de DB'ye yazılıp portföyü ₺279K eksik gösterdi.)
// 2026-10-03: 'USD': DEFAULT_USD_TRY_RATE buradan KALDIRILDI. O sabit 46,70'te çürümüştü
// (gerçek 49,13) ve havuz DB'den tohumlanmadan önce kullanılırsa %5 sapmalı kur üretiyordu.
// TRY=1,00 bir olgu, kalıyor; geri kalan her kur yalnız seedFallbackPrices() ile DB'den gelir.
const FALLBACK_PRICES: PriceData = {
  'TRY': 1.00,
};

// DB'deki son gerçek fiyatları fallback havuzuna aktar (symbol → current_price).
export function seedFallbackPrices(prices: Record<string, number>) {
  for (const [symbol, price] of Object.entries(prices)) {
    if (isFinite(price) && price > 0) FALLBACK_PRICES[symbol] = price;
  }
  // Holdings 'EURO' sembolünü kullanır, kod yer yer 'EUR' arar — iki yönlü alias
  if (FALLBACK_PRICES['EURO'] && !FALLBACK_PRICES['EUR']) FALLBACK_PRICES['EUR'] = FALLBACK_PRICES['EURO'];
  if (FALLBACK_PRICES['EUR'] && !FALLBACK_PRICES['EURO']) FALLBACK_PRICES['EURO'] = FALLBACK_PRICES['EUR'];
}

/** Havuzdaki son GERÇEK fiyat/kur (DB'den tohumlanır). Bilinmiyorsa null — sabit uydurulmaz. */
export function getLastKnownPrice(symbol: string): number | null {
  const v = FALLBACK_PRICES[symbol];
  return v != null && isFinite(v) && v > 0 ? v : null;
}

// Fiyat fallback havuzundaki değerle birebir aynıysa fallback say — bunlar
// ekran içindir, DB'ye persist edilmez (eski gerçek fiyat korunur).
export function isFallbackPrice(symbol: string, price: number): boolean {
  if (priceCache[symbol]?.source === 'fallback' && priceCache[symbol].price === price) return true;
  return FALLBACK_PRICES[symbol] !== undefined && price === FALLBACK_PRICES[symbol];
}

const CACHE_DURATIONS: Record<string, number> = {
  'stock': 30000,
  'crypto': 30000,
  'commodity': 60000,
  'currency': 300000,
  'fund': 300000,
  'eurobond': 300000,
  'other': 60000,
};

const priceCache: { [key: string]: { price: number; timestamp: number; source: string } } = {};
const refreshFailed = new Set<string>();

/** Son canlı kotasyon alınamadıysa true — eski fiyat sessizce taze sayılmaz. */
export function isPriceRefreshFailed(symbol: string): boolean {
  return refreshFailed.has(symbol);
}

export function resetPriceServiceForTests() {
  for (const key of Object.keys(priceCache)) delete priceCache[key];
  refreshFailed.clear();
  usdTryRateCache = null;
  eurTryRateCache = null;
  usdTryLive = false;
  eurTryLive = false;
}

let usdTryRateCache: { rate: number; timestamp: number } | null = null;
const USD_RATE_CACHE_MS = 60000;
/** Son USD/TRY okuması canlı kaynaktan geldiyse true; havuz yedeği false. */
let usdTryLive = false;

let eurTryRateCache: { rate: number; timestamp: number } | null = null;
const EUR_RATE_CACHE_MS = 60000;
/** Son EUR/TRY okuması canlı kaynaktan geldiyse true; havuz yedeği false. */
let eurTryLive = false;

function markRefreshOk(symbol: string) {
  refreshFailed.delete(symbol);
}

function markRefreshFailed(symbol: string) {
  refreshFailed.add(symbol);
}

export async function fetchUSDTRYRate(): Promise<number | null> {
  if (usdTryRateCache && Date.now() - usdTryRateCache.timestamp < USD_RATE_CACHE_MS) {
    usdTryLive = true;
    return usdTryRateCache.rate;
  }

  // Vercel proxy üzerinden (CORS bypass)
  try {
    const r = await fetchWithTimeout('/api/price-proxy?type=usd', {}, 8000);
    if (r.ok) {
      const d = await r.json();
      if (d.success && d.data?.rate) {
        usdTryRateCache = { rate: d.data.rate, timestamp: Date.now() };
        usdTryLive = true;
        return d.data.rate;
      }
    }
  } catch { /* fallback */ }
  return await fetchUSDTRYFromAlternative();
}

async function fetchUSDTRYFromAlternative(): Promise<number | null> {
  if (!canMakeRequest('exchangerate')) await waitForRateLimit('exchangerate');

  const result = await retryFetch(async () => {
    const response = await fetchWithTimeout(`${API_URLS.OPEN_ER_API}/USD`, {}, 5000);
    if (!response.ok) throw new Error('Alternative API failed');
    return response.json();
  }, 2, 500);

  if (result?.rates?.TRY) {
    usdTryRateCache = { rate: result.rates.TRY, timestamp: Date.now() };
    usdTryLive = true;
    return result.rates.TRY;
  }

  // Buraya düşmek "kur BİLİNMİYOR" demektir. Havuzdaki değer DB'den gelen son GERÇEK kurdur;
  // o da yoksa null — sabit sayı uydurulmaz (bkz. feedback_portfoy_no_hardcoded_fx_fallback).
  usdTryLive = false;
  return FALLBACK_PRICES['USD'] ?? null;
}

export async function fetchEURTRYRate(): Promise<number | null> {
  if (eurTryRateCache && Date.now() - eurTryRateCache.timestamp < EUR_RATE_CACHE_MS) {
    eurTryLive = true;
    return eurTryRateCache.rate;
  }

  // Vercel proxy üzerinden (CORS bypass)
  try {
    const r = await fetchWithTimeout('/api/price-proxy?type=eur', {}, 8000);
    if (r.ok) {
      const d = await r.json();
      if (d.success && d.data?.rate) {
        eurTryRateCache = { rate: d.data.rate, timestamp: Date.now() };
        eurTryLive = true;
        return d.data.rate;
      }
    }
  } catch { /* fallback */ }

  if (!canMakeRequest('exchangerate')) await waitForRateLimit('exchangerate');

  const result = await retryFetch(async () => {
    const response = await fetchWithTimeout(`${API_URLS.OPEN_ER_API}/EUR`, {}, 5000);
    if (!response.ok) throw new Error('Alternative API failed');
    return response.json();
  }, 2, 500);

  if (result?.rates?.TRY) {
    eurTryRateCache = { rate: result.rates.TRY, timestamp: Date.now() };
    eurTryLive = true;
    return result.rates.TRY;
  }

  // 2026-09-24: buraya düşmek "kur bilinmiyor" demektir. Dönen değer FALLBACK_PRICES'tan gelir ve
  // isFallbackPrice() onu yakalayıp DB'ye yazılmasını engeller (ekranda görünür, kalıcı olmaz).
  // 2026-10-03: ...o da yoksa null. Eski `DEFAULT_USD_TRY_RATE * 1.08` hem çürük hem de yanlış
  // çapraz: 46,70×1,08 = 50,44, gerçek EUR/TRY 55,31 — %9 sapma.
  eurTryLive = false;
  return FALLBACK_PRICES['EURO'] ?? null;
}

export async function fetchCryptoPrice(symbol: string): Promise<number | null> {
  // Doğrudan Binance — Edge Function'a gerek yok
  return await fetchCryptoFromBinance(symbol);
}

async function fetchCryptoFromBinance(symbol: string): Promise<number | null> {
  const binanceSymbol = CRYPTO_SYMBOLS[symbol];
  if (!binanceSymbol) return null;

  if (!canMakeRequest('binance')) await waitForRateLimit('binance');

  if (!shouldUseService('binance')) {
    return null;
  }

  try {
    const result = await trackAPICall('binance', async () => {
      const response = await fetchWithTimeout(
        `${BINANCE_API}?symbol=${binanceSymbol}`,
        {},
        5000
      );
      if (!response.ok) throw new Error('Binance API failed');
      return response.json();
    });

    const priceUSD = parseFloat(result.price);
    if (!priceUSD || isNaN(priceUSD)) return null;

    const usdTryRate = await fetchUSDTRYRate();
    if (usdTryRate == null) return null;   // kur bilinmiyorsa TL fiyat uydurulmaz
    return priceUSD * usdTryRate;
  } catch {
    return null;
  }
}

// 2026-10-03: KAYNAK DÜŞERSE null. Eskiden burada "ons = $3300" sabiti vardı; iki kaynak da
// cevap vermediği gün (3300/31,1035)×49,1349 = 5.213,08 TL/gram yazdı — gerçek 6.579,57'ydi.
// Ekranda altın bir günde −%20,8, portföy −€3.687 göründü. Sabit yedek fiyat YASAK: null dönünce
// çağıran taraf FALLBACK_PRICES'a (DB'deki son GERÇEK fiyat) düşer — bayat ama uydurma değil.
export async function fetchGoldPrice(): Promise<number | null> {
  // Vercel proxy üzerinden (CORS bypass)
  try {
    const r = await fetchWithTimeout('/api/price-proxy?type=gold', {}, 8000);
    if (r.ok) {
      const d = await r.json();
      if (d.success && d.data?.pricePerGramTRY) return d.data.pricePerGramTRY;
    }
  } catch { /* alternatif kaynak denenir */ }
  const usdTryRate = await fetchUSDTRYRate();
  if (usdTryRate == null) return null;   // kur bilinmiyorsa ons→TL çevrimi yapılmaz
  return await fetchGoldFromAlternative(usdTryRate);
}

async function fetchGoldFromAlternative(usdTryRate: number): Promise<number | null> {
  try {
    const response = await fetchWithTimeout(`${API_URLS.METALS_API}/gold`, {}, 5000);
    if (!response.ok) throw new Error('Metals.live failed');

    const data = await response.json();
    const goldPricePerOunce = data[0]?.price || data.price;
    if (!goldPricePerOunce) throw new Error('No gold data');

    return (goldPricePerOunce / 31.1035) * usdTryRate;
  } catch {
    return null;
  }
}

export async function fetchSilverPrice(): Promise<number | null> {
  // Vercel proxy üzerinden (CORS bypass)
  try {
    const r = await fetchWithTimeout('/api/price-proxy?type=silver', {}, 8000);
    if (r.ok) {
      const d = await r.json();
      if (d.success && d.data?.pricePerGramTRY) return d.data.pricePerGramTRY;
    }
  } catch { /* fallback */ }
  const usdTryRate = await fetchUSDTRYRate();
  if (usdTryRate == null) return null;
  return await fetchSilverFromAlternative(usdTryRate);
}

async function fetchSilverFromAlternative(usdTryRate: number): Promise<number | null> {
  try {
    const response = await fetchWithTimeout(`${API_URLS.METALS_API}/silver`, {}, 5000);
    if (!response.ok) throw new Error('Metals.live silver failed');

    const data = await response.json();
    const silverPricePerOunce = data[0]?.price || data.price;
    if (!silverPricePerOunce) throw new Error('No silver data');

    return (silverPricePerOunce / 31.1035) * usdTryRate;
  } catch {
    return null;   // altınla aynı gerekçe: sabit yedek ons fiyatı YASAK
  }
}

// Avrupa hissesinin ham EUR fiyatı (TL'ye çevirmez).
// Kontrat: holding.current_price = holding.currency cinsinden. Çağıran taraf
// TL'ye çevirmek isterse holdingValueTRY/holdingCostTRY kullanır.
export async function fetchEuropeanStockPrice(symbol: string): Promise<number | null> {
  if (!EURONEXT_STOCKS[symbol]) return null;
  try {
    const r = await fetchWithTimeout(`/api/price-proxy?type=european&symbols=${symbol}`, {}, 8000);
    if (r.ok) {
      const d = await r.json();
      if (d.success && d.data?.[symbol]?.price) {
        return d.data[symbol].price; // EUR ham
      }
    }
  } catch { /* fall through */ }
  return null;
}

export function isUsQuotedStock(symbol: string, currency?: string | null): boolean {
  if (US_STOCKS[symbol]) return true;
  return String(currency || '').toUpperCase() === 'USD';
}

// ABD hissesinin ham USD fiyatı (TL'ye çevirmez). Tarayıcı Yahoo'yu CORS yüzünden
// çağıramaz; sunucu proxy'si type=us kullanır (type=bist JNJ.IS arar, boş döner).
async function fetchUSStockPrice(symbol: string): Promise<number | null> {
  const ticker = US_STOCKS[symbol] || symbol;
  try {
    const r = await fetchWithTimeout(`/api/price-proxy?type=us&symbols=${encodeURIComponent(ticker)}`, {}, 8000);
    if (r.ok) {
      const d = await r.json();
      const row = d.data?.[ticker] ?? d.data?.[symbol];
      if (d.success && row?.price) return row.price;
    }
  } catch { /* proxy yoksa null — eski fiyat fallback olarak kalır */ }
  return null;
}

export async function fetchBISTPrice(symbol: string): Promise<number | null> {
  // Vercel proxy üzerinden (CORS bypass)
  try {
    const response = await fetchWithTimeout(`/api/price-proxy?type=bist&symbols=${symbol}`, {}, 8000);
    if (response.ok) {
      const data = await response.json();
      if (data.success && data.data?.[symbol]?.price) {
        return data.data[symbol].price;
      }
    }
  } catch { /* fall through */ }

  // Canlı kotasyon yok — çağıran FALLBACK_PRICES'a düşer. Havuz değerini burada
  // döndürmek başarılı (değişmemiş) kotasyonla ayırt edilemezdi.
  return null;
}

let connectionStatus: ConnectionStatus = 'disconnected';
const statusListeners: ((status: ConnectionStatus) => void)[] = [];

export function subscribeToConnectionStatus(callback: (status: ConnectionStatus) => void) {
  statusListeners.push(callback);
  callback(connectionStatus);
  return () => {
    const index = statusListeners.indexOf(callback);
    if (index > -1) statusListeners.splice(index, 1);
  };
}

function updateConnectionStatus(status: ConnectionStatus) {
  connectionStatus = status;
  statusListeners.forEach(listener => listener(status));
}

let binanceWS: WebSocket | null = null;
const wsSubscriptions = new Set<string>();
const priceUpdateListeners: ((update: PriceUpdate) => void)[] = [];
const wsNotifyThrottle = new Map<string, number>();
const WS_THROTTLE_MS = 2000;
let wsSymbolsRef: string[] = [];
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

export function subscribeToPriceUpdates(callback: (update: PriceUpdate) => void) {
  priceUpdateListeners.push(callback);
  return () => {
    const index = priceUpdateListeners.indexOf(callback);
    if (index > -1) priceUpdateListeners.splice(index, 1);
  };
}

function notifyPriceUpdate(update: PriceUpdate) {
  priceUpdateListeners.forEach(listener => listener(update));
}

let reconnectAttempts = 0;
const MAX_RECONNECT_ATTEMPTS = 8;
const BASE_RECONNECT_DELAY = 3000;

export function initializeWebSocketConnection(symbols: string[]) {
  wsSymbolsRef = symbols;

  if (binanceWS && binanceWS.readyState === WebSocket.OPEN) return;
  if (binanceWS && binanceWS.readyState === WebSocket.CONNECTING) return;

  const cryptoSymbols = symbols
    .filter(s => CRYPTO_SYMBOLS[s])
    .map(s => CRYPTO_SYMBOLS[s].toLowerCase());

  if (cryptoSymbols.length === 0) return;

  updateConnectionStatus('connecting');

  const streams = cryptoSymbols.map(s => `${s}@ticker`).join('/');
  const wsUrl = `${BINANCE_WS}/${streams}`;

  try {
    binanceWS = new WebSocket(wsUrl);
  } catch {
    updateConnectionStatus('error');
    scheduleReconnect();
    return;
  }

  binanceWS.onopen = () => {
    updateConnectionStatus('connected');
    reconnectAttempts = 0;
    cryptoSymbols.forEach(s => wsSubscriptions.add(s));
  };

  binanceWS.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      if (data.e !== '24hrTicker') return;

      const symbol = Object.keys(CRYPTO_SYMBOLS).find(
        key => CRYPTO_SYMBOLS[key].toLowerCase() === data.s.toLowerCase()
      );
      if (!symbol) return;

      const usdPrice = parseFloat(data.c);
      if (!usdPrice || isNaN(usdPrice)) return;

      // If USD/TRY rate is not cached yet, trigger async fetch and skip this message.
      // The rate will be ready for the next WS message.
      if (!usdTryRateCache) {
        fetchUSDTRYRate().catch(() => {});
        return;
      }
      const cachedRate = usdTryRateCache.rate;
      const tryPrice = usdPrice * cachedRate;

      priceCache[symbol] = {
        price: tryPrice,
        timestamp: Date.now(),
        source: 'websocket',
      };

      setCachedPrice(symbol, tryPrice);
      markRefreshOk(symbol);

      // Per-symbol throttle: only notify listeners at most once every 2 seconds
      const lastNotify = wsNotifyThrottle.get(symbol) || 0;
      const msgNow = Date.now();
      if (msgNow - lastNotify < WS_THROTTLE_MS) return;
      wsNotifyThrottle.set(symbol, msgNow);

      notifyPriceUpdate({
        symbol,
        price: tryPrice,
        timestamp: msgNow,
        source: 'Binance WebSocket',
      });
    } catch {
      // skip malformed messages
    }
  };

  binanceWS.onerror = () => {
    updateConnectionStatus('error');
  };

  binanceWS.onclose = () => {
    updateConnectionStatus('disconnected');
    wsSubscriptions.clear();
    binanceWS = null;
    scheduleReconnect();
  };
}

function scheduleReconnect() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }

  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    updateConnectionStatus('error');
    return;
  }

  const delay = Math.min(BASE_RECONNECT_DELAY * Math.pow(2, reconnectAttempts), 120000);
  reconnectAttempts++;

  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!binanceWS || binanceWS.readyState === WebSocket.CLOSED || binanceWS.readyState === WebSocket.CLOSING) {
      initializeWebSocketConnection(wsSymbolsRef);
    }
  }, delay);
}

export function resetAndReconnectWebSocket() {
  reconnectAttempts = 0;
  if (wsSymbolsRef.length > 0) {
    closeWebSocketConnection();
    initializeWebSocketConnection(wsSymbolsRef);
  }
}

export function closeWebSocketConnection() {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (binanceWS) {
    binanceWS.close();
    binanceWS = null;
    wsSubscriptions.clear();
    updateConnectionStatus('disconnected');
  }
}

export async function fetchRealTimePrice(symbol: string, assetType: AssetType, currency?: string | null): Promise<number> {
  const now = Date.now();
  const cached = priceCache[symbol];
  const cacheDuration = CACHE_DURATIONS[assetType] || CACHE_DURATIONS['other'];

  if (cached && now - cached.timestamp < cacheDuration) {
    // Önbellek okuması önceki başarı/başarısızlık durumunu korur.
    if (cached.source === 'fallback') markRefreshFailed(symbol);
    return cached.price;
  }

  const persistentPrice = getCachedPrice(symbol, cacheDuration);
  if (persistentPrice !== null) {
    priceCache[symbol] = { price: persistentPrice, timestamp: now, source: 'persistent' };
    // Kalıcı önbellek yalnız canlı kotasyondan yazılır; taze kabul edilir.
    markRefreshOk(symbol);
    return persistentPrice;
  }

  let price: number | null = null;

  try {
    switch (assetType) {
      case 'crypto':
        price = await fetchCryptoPrice(symbol);
        break;
      case 'currency':
        if (symbol === 'USD' || symbol === 'USDC' || symbol === 'USDT' || symbol === 'BUSD' || symbol === 'FDUSD') {
          const rate = await fetchUSDTRYRate();
          price = usdTryLive ? rate : null;
        } else if (symbol === 'EURO' || symbol === 'EUR') {
          const rate = await fetchEURTRYRate();
          price = eurTryLive ? rate : null;
        }
        break;
      case 'commodity':
        if (symbol === 'ALTIN' || symbol === 'GOLD') price = await fetchGoldPrice();
        else if (symbol === 'XAG' || symbol === 'SILVER' || symbol === 'GUMUS') price = await fetchSilverPrice();
        break;
      case 'stock':
        if (isUsQuotedStock(symbol, currency)) {
          price = await fetchUSStockPrice(symbol);
        } else if (EURONEXT_STOCKS[symbol]) {
          price = await fetchEuropeanStockPrice(symbol);
        } else {
          price = await fetchBISTPrice(symbol);
        }
        break;
      case 'fund':
      case 'eurobond':
        // TEFAS fon NAV'ı istemciden yazılmaz; günlük cron fonFiyatBilgiGetir ile günceller.
        // Return cached price if available; otherwise leave price as null
        // so the fallback logic below can provide a default.
        if (cached) {
          price = cached.price;
        }
        break;
    }
  } catch {
    // will use fallback
  }

  const live = price != null && price > 0;
  const finalPrice = live ? price! : (FALLBACK_PRICES[symbol] || 0);
  if (!finalPrice) {
    markRefreshFailed(symbol);
    return 0;
  }
  // Başarı = sağlayıcı gerçek bir kotasyon döndü. Fiyatın DB yedeğine eşit olması
  // tek başına başarısızlık değildir (değişmeyen JNJ/ALTIN kotasyonu taze kalır).
  const source = live ? 'api' : 'fallback';
  if (live) markRefreshOk(symbol);
  else markRefreshFailed(symbol);

  priceCache[symbol] = { price: finalPrice, timestamp: now, source };

  if (live) {
    setCachedPrice(symbol, finalPrice);
  }

  notifyPriceUpdate({
    symbol,
    price: finalPrice,
    timestamp: now,
    source: source === 'api' ? 'REST API' : 'Fallback',
  });

  return finalPrice;
}

export async function fetchMultiplePrices(symbols: { symbol: string; assetType: AssetType; currency?: string | null }[]): Promise<PriceData> {
  const BATCH_TIMEOUT_MS = 15000;

  const batchWork = async (): Promise<PriceData> => {
    const prices: PriceData = {};
    const bistStocks = symbols.filter(s => s.assetType === 'stock' && !EURONEXT_STOCKS[s.symbol] && !isUsQuotedStock(s.symbol, s.currency));
    const otherAssets = symbols.filter(s => s.assetType !== 'stock' || EURONEXT_STOCKS[s.symbol] || isUsQuotedStock(s.symbol, s.currency));

    if (bistStocks.length > 0) {
      // Vercel proxy üzerinden (CORS bypass)
      try {
        const symbolList = bistStocks.map(s => s.symbol).join(',');
        const response = await fetchWithTimeout(
          `/api/price-proxy?type=bist&symbols=${symbolList}`,
          {},
          10000
        );

        if (response.ok) {
          const result = await response.json();
          if (result.success && result.data) {
            Object.entries(result.data).forEach(([symbol, priceData]) => {
              const price = (priceData as { price: number }).price;
              if (price && price > 0) {
                prices[symbol] = price;
                priceCache[symbol] = { price, timestamp: Date.now(), source: 'api' };
                setCachedPrice(symbol, price);
                markRefreshOk(symbol);
                notifyPriceUpdate({ symbol, price, timestamp: Date.now(), source: 'Yahoo Finance' });
              }
            });
          }
        }
      } catch {
        // fall through to individual
      }

      const missingSymbols = bistStocks.filter(s => !prices[s.symbol]);
      if (missingSymbols.length > 0) {
        const results = await Promise.allSettled(
          missingSymbols.map(({ symbol, assetType, currency }) => fetchRealTimePrice(symbol, assetType, currency))
        );
        missingSymbols.forEach((s, i) => {
          const result = results[i];
          if (result.status === 'fulfilled') {
            prices[s.symbol] = result.value;
          } else {
            prices[s.symbol] = FALLBACK_PRICES[s.symbol] || 0;
            markRefreshFailed(s.symbol);
          }
        });
      }
    }

    const otherResults = await Promise.allSettled(
      otherAssets.map(({ symbol, assetType, currency }) => fetchRealTimePrice(symbol, assetType, currency))
    );
    otherAssets.forEach((s, i) => {
      const result = otherResults[i];
      if (result.status === 'fulfilled') {
        prices[s.symbol] = result.value;
      } else {
        prices[s.symbol] = FALLBACK_PRICES[s.symbol] || 0;
        markRefreshFailed(s.symbol);
      }
    });

    return prices;
  };

  // Overall 15-second timeout for the entire batch operation
  const timeoutPromise = new Promise<PriceData>((_, reject) =>
    setTimeout(() => reject(new Error('Batch fetch timed out')), BATCH_TIMEOUT_MS)
  );

  try {
    return await Promise.race([batchWork(), timeoutPromise]);
  } catch {
    // On timeout, return fallback prices for all requested symbols
    const fallbackPrices: PriceData = {};
    symbols.forEach(({ symbol }) => {
      fallbackPrices[symbol] = FALLBACK_PRICES[symbol] || 0;
      markRefreshFailed(symbol);
    });
    return fallbackPrices;
  }
}

export function formatCurrency(value: number, decimals: number = 2): string {
  return new Intl.NumberFormat('tr-TR', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatCurrencyUSD(valueTRY: number, usdRate: number | null, decimals: number = 2): string {
  // Kur bilinmiyorsa rakam YERİNE tire. Eskiden çağıranlar sabit 46,70 ile ilk render'da
  // %5 sapmalı dolar tutarı gösteriyordu ($200k portföyde ~$10k).
  if (usdRate == null || !isFinite(usdRate) || usdRate <= 0) return '—';
  const valueUSD = valueTRY / usdRate;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(valueUSD);
}

export function formatPercentage(value: number): string {
  const sign = value >= 0 ? '+' : '';
  return `${sign}${value.toFixed(2)}%`;
}

let cachedUSDRate: { rate: number; timestamp: number } | null = null;
const USD_RATE_EXPORT_CACHE_DURATION = 5 * 60 * 1000;

export async function getCachedUSDRate(): Promise<number | null> {
  if (cachedUSDRate && Date.now() - cachedUSDRate.timestamp < USD_RATE_EXPORT_CACHE_DURATION) {
    return cachedUSDRate.rate;
  }

  const rate = await fetchUSDTRYRate();
  if (rate == null) return null;         // bilinmeyen kur CACHE'LENMEZ, yoksa bir dakika boyunca yayılır
  cachedUSDRate = { rate, timestamp: Date.now() };
  return rate;
}

export function getConnectionStatus(): ConnectionStatus {
  return connectionStatus;
}

export function getPriceCacheStats(): { total: number; api: number; websocket: number; fallback: number; persistent: number } {
  const entries = Object.values(priceCache);
  return {
    total: entries.length,
    api: entries.filter(e => e.source === 'api').length,
    websocket: entries.filter(e => e.source === 'websocket').length,
    fallback: entries.filter(e => e.source === 'fallback').length,
    persistent: entries.filter(e => e.source === 'persistent').length,
  };
}
