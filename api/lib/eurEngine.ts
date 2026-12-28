// EUR kâr motoru — SUNUCU tarafı yükleyici (cron'lar). Hesabın kendisi src/lib/eurPnl.ts'te;
// uygulama (src/services/eurPnlService.ts) ile birebir aynı fonksiyon → aynı rakam.
// Satır limiti: PostgREST max_rows=1000 tavanı .range()'i EZER → kur serisi exchange_rates_daily görünümünden okunur,
// diğer tablolar fetchAll() ile sayfalanır.
import type { SupabaseClient } from '@supabase/supabase-js';
import { parseInflationDecisions, type InflationDecisions } from '../../src/lib/inflationDecision.js';
import { buildEurModel, summarizeEur, withdrawnMap, fetchSalaryWithdrawalRows, RELIABLE_FROM, INFLATION_EUR, ROW_CAP, dayInTZ, normalizeInflation, type EurModel, type EurSummary, type MonthRow } from '../../src/lib/eurPnl.js';

export { RELIABLE_FROM, INFLATION_EUR };
export type { EurModel, EurSummary, MonthRow };

/** PostgREST max_rows=1000 tavanını sayfalayarak aşar (.range tek başına YETMEZ — tavan sunucuda). */
export async function fetchAll<T>(name: string, build: () => any): Promise<T[]> {
  // Sunucu max_rows'u ROW_CAP'ten KÜÇÜK olabilir → 'kısa sayfa = bitti' varsayımı seriyi sessizce yarım bırakır.
  // Bu yüzden boş sayfa görene kadar devam edilir (fazladan tek istek, karşılığında kesilme riski yok).
  const out: T[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await build().range(from, from + ROW_CAP - 1);
    if (error) throw new Error(`eurEngine ${name}: ${error.message}`);
    const rows = (data || []) as T[];
    if (rows.length === 0) return out;
    out.push(...rows);
    from += rows.length;
    if (out.length > 200_000) throw new Error(`eurEngine ${name}: beklenmedik satır sayısı`);
  }
}

export async function loadEurModel(supabase: SupabaseClient): Promise<EurModel> {
  const dailyRows = (rows: Array<{ day: string; rate: number }>) => rows.map(r => ({ recorded_at: String(r.day), rate: Number(r.rate) }));
  const OTHER_CCY = ['RUB', 'RON', 'GBP', 'CHF'];   // TRY/USD/EUR dışı; exchange_rates_daily'de mevcut
  const rateQ = (ccy: string) => () => supabase.from('exchange_rates_daily').select('day,rate')
    .eq('from_currency', ccy).eq('to_currency', 'TRY').eq('source', 'api').gte('day', RELIABLE_FROM).order('day', { ascending: true });
  const [snaps, eurRates, usdRates, otherRates, txs, cashSells, holds, withdrawals, payouts, priceHistory, cashBalances, cashTransactions] = await Promise.all([
    fetchAll<any>('snapshots', () => supabase.from('portfolio_snapshots').select('snapshot_date,total_value,total_investment,created_at').gte('snapshot_date', RELIABLE_FROM)
      .order('snapshot_date', { ascending: true }).order('created_at', { ascending: false }).order('id', { ascending: true })),
    fetchAll<{ day: string; rate: number }>('eur', rateQ('EUR')),
    fetchAll<{ day: string; rate: number }>('usd', rateQ('USD')),
    Promise.all(OTHER_CCY.map(c => fetchAll<{ day: string; rate: number }>(c.toLowerCase(), rateQ(c)))),
    fetchAll<any>('tx', () => supabase.from('transactions').select('transaction_date,transaction_type,quantity,price,total_amount,realized_profit,holding_id,currency').order('transaction_date', { ascending: true }).order('id', { ascending: true })).catch((e: Error) => {
      if (!/currency|column|schema cache/i.test(e.message)) throw e;
      return fetchAll<any>('tx', () => supabase.from('transactions').select('transaction_date,transaction_type,quantity,price,total_amount,realized_profit,holding_id').order('transaction_date', { ascending: true }).order('id', { ascending: true }));
    }),
    fetchAll<any>('cashSells', () => supabase.from('cash_transactions').select('created_at,currency,notes,related_holding_id').eq('transaction_type', 'sell').order('created_at', { ascending: true }).order('id', { ascending: true })),
    fetchAll<any>('holdings', () => supabase.from('holdings').select('id,symbol,currency,quantity,purchase_price,cost_basis,created_at').order('id', { ascending: true })),
    fetchSalaryWithdrawalRows<any>(cols => fetchAll('withdrawals', () => supabase.from('salary_withdrawals').select(cols).order('withdrawn_at', { ascending: true }))),
    // PORTFÖYDEN ÇIKAN temettü/kupon (2026-09-27): ödeme günü fiyat düşüşü ZARAR sayılmasın, akış olarak düşülsün.
    // Yalnız gerçekleşmiş (is_projected=false), hedefi 'kasa' olan ve realize zinciriyle çakışmayan türler.
    fetchAll<any>('payouts', () => supabase.from('income_records')
      .select('income_date,amount,amount_try,currency,income_type,destination,is_projected')
      .eq('is_projected', false).eq('destination', 'kasa')
      .in('income_type', ['dividend', 'coupon'])   // interest/staking DIŞARIDA: kasa faizi portföy değerini düşürmez → sahte kâr olurdu (hakem 2026-09-27)
      .order('income_date', { ascending: true })),
    // Snapshot 18:00 UTC'de EURO/USD fiyatını kullanır. Gün sonu exchange_rates_daily (~22:35) değil.
    // 2026-10-30: TÜM pozisyonların fiyatı da çekilir (holding_id ile) — işlem kaydı olmadan yapılan maliyet/adet
    // düzeltmesi günlerinde kâr fiyat hareketinden ölçülür, düzeltme kâr/zarar sayılmaz (bkz. CORRECTION_MIN_EUR).
    fetchAll<{ holding_id: string | number | null; symbol: string; price: number; recorded_at: string }>('priceHistory', () => supabase.from('price_history')
      .select('holding_id,symbol,price,recorded_at').gte('recorded_at', RELIABLE_FROM)
      .order('recorded_at', { ascending: true }).order('id', { ascending: true })),
    fetchAll<{ currency: string; balance: number }>('cashBal', () => supabase.from('cash_balances').select('currency,balance').order('currency', { ascending: true })),
    fetchAll<{ created_at: string; currency: string | null; transaction_type: string | null; amount: number | null; notes?: string | null; related_holding_id?: string | number | null }>('cashTx', () => supabase.from('cash_transactions')
      .select('created_at,currency,transaction_type,amount,notes,related_holding_id').order('created_at', { ascending: true }).order('id', { ascending: true })),
  ]);
  const fxCloses = priceHistory.filter(r => r.symbol === 'EURO' || r.symbol === 'EUR' || r.symbol === 'USD');
  const usdNow = usdRates.length ? Number(usdRates[usdRates.length - 1].rate) : null;
  if (usdNow == null) throw new Error('eurEngine: USD/TRY kuru seriden bulunamadı — ölçüm yapılmadı (sabit yedek kur yasak)');
  let annualInflation = INFLATION_EUR;
  // Yıl sonu enflasyon kararları (sahip onayı). '*' okunur: inflation_decisions sütunu henüz yoksa sorgu bozulmasın,
  // karar yok sayılır → hiçbir yıl düşülmez.
  let inflationDecisions: InflationDecisions = {};
  try {
    const pol = await supabase.from('portfoy_bolt_salary_policy').select('*').eq('id', 1).maybeSingle();
    if (pol && !pol.error && pol.data) {
      annualInflation = normalizeInflation(pol.data.inflation_annual);
      inflationDecisions = parseInflationDecisions(pol.data.inflation_decisions);
    }
  } catch {
    annualInflation = INFLATION_EUR;
  }
  return buildEurModel({
    snapshots: snaps, eurRates: dailyRows(eurRates), usdRates: dailyRows(usdRates), fxCloses, holdingPrices: priceHistory,
    // TRY/USD/EUR dışı birimler (2026-09-27): bugün böyle pozisyon yok ama açılırsa sessizce TL sanılmasın
    otherRates: Object.fromEntries(OTHER_CCY.map((c, i) => [c, dailyRows(otherRates[i])])),
    transactions: txs, cashSells, holdings: holds,
    usdNow, reliableFrom: RELIABLE_FROM, annualInflation, asOf: dayInTZ(new Date()), inflationDecisions,
    withdrawnByMonth: withdrawnMap(withdrawals, dailyRows(eurRates), dailyRows(usdRates)),
    cashBalances: cashBalances || [],
    cashTransactions: cashTransactions || [],
    payouts: (payouts || []).map((r: any) => ({
      date: String(r.income_date), amount: Number(r.amount) || 0, currency: r.currency,
      amountTRY: r.amount_try == null ? null : Number(r.amount_try),   // kullanıcının elle düzelttiği TL tutarı önceliklidir
    })),
  });
}

export async function loadEurSummary(supabase: SupabaseClient, todayStr: string): Promise<EurSummary> {
  return summarizeEur(await loadEurModel(supabase), todayStr.slice(0, 7));
}

const MONTHS_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
export const monthLabelTR = (ym: string) => `${MONTHS_TR[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
export const fmtEUR = (n: number, dec = 0) => `€${(Math.abs(n) || 0).toLocaleString('tr-TR', { minimumFractionDigits: dec, maximumFractionDigits: dec })}`;
export const fmtSignedEUR = (n: number, dec = 0) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmtEUR(n, dec)}`;
// tek hassasiyet (2 hane): ekran, e-posta ve Telegram aynı yüzdeyi yazsın
export const fmtSignedPct = (n: number, dec = 2) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(dec)}%`;
