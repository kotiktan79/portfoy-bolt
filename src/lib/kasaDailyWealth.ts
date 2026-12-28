// Günlük kapanış serveti = holdings + cash_balances (2026-11-30'dan itibaren snapshot/rapor).
// Kart: dünkü kapanış zaten kasayı içerir; bugünün canlı toplamına güncel kasa eklenir, kapanışa ikinci kez eklenmez.
// Satış kasaya yazılmış ama holding adedi henüz düşmemişse hasılat çift sayılmaz.
// EURO/USD holding kasası ile EUR/USD cash_balances ayrıdır; ikisi toplanır, biri diğerinin yerine geçmez.
import { ledgerFromTransactions, type CashTxLike } from './cashLedger.js';

/** Bu günden itibaren portfolio_snapshots / daily_reports kasayı içerir (geçmiş satırlar ayrıca doldurulur). */
export const CASH_IN_DAILY_CLOSE_FROM = '2026-11-30';

export function snapshotIncludesCash(date: string | null | undefined): boolean {
  return Boolean(date && date >= CASH_IN_DAILY_CLOSE_FROM);
}

export interface CashBal { currency: string; balance: number }
export interface CashTx extends CashTxLike {
  created_at?: string | null;
  related_holding_id?: string | number | null;
}
export interface TryRates { [ccy: string]: number }

const kindOf = (tx: CashTxLike) => String(tx.transaction_type || tx.type || '').toLowerCase();

/** Kasadaki işaretli bakiye değişimi. transfer tutarı eksi olabilir (VWCE alımı). */
export function cashDelta(tx: CashTxLike): number {
  const a = Number(tx.amount) || 0;
  if (!a) return 0;
  const kind = kindOf(tx);
  if (kind === 'deposit' || kind === 'sell' || kind === 'dividend') return Math.abs(a);
  if (kind === 'withdrawal' || kind === 'withdraw' || kind === 'buy') return -Math.abs(a);
  if (kind === 'transfer') return a;
  return 0;
}

export function mergeCash(rows: CashBal[]): CashBal[] {
  const m = new Map<string, number>();
  for (const r of rows) {
    const c = String(r.currency || 'TRY').toUpperCase();
    const v = Number(r.balance) || 0;
    if (!c) continue;
    m.set(c, (m.get(c) || 0) + v);
  }
  return [...m.entries()].map(([currency, balance]) => ({ currency, balance }));
}

export function cashValueTRY(rows: CashBal[], rates: TryRates): { tryValue: number; missing: string[] } {
  let tryValue = 0;
  const missing: string[] = [];
  for (const r of mergeCash(rows)) {
    if (!r.balance) continue;
    const rate = r.currency === 'TRY' ? 1 : Number(rates[r.currency]);
    if (!Number.isFinite(rate) || !(rate > 0)) { missing.push(r.currency); continue; }
    tryValue += r.balance * rate;
  }
  return { tryValue, missing };
}

/** Kapanış bakiyesi = bugünkü kayıtlı bakiye eksi kapanıştan sonraki hareketler. */
export function cashAtClose(current: CashBal[], txs: CashTx[], snapshotAt: string): CashBal[] {
  const m = new Map(mergeCash(current).map(r => [r.currency, r.balance]));
  const t0 = Date.parse(snapshotAt);
  for (const tx of txs) {
    const t = Date.parse(String(tx.created_at || ''));
    if (!Number.isFinite(t) || !Number.isFinite(t0) || t <= t0) continue;
    const c = String(tx.currency || 'TRY').toUpperCase();
    m.set(c, (m.get(c) || 0) - cashDelta(tx));
  }
  return [...m.entries()].map(([currency, balance]) => ({ currency, balance }));
}

export function ledgerAt(txs: CashTx[], snapshotAt: string): CashBal[] {
  const t0 = Date.parse(snapshotAt);
  const rows = txs.filter(tx => {
    const t = Date.parse(String(tx.created_at || ''));
    return Number.isFinite(t) && Number.isFinite(t0) && t <= t0;
  });
  return ledgerFromTransactions(rows).map(r => ({ currency: r.currency, balance: r.balance }));
}

/** Kapanıştan sonraki yatırma − çekme. Alım/satım/transfer iç hareket, dış akış değildir. */
export function externalCashFlowTRY(txs: CashTx[], snapshotAt: string, rates: TryRates): { flowTRY: number; missing: string[] } {
  const t0 = Date.parse(snapshotAt);
  let flowTRY = 0;
  const missing: string[] = [];
  for (const tx of txs) {
    const t = Date.parse(String(tx.created_at || ''));
    if (!Number.isFinite(t) || !Number.isFinite(t0) || t <= t0) continue;
    const kind = kindOf(tx);
    if (kind !== 'deposit' && kind !== 'withdrawal' && kind !== 'withdraw') continue;
    const c = String(tx.currency || 'TRY').toUpperCase();
    const rate = c === 'TRY' ? 1 : Number(rates[c]);
    if (!Number.isFinite(rate) || !(rate > 0)) { missing.push(c); continue; }
    const amt = Math.abs(Number(tx.amount) || 0) * rate;
    flowTRY += kind === 'deposit' ? amt : -amt;
  }
  return { flowTRY, missing };
}

/** Önceki kasa bakiyesinin yalnız kur değişimi (€). Bakiye iç transferle değişse de taban kapanış bakiyesidir. */
export function kasaFxEUR(prev: CashBal[], ratesNow: TryRates, ratesPrev: TryRates, eurNow: number, eurPrev: number): number {
  if (!(eurNow > 0) || !(eurPrev > 0)) return 0;
  let fx = 0;
  for (const r of mergeCash(prev)) {
    if (!r.balance || r.currency === 'EUR') continue;
    const n = r.currency === 'TRY' ? 1 : Number(ratesNow[r.currency]);
    const p = r.currency === 'TRY' ? 1 : Number(ratesPrev[r.currency]);
    if (!Number.isFinite(n) || !(n > 0) || !Number.isFinite(p) || !(p > 0)) continue;
    fx += r.balance * (n / eurNow - p / eurPrev);
  }
  return fx;
}

export interface KasaDailyWealth {
  nowTRY: number;
  prevTRY: number;
  flowTRY: number;
  fxEUR: number;
  prev: CashBal[];
  now: CashBal[];
  missing: string[];
}

/**
 * qtyGapTRY = snapshot holdings − bugünkü adetlerle kapanış fiyatı.
 * Satış kasaya yazılmış ama snapshot hâlâ hisseyi taşıyorsa kapanış kasasından o hasılat düşülür; çift sayım olmaz.
 */
export interface SnapshotHolding {
  id: string | number;
  quantity?: number | string | null;
  current_price?: number | string | null;
  purchase_price?: number | string | null;
  currency?: string | null;
  updated_at?: string | null;
}

export interface SnapshotTrade {
  holding_id?: string | number | null;
  transaction_type?: string | null;
  quantity?: number | string | null;
  total_amount?: number | string | null;
  transaction_date?: string | null;
  created_at?: string | null;
}

/** Kapanış örtüşmesi yalnız bu penceredeki yazımlara bakılır; aylar önceki satış "bugün senkron değil" sayılmaz. */
export const UNSYNCED_TRADE_WINDOW_MS = 36 * 60 * 60 * 1000;

const holdingQty = (h: SnapshotHolding) => {
  const q = Number(h.quantity);
  return Number.isFinite(q) && q > 0 ? q : 0;
};

const holdingPx = (h: SnapshotHolding) => Number(h.current_price) || Number(h.purchase_price) || 0;

const holdingRate = (h: SnapshotHolding, rates: TryRates) => {
  const ccy = String(h.currency || 'TRY').toUpperCase();
  return ccy === 'TRY' ? 1 : Number(rates[ccy]);
};

/** Deftere yazılma anı. `transaction_date` işlem günü olabilir; senkron `created_at` ile bakılır. */
const tradeRecordedAt = (tx: { transaction_date?: string | null; created_at?: string | null }) =>
  Date.parse(String(tx.created_at || tx.transaction_date || ''));

function latestMs(values: Array<string | null | undefined>): number {
  let max = NaN;
  for (const v of values) {
    const t = Date.parse(String(v || ''));
    if (Number.isFinite(t) && (!Number.isFinite(max) || t > max)) max = t;
  }
  return max;
}

function inferAsOfMs(opts: {
  asOf?: string | null;
  holdings: SnapshotHolding[];
  trades: SnapshotTrade[];
  cashTxs: CashTx[];
}): number {
  if (opts.asOf) {
    const t = Date.parse(opts.asOf);
    if (Number.isFinite(t)) return t;
  }
  return latestMs([
    ...opts.holdings.map(h => h.updated_at),
    ...opts.trades.map(tx => tx.created_at || tx.transaction_date),
    ...opts.cashTxs.map(tx => tx.created_at),
  ]);
}

function inSnapshotWindow(t: number, asOfMs: number): boolean {
  if (!Number.isFinite(t) || !Number.isFinite(asOfMs)) return false;
  if (t > asOfMs) return false;
  return asOfMs - t <= UNSYNCED_TRADE_WINDOW_MS;
}

function holdingSyncedAfter(h: SnapshotHolding, t: number): boolean {
  const updated = Date.parse(String(h.updated_at || ''));
  return Number.isFinite(updated) && updated >= t;
}

/**
 * Satış/alış kasaya işlenmiş ama holding satırı henüz yazılmamışsa örtüşen TL.
 * Pozitif: satılan adet hâlâ holdings'te, hasılat da kasada.
 * Negatif: kasa alım için düşmüş, adet henüz artmamış.
 * Satış örtüşmesi yalnız açık pozisyonda olur ve eldeki adedi aşamaz.
 */
export function unsyncedTradeOverlapTRY(opts: {
  holdings: SnapshotHolding[];
  trades: SnapshotTrade[];
  cashTxs: CashTx[];
  rates: TryRates;
  asOf?: string | null;
}): number {
  const holdingById = new Map(opts.holdings.map(h => [String(h.id), h]));
  const asOfMs = inferAsOfMs(opts);
  let overlap = 0;
  const seen = new Set<string>();
  const mark = (id: string, t: number) => {
    const k = `${id}|${Math.round(t / 1000)}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  };
  for (const tx of opts.trades) {
    if (tx.holding_id == null) continue;
    const kind = String(tx.transaction_type || '').toLowerCase();
    if (kind !== 'sell' && kind !== 'buy') continue;
    const h = holdingById.get(String(tx.holding_id));
    if (!h) continue;
    const t = tradeRecordedAt(tx);
    if (!inSnapshotWindow(t, asOfMs) || holdingSyncedAfter(h, t)) continue;
    const openQty = holdingQty(h);
    if (kind === 'sell' && !(openQty > 0)) continue;
    if (!mark(String(tx.holding_id), t)) continue;
    const tradeQty = Math.abs(Number(tx.quantity) || 0);
    const qty = kind === 'sell' ? Math.min(tradeQty, openQty) : tradeQty;
    const px = holdingPx(h);
    const rate = holdingRate(h, opts.rates);
    if (!(qty > 0) || !(px > 0) || !Number.isFinite(rate) || !(rate > 0)) continue;
    const value = qty * px * rate;
    overlap += kind === 'sell' ? value : -value;
  }
  for (const tx of opts.cashTxs) {
    const kind = kindOf(tx);
    if (kind !== 'sell' && kind !== 'buy') continue;
    if (tx.related_holding_id == null) continue;
    const h = holdingById.get(String(tx.related_holding_id));
    if (!h) continue;
    const t = Date.parse(String(tx.created_at || ''));
    if (!inSnapshotWindow(t, asOfMs) || holdingSyncedAfter(h, t)) continue;
    const openQty = holdingQty(h);
    if (kind === 'sell' && !(openQty > 0)) continue;
    if (!mark(String(tx.related_holding_id), t)) continue;
    const c = String(tx.currency || 'TRY').toUpperCase();
    const rate = c === 'TRY' ? 1 : Number(opts.rates[c]);
    if (!Number.isFinite(rate) || !(rate > 0)) continue;
    let amt = Math.abs(Number(tx.amount) || 0) * rate;
    if (kind === 'sell') {
      const px = holdingPx(h);
      const pxRate = holdingRate(h, opts.rates);
      if (px > 0 && Number.isFinite(pxRate) && pxRate > 0) {
        amt = Math.min(amt, openQty * px * pxRate);
      }
    }
    overlap += kind === 'sell' ? amt : -amt;
  }
  return overlap;
}

/** Snapshot'a yazılacak kasa: bakiyeler − henüz holding'e yansımayan satış hasılatı. */
export function cashIncludedInSnapshotTRY(opts: {
  cash: CashBal[];
  rates: TryRates;
  holdings: SnapshotHolding[];
  trades: SnapshotTrade[];
  cashTxs: CashTx[];
  asOf?: string | null;
}): { cashTRY: number; overlapTRY: number; includedTRY: number; missing: string[] } {
  const valued = cashValueTRY(opts.cash, opts.rates);
  let overlapTRY = unsyncedTradeOverlapTRY({
    holdings: opts.holdings, trades: opts.trades, cashTxs: opts.cashTxs, rates: opts.rates, asOf: opts.asOf,
  });
  // Satış örtüşmesi kasadaki bakiyeden fazlasını düşemez; kasa 0 iken includedTRY eksi olmaz.
  if (overlapTRY > 0) overlapTRY = Math.min(overlapTRY, Math.max(0, valued.tryValue));
  return {
    cashTRY: valued.tryValue,
    overlapTRY,
    includedTRY: valued.tryValue - overlapTRY,
    missing: valued.missing,
  };
}

export function buildKasaDailyWealth(opts: {
  current: CashBal[];
  txs: CashTx[];
  snapshotAt: string;
  snapshotTRY: number;
  holdingsCloseTRY: number;
  ratesNow: TryRates;
  ratesPrev: TryRates;
  eurNow: number;
  eurPrev: number;
  /** true: snapshot.total_value kasayı zaten içerir; örtüşme holding tarafındaki boşluktan ölçülür. */
  snapshotIncludesCash?: boolean;
}): KasaDailyWealth {
  const now = mergeCash(opts.current);
  const prevRaw = cashAtClose(now, opts.txs, opts.snapshotAt);
  const prevCashTRY = cashValueTRY(prevRaw, opts.ratesPrev).tryValue;
  const snapshotHoldingsTRY = opts.snapshotIncludesCash ? opts.snapshotTRY - prevCashTRY : opts.snapshotTRY;
  const qtyGapTRY = snapshotHoldingsTRY - opts.holdingsCloseTRY;
  let overlapTRY = 0;
  if (qtyGapTRY > 1) {
    const t0 = Date.parse(opts.snapshotAt);
    let bookedSellTRY = 0;
    for (const tx of opts.txs) {
      if (kindOf(tx) !== 'sell') continue;
      const t = Date.parse(String(tx.created_at || ''));
      if (!inSnapshotWindow(t, t0)) continue;
      if (String(tx.notes || '').startsWith('Çevirme [')) continue;
      const c = String(tx.currency || 'TRY').toUpperCase();
      const rate = c === 'TRY' ? 1 : Number(opts.ratesPrev[c]);
      if (!Number.isFinite(rate) || !(rate > 0)) continue;
      bookedSellTRY += Math.abs(Number(tx.amount) || 0) * rate;
    }
    const tryClose = prevRaw.find(r => r.currency === 'TRY')?.balance || 0;
    overlapTRY = Math.min(qtyGapTRY, bookedSellTRY, Math.max(0, tryClose), Math.max(0, prevCashTRY));
  }
  const prevAdj = prevRaw.map(r => ({ ...r }));
  if (overlapTRY > 0) {
    const tryRow = prevAdj.find(r => r.currency === 'TRY');
    if (tryRow) tryRow.balance -= overlapTRY;
  }
  const prevTRY0 = cashValueTRY(prevAdj, opts.ratesPrev);
  const nowVal = cashValueTRY(now, opts.ratesNow);
  const flow = externalCashFlowTRY(opts.txs, opts.snapshotAt, opts.ratesNow);
  return {
    nowTRY: nowVal.tryValue,
    prevTRY: prevTRY0.tryValue,
    flowTRY: flow.flowTRY,
    fxEUR: kasaFxEUR(prevAdj, opts.ratesNow, opts.ratesPrev, opts.eurNow, opts.eurPrev),
    prev: prevAdj,
    now,
    missing: [...new Set([...nowVal.missing, ...prevTRY0.missing, ...flow.missing])],
  };
}
