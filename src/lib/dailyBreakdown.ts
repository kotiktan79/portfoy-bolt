// Günlük net değişimin KAYNAĞI: her varlığın dünkü kapanıştan bu yana katkısı (€).
// Kapanış fiyatı = snapshot'la aynı anda (cron 21:00 Bükreş) price_history'ye yazılan fiyat.
// Şema değişikliği yok. Satırlar + kur etkisi + akış + fark = kart toplamı (birebir).
import type { Holding } from './supabase';
import { getFxRatesFromHoldings, fxToTRY, FxRates } from './fx';
import { fxBasisCurrency, splitPriceAndFx } from './fxBasis';
import { isClosedHolding } from './openPosition';
import type { EurModel, LiveGainInput } from './eurPnl';

export interface BreakdownRow {
  id: string;
  symbol: string;
  /** Ekrandaki tutar. Emtia satırında net euro (kur + fiyat). Diğerlerinde fiyat payı. */
  eur: number;
  noPrev?: boolean;
  /** Kur bazı kotasyondan farklı: satır tek net tutardır, fxEUR toplamına tekrar girmez. */
  net?: boolean;
  priceEUR?: number;
  fxPartEUR?: number;
}
export interface DailyBreakdown {
  rows: BreakdownRow[];   // |€| büyükten küçüğe. Emtia satırı net; diğerleri fiyat payı.
  fxEUR: number;          // kur bazı kotasyonuyla aynı olan varlıkların kur etkisi
  flowEUR: number;        // yeni alım / kasadan aktarım; kâr değil
  gapEUR: number;         // fark (kayıt/fiyat zamanı): kapanış fiyatlarıyla kurulan toplam − snapshot
  correctionEUR: number;  // veri düzeltmesi: kâr/zarar değil; satırlar + kur + akış + fark + düzeltme = toplam
  totalEUR: number;       // = Σrows + fxEUR + flowEUR + gapEUR + correctionEUR = şimdi − kapanış
}

const isFxCash = (h: Holding, s: string) => h.asset_type === 'currency' && (h.symbol === s || (s === 'EURO' && h.symbol === 'EUR'));

export interface KasaBreakdownSlice {
  nowTRY: number;
  prevTRY: number;
  fxEUR: number;
}

/** Bugünkü adet × kapanış fiyatı. Kasa örtüşmesi ve döküm aynı tabanı kullanır. */
export function holdingsAtCloseTRY(holdings: Holding[], prevPrices: Record<string, number>, prevEurRate?: number): number | null {
  const now = getFxRatesFromHoldings(holdings);
  if (!(now.eur > 0)) return null;
  const pick = (sym: string, cur: number) => {
    const h = holdings.find(x => isFxCash(x, sym));
    const p = h ? Number(prevPrices[String(h.id)]) : NaN;
    return p > 1 ? p : cur;
  };
  const prev: FxRates = { usd: pick('USD', now.usd), eur: prevEurRate ?? pick('EURO', now.eur), gbp: now.gbp };
  let prevSumTRY = 0;
  for (const h of holdings.filter(x => x.asset_type !== 'cash' && !isClosedHolding(x))) {
    const q = Number(h.quantity) || 0;
    const pN = Number(h.current_price) || 0;
    const raw = Number(prevPrices[String(h.id)]);
    const pP = raw > 0 ? raw : pN;
    prevSumTRY += fxToTRY(q * pP, String(h.currency || 'TRY').toUpperCase(), prev);
  }
  return prevSumTRY;
}

export function dailyBreakdown(holdings: Holding[], prevPrices: Record<string, number>, snapshotTRY: number, prevEurRate?: number, flowEUR = 0, kasa?: KasaBreakdownSlice | null, snapshotIncludesCash = false): DailyBreakdown | null {
  const now = getFxRatesFromHoldings(holdings);
  if (!(now.eur > 0) || !(snapshotTRY > 0)) return null;
  const pick = (sym: string, cur: number) => {
    const h = holdings.find(x => isFxCash(x, sym));
    const p = h ? Number(prevPrices[String(h.id)]) : NaN;
    return p > 1 ? p : cur;
  };
  const prev: FxRates = { usd: pick('USD', now.usd), eur: prevEurRate ?? pick('EURO', now.eur), gbp: now.gbp };
  const pos = holdings.filter(h => h.asset_type !== 'cash' && !isClosedHolding(h));
  let nowTRY = 0, prevSumTRY = 0, fxTRY = 0;
  const rows: BreakdownRow[] = [];
  for (const h of pos) {
    const q = Number(h.quantity) || 0;
    const pN = Number(h.current_price) || 0;
    const raw = Number(prevPrices[String(h.id)]);
    const noPrev = !(raw > 0);
    const pP = noPrev ? pN : raw;
    const quote = String(h.currency || 'TRY').toUpperCase();
    nowTRY += fxToTRY(q * pN, quote, now);
    prevSumTRY += fxToTRY(q * pP, quote, prev);
    // Değer (nowTRY / prevSumTRY / totalEUR) kotasyonla kalır. Ayrım kur bazına göredir.
    const split = splitPriceAndFx({ quantity: q, priceNow: pN, pricePrev: pP, quote, basis: fxBasisCurrency(h), now, prev });
    if (!split.combined) fxTRY += split.fxEUR;
    rows.push({
      id: String(h.id), symbol: h.symbol,
      eur: split.combined ? split.netEUR : split.priceEUR,
      priceEUR: split.priceEUR, fxPartEUR: split.fxEUR,
      ...(split.combined ? { net: true } : {}),
      ...(noPrev ? { noPrev } : {}),
    });
  }
  rows.sort((a, b) => Math.abs(b.eur) - Math.abs(a.eur));
  const kasaNow = kasa?.nowTRY || 0, kasaPrev = kasa?.prevTRY || 0;
  // Kasa kapanışa yazıldıysa snapshot zaten kasayı içerir; ikinci kez eklenmez.
  const closeTRY = snapshotIncludesCash ? snapshotTRY : snapshotTRY + kasaPrev;
  const snapshotHoldingsTRY = snapshotIncludesCash ? snapshotTRY - kasaPrev : snapshotTRY;
  // Snapshot satılmış varlığı hâlâ taşıyorsa bugünkü adet kapanışı eksik kalır; iç satış farkı gap'e yazılmaz.
  const qtyGapTRY = kasa ? Math.max(0, snapshotHoldingsTRY - prevSumTRY) : 0;
  nowTRY += kasaNow;
  prevSumTRY += kasaPrev + qtyGapTRY;
  const fxEUR = fxTRY + (kasa?.fxEUR || 0);
  const gapEUR = (prevSumTRY - closeTRY) / prev.eur - flowEUR;
  const totalEUR = nowTRY / now.eur - closeTRY / prev.eur;
  const explainedEUR = rows.reduce((sum, row) => sum + row.eur, 0) + fxEUR + flowEUR + gapEUR;
  // qtyGap snapshot'taki eski adedi kapanışa geri yazar; canlı toplam ise düzeltilmiş adedi kullanır.
  // Aradaki fark veri düzeltmesidir, piyasa kârı değildir.
  const correctionEUR = totalEUR - explainedEUR;
  return { rows, fxEUR, flowEUR, gapEUR, correctionEUR, totalEUR };
}

/** Mevcut satırları yalnız ekranda gruplar; toplam ve kâr motoru değişmez. */
export function groupDailyBreakdown(b: DailyBreakdown) {
  const correctionEUR = b.correctionEUR || 0;
  return {
    marketEUR: b.rows.reduce((sum, row) => sum + row.eur, 0) + b.fxEUR + b.gapEUR,
    flowEUR: b.flowEUR,
    correctionEUR,
    totalEUR: b.totalEUR,
  };
}

/** Yalnız döküm için: liveEurGain'in akış cebiri; kâr motorunu değiştirmez.
 * Önceki döviz maliyetinin kur kayması, realize ve kasa ödemesi yeni alım değildir. */
export function breakdownFlowEUR(model: EurModel, inp: LiveGainInput): number | null {
  const last = model.lastSnapshot;
  if (!last || !(inp.eurNow > 0)) return null;
  const rateNow = (currency: string) => currency === 'TRY' ? 1
    : currency === 'EUR' ? inp.eurNow : currency === 'USD' ? inp.usdNow : Number(inp.otherNow?.[currency]) || 0;
  const daily = model.daily[model.daily.length - 1];
  const rateLast = (currency: string) => currency === 'EUR' ? daily?.eurRate || inp.eurNow
    : currency === 'USD' ? daily?.usdRate || inp.usdNow : Number(model.ratesAtLast?.[currency]) || 0;
  let investmentTRY = 0;
  for (const h of inp.holdings) {
    const rate = rateNow(String(h.currency || 'TRY').toUpperCase());
    if (!(rate > 0)) continue;
    const q = Number(h.quantity) || 0, price = Number(h.purchase_price) || 0;
    investmentTRY += q * price * rate;
  }
  const driftTRY = model.foreignCostsAtLast.reduce((sum, c) => {
    const currency = String(c.currency || '').toUpperCase();
    const now = rateNow(currency), prev = rateLast(currency);
    return now > 0 && prev > 0 ? sum + c.costNative * (now - prev) : sum;
  }, 0);
  const flowTRY = investmentTRY - last.totalInvestment - driftTRY - (inp.realizedTodayTRY || 0) - (inp.payoutTodayTRY || 0);
  return flowTRY / inp.eurNow;
}

/** İlk n satır + kalanların toplamı. */
export function topWithOthers(rows: BreakdownRow[], n = 5): { top: BreakdownRow[]; othersEUR: number; othersCount: number } {
  const rest = rows.slice(n);
  return { top: rows.slice(0, n), othersEUR: rest.reduce((s, r) => s + r.eur, 0), othersCount: rest.length };
}

/** price_history satırlarından, snapshot anına en yakın fiyat (±30 dk). */
export function closePricesAt(rows: { holding_id: string | null; price: number | string; recorded_at: string }[], atISO: string): Record<string, number> {
  const at = Date.parse(atISO); const best: Record<string, { p: number; d: number }> = {};
  for (const r of rows) {
    if (!r.holding_id) continue;
    const d = Math.abs(Date.parse(r.recorded_at) - at);
    if (!(d <= 30 * 60_000)) continue;
    if (!best[r.holding_id] || d < best[r.holding_id].d) best[r.holding_id] = { p: Number(r.price), d };
  }
  return Object.fromEntries(Object.entries(best).map(([k, v]) => [k, v.p]));
}
