// Günlük net değişim serveti = holdings snapshot/canlı değer + cash_balances.
// daily_reports.wealth_eur ve portfolio_snapshots.total_value kasa HARİÇTİR (maaş cetveli).
// Kart karşılaştırması elma-elma olsun diye kasa, kapanış anına geri sarılır.
// EURO/USD holding kasası ile EUR/USD cash_balances ayrıdır; ikisi toplanır, biri diğerinin yerine geçmez.
import { ledgerFromTransactions, type CashTxLike } from './cashLedger';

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
}): KasaDailyWealth {
  const now = mergeCash(opts.current);
  const prevRaw = cashAtClose(now, opts.txs, opts.snapshotAt);
  const qtyGapTRY = opts.snapshotTRY - opts.holdingsCloseTRY;
  let overlapTRY = 0;
  if (qtyGapTRY > 1) {
    const t0 = Date.parse(opts.snapshotAt);
    let bookedSellTRY = 0;
    for (const tx of opts.txs) {
      if (kindOf(tx) !== 'sell') continue;
      const t = Date.parse(String(tx.created_at || ''));
      if (!Number.isFinite(t) || !Number.isFinite(t0) || t > t0) continue;
      if (String(tx.notes || '').startsWith('Çevirme [')) continue;
      const c = String(tx.currency || 'TRY').toUpperCase();
      const rate = c === 'TRY' ? 1 : Number(opts.ratesPrev[c]);
      if (!Number.isFinite(rate) || !(rate > 0)) continue;
      bookedSellTRY += Math.abs(Number(tx.amount) || 0) * rate;
    }
    overlapTRY = Math.min(qtyGapTRY, bookedSellTRY);
  }
  const prevAdj = prevRaw.map(r => ({ ...r }));
  if (overlapTRY > 0) {
    const tryRow = prevAdj.find(r => r.currency === 'TRY');
    if (tryRow) tryRow.balance -= overlapTRY;
    else prevAdj.push({ currency: 'TRY', balance: -overlapTRY });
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
