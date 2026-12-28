import { supabase } from '../lib/supabase';
import { dayInTZ } from '../lib/eurPnl';
import type { DailyClose } from '../lib/dailyNetChange';
import { getFxRatesFromHoldings } from '../lib/fx';
import type { Holding } from '../lib/supabase';
import { holdingsAtCloseTRY } from '../lib/dailyBreakdown';
import { closePricesAt } from '../lib/dailyBreakdown';
import { buildKasaDailyWealth, snapshotIncludesCash, type CashBal, type CashTx, type TryRates } from '../lib/kasaDailyWealth';
import { fetchAll } from './eurPnlService';

export async function loadDailyChangeBasis(today = dayInTZ(new Date())) {
  const [reports, snaps] = await Promise.all([
    supabase.from('daily_reports').select('report_date,pnl_eur_day,wealth_eur').lte('report_date', today).not('pnl_eur_day', 'is', null).order('report_date', { ascending: false }).limit(1),
    supabase.from('portfolio_snapshots').select('snapshot_date,total_value,created_at').lt('snapshot_date', today).order('snapshot_date', { ascending: false }).order('created_at', { ascending: false }).limit(1),
  ]);
  if (reports.error) throw new Error('Günlük değişim okunamadı.');
  const report = (reports.data?.[0] ?? null) as DailyClose | null;
  if (report?.report_date === today) return { report, snap: null, prevPrices: null };
  if (snaps.error) throw new Error('Kapanış kaydı okunamadı.');
  const snap = snaps.data?.[0];
  if (!snap) return { report, snap: null, prevPrices: null };
  const at = String(snap.created_at), t = Date.parse(at);
  const [history, rates] = await Promise.all([
    supabase.from('price_history').select('holding_id,symbol,price,recorded_at').gte('recorded_at', new Date(t - 30 * 60_000).toISOString()).lte('recorded_at', new Date(t + 30 * 60_000).toISOString()),
    supabase.from('exchange_rates_daily').select('rate').eq('day', snap.snapshot_date).eq('from_currency', 'EUR').eq('to_currency', 'TRY').eq('source', 'api').limit(1),
  ]);
  if (history.error || rates.error) throw new Error('Kapanış kuru okunamadı.');
  const eurClose = (history.data || []).filter(p => ['EURO', 'EUR'].includes(p.symbol) && Number(p.price) > 1)
    .sort((a, b) => Math.abs(Date.parse(a.recorded_at) - t) - Math.abs(Date.parse(b.recorded_at) - t))[0];
  const rate = Number(eurClose?.price ?? rates.data?.[0]?.rate);
  return { report, snap: { v: Number(snap.total_value), d: String(snap.snapshot_date), at, eurRate: rate > 0 ? rate : null }, prevPrices: history.data || [] };
}

const RATE_CCY = ['EUR', 'USD', 'GBP', 'CHF', 'RON', 'RUB'];

async function ratesOn(day: string, live: TryRates): Promise<TryRates> {
  const rows = await fetchAll<{ from_currency: string; rate: number; day: string }>('kasaRates', () => supabase
    .from('exchange_rates_daily').select('day,from_currency,rate').eq('to_currency', 'TRY').eq('source', 'api').lte('day', day)
    .in('from_currency', RATE_CCY).order('day', { ascending: true }));
  const out: TryRates = { TRY: 1 };
  for (const r of rows) {
    const c = String(r.from_currency).toUpperCase();
    const v = Number(r.rate);
    if (v > 0) out[c] = v;
  }
  for (const [c, v] of Object.entries(live)) if (v > 0) out[c] = v;
  return out;
}

/** Canlı kasa ve kapanış anına geri sarılmış kasa. 2026-11-30+ snapshot zaten kasayı içerir. */
export async function loadDailyKasaBasis(
  holdings: Holding[],
  snap: { v: number; d: string; at: string; eurRate: number | null },
  prevPrices: Array<{ holding_id: string | null; price: number | string; recorded_at: string }> | null,
) {
  if (!snap.eurRate) return null;
  const fx = getFxRatesFromHoldings(holdings);
  const closePx = closePricesAt(prevPrices || [], snap.at);
  const holdingsCloseTRY = holdingsAtCloseTRY(holdings, closePx, snap.eurRate);
  if (holdingsCloseTRY == null) return null;
  const [balances, txs, prevRates] = await Promise.all([
    fetchAll<CashBal>('kasaBal', () => supabase.from('cash_balances').select('currency,balance').order('currency', { ascending: true })),
    fetchAll<CashTx>('kasaTx', () => supabase.from('cash_transactions').select('created_at,currency,transaction_type,amount,notes,related_holding_id').order('created_at', { ascending: true }).order('id', { ascending: true })),
    ratesOn(snap.d, {}),
  ]);
  const usdClose = holdings.find(h => h.symbol === 'USD' && h.asset_type === 'currency');
  const usdPrevPx = usdClose ? Number(closePx[String(usdClose.id)]) : NaN;
  const ratesNow = await ratesOn(dayInTZ(new Date()), { EUR: fx.eur, USD: fx.usd, GBP: fx.gbp || 0 });
  prevRates.EUR = snap.eurRate;
  if (usdPrevPx > 1) prevRates.USD = usdPrevPx;
  return buildKasaDailyWealth({
    current: balances, txs, snapshotAt: snap.at, snapshotTRY: snap.v, holdingsCloseTRY,
    ratesNow, ratesPrev: prevRates, eurNow: fx.eur, eurPrev: snap.eurRate,
    snapshotIncludesCash: snapshotIncludesCash(snap.d),
  });
}
