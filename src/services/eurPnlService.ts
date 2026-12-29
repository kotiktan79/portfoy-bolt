import { breakdownFlowEUR } from '../lib/dailyBreakdown';
import { isClosedHolding } from '../lib/openPosition';
// EUR bazlı kâr verisi — TEK KAYNAK. Snapshot + exchange_rates(EUR,USD) + realize + döviz maliyet takvimi.
// Tüm K/Z ekranları, Kâr Cüzdanı ve maaş buradan okur. Dayanak: lib/eurPnl.ts başlığı.
import { supabase } from '../lib/supabase';
import { getCachedUSDRate } from './priceService';
import { parseInflationDecisions } from '../lib/inflationDecision';
import { buildEurModel, withdrawnMap, fetchSalaryWithdrawalRows, RELIABLE_FROM, INFLATION_EUR, ROW_CAP, dayInTZ, normalizeInflation, type MonthRow, type EurModel, type EurDaily } from '../lib/eurPnl';
import { applyOfficialDaily, applyOfficialMonths, buildOfficialPnlBook, type OfficialReportRow } from '../lib/officialPnl';
import { cashValueTRY, externalCashFlowTRY, snapshotIncludesCash, type CashBal, type CashTx } from '../lib/kasaDailyWealth';
export type { EurDaily };
export { RELIABLE_FROM, INFLATION_EUR };

let _cache: { ts: number; value: EurModel } | null = null;
let _inflight: Promise<EurModel> | null = null;
let _loadGen = 0;
const TTL = 5 * 60 * 1000;

const dailyRows = (rows: Array<{ day: string; rate: number }> | null) => (rows || []).map(r => ({ recorded_at: String(r.day), rate: Number(r.rate) }));

/** PostgREST max_rows=1000 tavanını sayfalayarak aşar (.range tek başına YETMEZ — tavan sunucuda).
 *  Hata fırlatır: sessizce yarım seriyle yanlış kâr hesaplamaktansa ekran boş kalsın (çağıranlar catch eder). */
export async function fetchAll<T>(name: string, build: () => any): Promise<T[]> {
  // Sunucu max_rows'u ROW_CAP'ten KÜÇÜK olabilir → 'kısa sayfa = bitti' varsayımı seriyi sessizce yarım bırakır.
  // Bu yüzden boş sayfa görene kadar devam edilir (fazladan tek istek, karşılığında kesilme riski yok).
  const out: T[] = [];
  for (let from = 0; ; ) {
    const { data, error } = await build().range(from, from + ROW_CAP - 1);
    if (error) throw new Error(`eurPnl ${name}: ${error.message}`);
    const rows = (data || []) as T[];
    if (rows.length === 0) return out;
    out.push(...rows);
    from += rows.length;
    if (out.length > 200_000) throw new Error(`eurPnl ${name}: beklenmedik satır sayısı`);
  }
}

async function load(): Promise<EurModel> {
  if (_cache && Date.now() - _cache.ts < TTL) return _cache.value;
  if (_inflight) return _inflight;
  const gen = _loadGen;
  const pending = fetchEurModel().then((value) => {
    if (gen === _loadGen) _cache = { ts: Date.now(), value };
    return value;
  });
  _inflight = pending;
  void pending.finally(() => {
    if (_inflight === pending) _inflight = null;
  });
  return pending;
}

async function fetchEurModel(): Promise<EurModel> {
  const OTHER_CCY = ['RUB', 'RON', 'GBP', 'CHF'];   // TRY/USD/EUR dışı; exchange_rates_daily'de mevcut
  const rateQ = (ccy: string) => () => supabase.from('exchange_rates_daily').select('day,rate')
    .eq('from_currency', ccy).eq('to_currency', 'TRY').eq('source', 'api').gte('day', RELIABLE_FROM).order('day', { ascending: true });
  const [snaps, eurRates, usdRates, otherRates, txs, cashSells, holds, withdrawals, payouts, priceHistory, cashBalances, cashTransactions] = await Promise.all([
    fetchAll<{ snapshot_date: string; total_value: number; total_investment: number }>('snapshots', () => supabase
      .from('portfolio_snapshots').select('snapshot_date,total_value,total_investment,created_at').gte('snapshot_date', RELIABLE_FROM)
      .order('snapshot_date', { ascending: true }).order('created_at', { ascending: false }).order('id', { ascending: true })),
    // exchange_rates_daily: gün başına son kur (~170 satır) — ham tablo 2.800+ satır, tavanda kesiliyordu (2026-09-19)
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
    fetchAll<{ created_at: string; currency: string | null; transaction_type: string | null; amount: number | null; notes?: string | null }>('cashTx', () => supabase.from('cash_transactions')
      .select('created_at,currency,transaction_type,amount,notes').order('created_at', { ascending: true }).order('id', { ascending: true })),
  ]);
  const fxCloses = priceHistory.filter(r => r.symbol === 'EURO' || r.symbol === 'EUR' || r.symbol === 'USD');
  // 2026-10-03: ÖLÇÜM YOLUNDA SABİT YEDEK KUR YOK. Eskiden burada DEFAULT_USD_TRY_RATE (46,70)
  // vardı; gerçek kur 49,13 iken kaynak düşse %5 sapmalı kurla ölçüm yapılacaktı. Canlı kur
  // bilinmiyorsa ZATEN ÇEKİLMİŞ kur serisinin son GERÇEK günü kullanılır — bayat ama uydurma değil.
  const liveUsd = await getCachedUSDRate().catch(() => null);
  const lastSeriesUsd = Number(usdRates[usdRates.length - 1]?.rate) || null;
  const usdNow = liveUsd ?? lastSeriesUsd;
  if (usdNow == null) throw new Error('eurPnl: USD/TRY kuru ne canlı ne seriden bulunamadı — ölçüm yapılmadı (sabit yedek kur yasak)');
  // '*': inflation_decisions sütunu henüz yoksa da sorgu çalışsın; karar yoksa hiçbir yıl enflasyon düşülmez.
  const pol = await supabase.from('portfoy_bolt_salary_policy').select('*').eq('id', 1).maybeSingle();
  const annualInflation = !pol.error && pol.data ? normalizeInflation(pol.data.inflation_annual) : INFLATION_EUR;
  const inflationDecisions = !pol.error && pol.data ? parseInflationDecisions((pol.data as Record<string, unknown>).inflation_decisions) : {};
  const value = buildEurModel({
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
  if (!value.health.ok) console.error(`eurPnl: kur serisi ${value.health.lastEurRateDay}'de bitiyor, snapshot ${value.health.lastSnapDay} — hesap GÜVENİLMEZ`);
  try {
    const rows = await fetchAll<OfficialReportRow>('officialReports', () => supabase
      .from('daily_reports').select('report_date,pnl_eur_day,pnl_eur_mtd')
      .order('report_date', { ascending: false }));
    const book = buildOfficialPnlBook(rows);
    value.daily = applyOfficialDaily(value.daily, book);
    value.months = applyOfficialMonths(value.months, book);
  } catch {
    // Resmi satır yoksa motor rakamı kalır; kapanmış gün uydurulmaz.
  }
  return value;
}

export async function getEurDaily(): Promise<EurDaily[]> { return (await load()).daily; }
/** Euro motorunun TL realize haritası. TL dönem kârı bunu ekler; ikinci bir satış formülü yok. */
export async function getRealizedTryByDay(): Promise<Map<string, number>> {
  return (await load()).realizedTRYByDay;
}
export async function getEurMonths(): Promise<MonthRow[]> { return (await load()).months; }
export async function getEurPnlHealth() { return (await load()).health; }
export function invalidateEurPnlCache() {
  _loadGen++;
  _cache = null;
  _inflight = null;
  _rzCache = null;
  _cpCache.clear();
}

const MONTHS_TR = ['Oca', 'Şub', 'Mar', 'Nis', 'May', 'Haz', 'Tem', 'Ağu', 'Eyl', 'Eki', 'Kas', 'Ara'];
export const monthLabel = (ym: string) => `${MONTHS_TR[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

/** Haftalık periyot (Pazartesi başlangıç) — bilgi amaçlı, maaşa girmez */
export async function getEurWeeks(): Promise<Array<{ key: string; label: string; gainEUR: number; startWealthEUR: number; endWealthEUR: number; firstDate: string; lastDate: string }>> {
  const daily = await getEurDaily();
  // UTC anahtar: yerel gece yarısı → toISOString Bükreş'te bir gün geri kayıyordu (hakem bulgusu 2026-09-19)
  const keyOf = (d: string) => { const dt = new Date(d + 'T00:00:00Z'); dt.setUTCDate(dt.getUTCDate() - ((dt.getUTCDay() + 6) % 7)); return dt.toISOString().slice(0, 10); };
  const m = new Map<string, { key: string; label: string; gainEUR: number; startWealthEUR: number; endWealthEUR: number; firstDate: string; lastDate: string }>();
  let prev = daily.length ? daily[0].wealthEUR : 0;
  daily.forEach((d, i) => {
    const k = keyOf(d.date);
    if (!m.has(k)) m.set(k, { key: k, label: `${new Date(k + 'T00:00:00Z').toLocaleDateString('tr-TR', { day: 'numeric', month: 'short', timeZone: 'UTC' })} haftası`, gainEUR: 0, startWealthEUR: prev, endWealthEUR: d.wealthEUR, firstDate: d.date, lastDate: d.date });
    const r = m.get(k)!; if (i > 0) r.gainEUR += d.gainEUR; r.endWealthEUR = d.wealthEUR; r.lastDate = d.date; prev = d.wealthEUR;
  });
  return Array.from(m.values()).sort((a, b) => a.key.localeCompare(b.key));
}

/** CANLI (gün içi) kâr: son snapshot'tan şu ana, motorla aynı formül; fiyatlar güncel holdings'ten.
 *  Realize (bugünkü satışlar) küçük bir sorguyla eklenir; 2 dk önbellek. */
import { liveEurGain, type LiveGain } from '../lib/eurPnl';
import { getFxRatesFromHoldings } from '../lib/fx';
import type { Holding } from '../lib/supabase';
let _rzCache: { ts: number; since: string; tl: number } | null = null;
/** Son snapshot'ın ZAMAN DAMGASINDAN sonraki satışların realize'ı (TL). Sınır iki sorguda da aynı (hakem 2026-09-22:
 *  tarih sınırı snapshot ÖNCESİ satışları da alıp realize'ı iki kez sayıyordu). */
async function realizedSince(sinceTs: string, usdNow: number, eurNow: number, ccyById: Map<string, string>): Promise<number> {
  if (_rzCache && _rzCache.since === sinceTs && Date.now() - _rzCache.ts < 2 * 60 * 1000) return _rzCache.tl;
  const [c, t] = await Promise.all([
    supabase.from('cash_transactions').select('created_at,currency,notes').eq('transaction_type', 'sell').gt('created_at', sinceTs),
    supabase.from('transactions').select('transaction_date,realized_profit,holding_id').gt('transaction_date', sinceTs),
  ]);
  const toTRY = (amt: number, ccy: string) => amt * (ccy === 'TRY' ? 1 : ccy === 'USD' ? usdNow : ccy === 'EUR' ? eurNow : 0);
  let tl = 0; const seen = new Set<string>();
  for (const x of c.data || []) {
    const m = String(x.notes || '').match(/Zarar[:\s]*\+?(-?[\d.]+)/) || String(x.notes || '').match(/K\/Z\s*\+?(-?[\d.]+)/); if (!m) continue;
    const v = toTRY(Number(m[1]), String(x.currency || 'TRY').toUpperCase()); if (!Number.isFinite(v) || !v) continue;
    tl += v; seen.add(`${String(x.created_at).slice(0, 10)}|${Math.round(v)}`);
  }
  for (const x of t.data || []) {
    const rp = Number(x.realized_profit) || 0; if (!rp) continue;
    const v = toTRY(rp, ccyById.get(String(x.holding_id)) || 'TRY');   // motorla aynı: holding para biriminden TL'ye
    const k = `${String(x.transaction_date).slice(0, 10)}|${Math.round(v)}`; if (seen.has(k)) continue;
    tl += v;
  }
  _rzCache = { ts: Date.now(), since: sinceTs, tl };
  return tl;
}
export async function getLiveEurGain(holdings: Holding[]): Promise<LiveGain | null> {
  if (!holdings.length) return null;
  const model = await load();
  if (!model.lastSnapshot) return null;
  const fx = getFxRatesFromHoldings(holdings);
  const eurNow = fx.eur;
  const sinceTs = model.lastSnapshot.createdAt || (model.lastSnapshot.date + 'T18:00:00Z');   // cron 18:00 UTC; created_at yoksa yaklaşık
  const ccyById = new Map<string, string>(holdings.map(h => [String(h.id), String(h.currency || 'TRY').toUpperCase()]));
  const realizedTodayTRY = await realizedSince(sinceTs, fx.usd, eurNow, ccyById).catch(() => 0);
  const closePrices = await closePricesOn(model.lastSnapshot.date, sinceTs).catch(() => null);
  // Son snapshot GÜNÜNDEN sonra portföyden çıkan temettü/kupon: anlık ekranda ZARAR görünmesin (hakem 2026-09-27)
  const payoutTodayTRY = await payoutSince(model.lastSnapshot.date).catch(() => 0);
  // 2026-09-27 (hakem): SABİT çapraz tablo (USD_CROSS) kâr yoluna girmişti — 'sabit yedek kur YASAK' kuralına aykırı.
  // Artık 'şu anki kur' = motorun kur serisinin SON GÜNÜ (exchange_rates_daily, source=api). Seri yoksa birim
  // atlanır ve liveEurGain onu unknownCcy ile bildirir; uydurma çapraz kullanılmaz.
  const otherNow = { ...model.ratesAtLast };
  delete otherNow.USD; delete otherNow.EUR;
  let cashTRY: number | undefined;
  let externalFlowTRY: number | undefined;
  if (snapshotIncludesCash(model.lastSnapshot.date)) {
    const [balances, txs] = await Promise.all([
      fetchAll<CashBal>('liveCash', () => supabase.from('cash_balances').select('currency,balance').order('currency', { ascending: true })),
      fetchAll<CashTx>('liveCashTx', () => supabase.from('cash_transactions').select('created_at,currency,transaction_type,amount,notes').order('created_at', { ascending: true }).order('id', { ascending: true })),
    ]);
    const rates = { TRY: 1, EUR: eurNow, USD: fx.usd, ...otherNow };
    const valued = cashValueTRY(balances, rates);
    if (valued.missing.length) return null;
    cashTRY = valued.tryValue;
    externalFlowTRY = externalCashFlowTRY(txs, sinceTs, rates).flowTRY;
  }
  return liveEurGain(model, { holdings, usdNow: fx.usd, eurNow, realizedTodayTRY, payoutTodayTRY, closePrices, otherNow, cashTRY, externalFlowTRY });
}

/** Son snapshot gününden SONRA tarihli, portföyden çıkan temettü/kupon toplamı (TL). Günlük motor bunu
 *  snapshot gelince işler; anlık ekranın da aynı davranması için burada ayrıca hesaplanır. */
async function payoutSince(lastSnapDay: string): Promise<number> {
  const rows = await fetchAll<{ amount: number; amount_try: number | null; currency: string | null }>('livePayouts', () => supabase
    .from('income_records').select('amount,amount_try,currency')
    .eq('is_projected', false).eq('destination', 'kasa').in('income_type', ['dividend', 'coupon'])
    .gt('income_date', lastSnapDay));
  let t = 0;
  for (const r of rows) {
    const v = r.amount_try == null ? null : Number(r.amount_try);
    if (v !== null && Number.isFinite(v) && v > 0) { t += v; continue; }
    const c = String(r.currency || 'TRY').toUpperCase();
    if (c !== 'TRY') continue;      // kur çevrimi burada yok; TL dışı kayıt snapshot gelince işlenir
    const a = Number(r.amount) || 0; if (a > 0) t += a;
  }
  return t;
}

/** Son snapshot GÜNÜNÜN fiyatları (price_history, sembol başına o günün son kaydı) — günlük kırılım için.
 *  Cron her gün her pozisyona satır yazar; yoksa o pozisyon kırılımda 'diğer'e düşer, toplam yine doğru kalır. */
const _cpCache = new Map<string, Map<string, number>>();
async function closePricesOn(day: string, untilTs: string): Promise<Map<string, number> | null> {
  const key = `${day}|${untilTs}`;
  const hit = _cpCache.get(key); if (hit) return hit;
  // ÜST SINIR = snapshot anı + 10 dk (2026-09-28): gece açılan uygulama aynı UTC gününe snapshot'tan SONRA fiyat
  // satırı yazabiliyor, o satır kapanış sanılmasın. AMA cron price_history'yi snapshot'tan ~0,6 sn SONRA yazıyor
  // (daily-snapshot: snapshot → fiyat geçmişi), yani tam snapshot anıyla sınırlarsak MEŞRU kapanış fiyatları da
  // dışarıda kalıyordu → kırılım sessizce hiç görünmüyordu (kullanıcı 'neden eksi' diye sormak zorunda kaldı).
  // 10 dakika, cron'un kendi yazımını içerir ama gece 3-4 saat sonraki uygulama yazımını almaz.
  const until = new Date(new Date(untilTs).getTime() + 10 * 60 * 1000).toISOString();
  const rows = await fetchAll<{ symbol: string; price: number; recorded_at: string }>('closePrices', () => supabase
    .from('price_history').select('symbol,price,recorded_at')
    .gte('recorded_at', `${day}T00:00:00Z`).lte('recorded_at', until)
    .order('recorded_at', { ascending: true }).order('id', { ascending: true }));
  if (!rows.length) return null;
  const m = new Map<string, number>();
  for (const r of rows) { const v = Number(r.price); if (isFinite(v) && v > 0) m.set(r.symbol, v); }   // son kayıt kazanır
  _cpCache.set(key, m);
  if (_cpCache.size > 4) _cpCache.delete(_cpCache.keys().next().value as string);   // birkaç gün yeter
  return m;
}

/** Arayüz dökümündeki kâr dışı akış. Kâr hesabına yazmaz; aynı salt okunur kaynakları kullanır. */
export async function getDailyBreakdownFlowEUR(holdings: Holding[], snapshotAt: string): Promise<number | null> {
  const model = await load();
  const last = model.lastSnapshot;
  // Döküm ve akış mutlaka aynı snapshot'a göre kurulmalı.
  if (!last || last.createdAt !== snapshotAt) return null;
  const fx = getFxRatesFromHoldings(holdings);
  const ccyById = new Map(holdings.map(h => [String(h.id), String(h.currency || 'TRY').toUpperCase()]));
  const [realizedTodayTRY, payoutTodayTRY] = await Promise.all([
    realizedSince(snapshotAt, fx.usd, fx.eur, ccyById), payoutSince(last.date),
  ]);
  const otherNow = { ...model.ratesAtLast };
  delete otherNow.USD; delete otherNow.EUR;
  return breakdownFlowEUR(model, {
    holdings: holdings.filter(h => h.asset_type !== 'cash' && !isClosedHolding(h)),
    usdNow: fx.usd, eurNow: fx.eur, otherNow, realizedTodayTRY, payoutTodayTRY,
  });
}
