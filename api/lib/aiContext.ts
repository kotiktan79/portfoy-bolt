import { readActiveSalary, type ActiveSalary } from '../../src/services/activeSalaryService.js';
// AI KATMANI — TEK BAĞLAM, TEK KURAL (2026-09-22, kullanıcı kararı: "küçült, işlem önerisi yok")
// Sohbet (api/chat.ts), günlük rapor (api/cron/daily-report.ts), plan (api/daily-plan.ts) ve araştırma
// (api/cron/ai-research.ts) buradan beslenir. Rakamlar EUR motorundan (api/lib/eurEngine = uygulamayla aynı
// fonksiyon); AI rakam ÜRETMEZ, açıklar. Prompt'ta elle yazılmış rakam YOK — hepsi motordan/politikadan türetilir.
import type { SupabaseClient } from '@supabase/supabase-js';
import { loadEurModel, fetchAll, fmtEUR, fmtSignedEUR, monthLabelTR, type EurSummary } from './eurEngine.js';
import { TARGET_ALLOCATION, allocationClassFor, isHouseMoney, CLASS_LABELS, type AllocationClass } from '../../src/config/portfolioPolicy.js';
import { POOL_CAP_EUR, MONTHLY_CAP_EUR, SALARY_SAFETY, INFLATION_EUR, summarizeEur } from '../../src/lib/eurPnl.js';
import { buildWeeklyPlan, euroCashEUR, vwcePriceEUR, instrumentPriceEUR, weeklyPlanCopy } from '../../src/lib/buyPlan.js';
import { applyOfficialDaily, applyOfficialMonths, buildOfficialPnlBook, type OfficialReportRow } from '../../src/lib/officialPnl.js';

export const AI_RULES = `ROLÜN: portföy AÇIKLAYICISI ve bilgi kaynağısın — portföy YÖNETİCİSİ değilsin.
YAPACAKLARIN: rakamları açıkla (neden bu ay eksi/artı, hangi varlık ne yaptı), piyasa/haber özetini Türkçe ver,
aşağıdaki ANOMALİLER listesini aynen bildir (kendin anomali üretme), kullanıcının sorusunu somut rakamla yanıtla.
YAPMAYACAKLARIN (KESİN):
- Alım/satım/trim/rebalans/"şunu artır, bunu azalt" ÖNERME. Haftalık alım planı aşağıda yazar; sen onu tekrar edersin, değiştirmezsin.
  Kullanıcı "ne alayım?" derse cevap: aşağıdaki haftalık planı aynen aktar; alım nakit yedek sonrası kullanılabilir tutarı aşmaz. V3YL ve XEON'a yeni alım yok. XEON ancak güvenli taraf %14 hedefinin altına inerse. €7.000 EUR nakit kenarda kalır. Başka araç önerme. IB01 yeni alınmaz.
- Maaş/kâr HESAPLAMA. Rakamlar motorun; sen aynen kullanırsın. "Güvenli/dengeli maaş", "$ hedef", "SWR ile" gibi kendi formülün YOK.
  "aylık tavan kadar maaş için ne gerekir?" gibi hedef hesabı sorulursa: uygulamadaki "Hedefe Ulaşma Planı" (FIRE) sayfasına yönlendir, kendi tahminini verme.
- TL fiyat kârını euro kârı gibi sunma. Tek ölçü EUR: TL ve USD'nin euro karşısındaki kur hareketi kâra dahildir.
- Fiziki altın satılmaz; BIST/TEFAS'a taze para konmaz; geçmiş işlemlere "hata" deme.
- Uydurma; verisi olmayan konuda "elimde veri yok" de. Türkçe, kısa, somut.`;

export interface WeekPlanRow { symbol: string; label: string; sharePct: number; amountEUR: number; instruction: string; detail: string; units: number | null }
export interface AiContext { text: string; eur: EurSummary; weekPlan: WeekPlanRow[]; anomalies: string[]; trancheEUR: number; salary: ActiveSalary }

type H = {
  id: string | number; symbol: string; asset_type: string; currency: string | null;
  quantity: number; current_price: number; purchase_price: number; maturity_date?: string | null;
  price_notes?: string | null; house_money?: boolean | null;
  manual_price?: boolean | null; manual_price_updated_at?: string | null;
};

async function loadOpenHoldings(supabase: SupabaseClient): Promise<H[]> {
  const withFlag = 'id,symbol,asset_type,currency,quantity,current_price,purchase_price,maturity_date,price_notes,house_money,manual_price,manual_price_updated_at';
  const first = await supabase.from('holdings').select(withFlag).gt('quantity', 0);
  if (!first.error) return (first.data || []) as H[];
  if (!/house_money|column|schema cache/i.test(first.error.message)) throw new Error(`aiContext holdings: ${first.error.message}`);
  const second = await supabase.from('holdings').select('id,symbol,asset_type,currency,quantity,current_price,purchase_price,maturity_date,price_notes,manual_price,manual_price_updated_at').gt('quantity', 0);
  if (second.error) throw new Error(`aiContext holdings: ${second.error.message}`);
  return (second.data || []) as H[];
}

// Haftalık plan (2026-10-27): EUR nakitten €1.000, tamamı VWCE. Ayrıntı src/lib/buyPlan.ts.
// USD üzerinden çapraz kurlar (src/lib/fx.ts USD_CROSS ile aynı) — RUB/RON/CHF'nin TRY kur satırı yok
const USD_CROSS: Record<string, number> = { RUB: 86, RON: 4.52, CHF: 0.81, GBP: 1 / 1.27 };
// Günlük snapshot cron'u 18:00 UTC'de UTC tarihiyle yazar (vercel.json: daily-snapshot '0 18 * * *' — değişirse burayı da değiştir)
// → o saatten önce "bugünün snapshot'ı" beklenemez
export const SNAPSHOT_CRON_UTC_HOUR = 18;
export function expectedSnapshotDay(now: Date): string {
  const d = new Date(now.getTime());
  if (d.getUTCHours() < SNAPSHOT_CRON_UTC_HOUR || (d.getUTCHours() === SNAPSHOT_CRON_UTC_HOUR && d.getUTCMinutes() < 15)) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

const STALE_DAYS = 10;          // fiyat bu kadar gündür değişmemişse bayat
const PRICE_WINDOW_DAYS = 45;   // price_history tarama penceresi
const NO_BUY_DAYS = 28;         // panel 'Son 28 günde kayıtlı ALIM yok' ile aynı eşik

export interface PriceRow { symbol: string; price: number | string; recorded_at: string }
/** Bayat fiyat = fiyatın GERÇEKTEN değişmediği gün sayısı (price_history; cron her gün her sembole satır yazar).
 *  Pencere boyunca hiç değişmemiş fiyat da bayattır (atLeast=true: gerçek süre pencereden uzun olabilir);
 *  pencereye son STALE_DAYS içinde giren (yeni) sembol days<=STALE_DAYS koşuluyla doğal olarak elenir. Saf; test edilir. */
export function stalePrices(rows: PriceRow[], now: Date, staleDays = STALE_DAYS): Map<string, { days: number; atLeast: boolean }> {
  const lastChange = new Map<string, string>(); const lastPrice = new Map<string, number>(); const firstSeen = new Map<string, string>();
  for (const r of rows) {
    const d = String(r.recorded_at).slice(0, 10); const pr = Number(r.price);
    if (!firstSeen.has(r.symbol)) { firstSeen.set(r.symbol, d); lastChange.set(r.symbol, d); lastPrice.set(r.symbol, pr); continue; }
    if (Math.abs(pr - (lastPrice.get(r.symbol) ?? pr)) > 1e-9) { lastChange.set(r.symbol, d); lastPrice.set(r.symbol, pr); }
  }
  const daysAgo = (day: string) => Math.round((now.getTime() - new Date(day + 'T00:00:00Z').getTime()) / 86400000);
  const out = new Map<string, { days: number; atLeast: boolean }>();
  for (const [sym, lc] of lastChange) {
    const fs = firstSeen.get(sym)!;
    const days = daysAgo(lc);
    if (days <= staleDays) continue;
    // days>staleDays zaten sağlandı; fs===lc ise pencere boyunca hiç değişmemiş (gerçek süre daha uzun olabilir)
    out.set(sym, { days, atLeast: fs === lc });
  }
  return out;
}

export async function buildAiContext(supabase: SupabaseClient, todayStr: string, now: Date = new Date()): Promise<AiContext> {
  const since = new Date(now.getTime() - PRICE_WINDOW_DAYS * 86400000).toISOString();
  const buySince = new Date(now.getTime() - NO_BUY_DAYS * 86400000).toISOString().slice(0, 10);
  const [model, holdRes, cashRes, phRows, buyRes, officialRows] = await Promise.all([
    loadEurModel(supabase),
    loadOpenHoldings(supabase),
    supabase.from('cash_balances').select('currency,balance').gt('balance', 0),
    // fetchAll: PostgREST max_rows=1000 tavanı (45 gün × 26 sembol > 1000 satır) — tek .range() kesiyordu
    fetchAll<{ symbol: string; price: number; recorded_at: string }>('price_history', () => supabase.from('price_history').select('symbol,price,recorded_at').gte('recorded_at', since).order('recorded_at', { ascending: true }).order('id', { ascending: true })),
    supabase.from('transactions').select('id', { count: 'exact', head: true }).eq('transaction_type', 'buy').gte('transaction_date', buySince),
    fetchAll<OfficialReportRow>('daily_reports', () => supabase.from('daily_reports').select('report_date,pnl_eur_day,pnl_eur_mtd').order('report_date', { ascending: false })).catch(() => [] as OfficialReportRow[]),
  ]);
  const book = buildOfficialPnlBook(officialRows);
  model.daily = applyOfficialDaily(model.daily, book);
  model.months = applyOfficialMonths(model.months, book);
  const eur = summarizeEur(model, todayStr.slice(0, 7));
  // Motor boşsa (snapshot/kur yok) uydurma rakam üretme — chat/daily-plan/daily-report bu hatayı yakalayıp "veri yok" der
  if (!eur.asOf || !(eur.eurRate > 0) || !(eur.usdRate > 0)) throw new Error(`EUR motoru: snapshot/kur serisi yok (asOf=${eur.asOf || '—'})`);
  const holdings = holdRes;
  const E = eur.eurRate, U = eur.usdRate;
  const fx = (c: string | null) => { const cur = String(c || 'TRY').toUpperCase(); return cur === 'USD' ? U : cur === 'EUR' ? E : USD_CROSS[cur] ? U / USD_CROSS[cur] : 1; };
  const valEUR = (h: H) => (Number(h.quantity) || 0) * (Number(h.current_price) || 0) * fx(h.currency) / E;
  // Kasa ve Ev Parası payda dışı (uygulama RebalancePlan ile aynı).
  const houseEUR = holdings.filter(isHouseMoney).reduce((s, h) => s + valEUR(h), 0);
  const inv = holdings.filter(h => h.asset_type !== 'cash' && !isHouseMoney(h));
  const total = inv.reduce((s, h) => s + valEUR(h), 0);
  if (!(total > 0)) throw new Error('aiContext: portföyde değerlenmiş pozisyon yok');
  const byClass: Partial<Record<AllocationClass, number>> = {};
  for (const h of inv) {
    const c = allocationClassFor(h);
    if (!c) continue;
    byClass[c] = (byClass[c] || 0) + valEUR(h);
  }

  // HAFTALIK PLAN: €1.000 EUR nakit → VWCE. trancheEUR = haftalık dilim (aylık hız kalktı).
  const safePct = total > 0 ? (100 * (byClass.safe || 0)) / total : null;
  const plan = buildWeeklyPlan({
    euroCashEUR: euroCashEUR(holdings),
    safePct,
    vwcePriceEUR: vwcePriceEUR(holdings, E),
    xeonPriceEUR: instrumentPriceEUR(holdings, 'XEON', E),
  });
  const copy = weeklyPlanCopy(plan);
  const labels: Record<string, string> = { VWCE: 'Küresel hisse ETF', XEON: 'Para piyasası' };
  const weekPlan: WeekPlanRow[] = plan.buyEUR > 0 ? [{
    symbol: plan.destination,
    label: labels[plan.destination],
    sharePct: 100,
    amountEUR: plan.buyEUR,
    units: plan.units,
    instruction: copy.weekLine,
    detail: `${copy.unitsLine} ${copy.cashLine} ${copy.holdLine}`,
  }] : [];
  const trancheEUR = plan.buyEUR;
  const cashEUR = byClass.currency || 0;
  const kasa = (cashRes.data || []).map((c: { currency: string; balance: number }) => `${c.currency} ${Math.round(Number(c.balance)).toLocaleString('tr-TR')}`).join(', ');

  // Anomaliler (AI'nın bildireceği, kendi üretmeyeceği) — hepsi deterministik
  const anomalies: string[] = [];
  if (!eur.health.ok) anomalies.push(`Kur serisi ${eur.health.lastEurRateDay}'de bitiyor, snapshot ${eur.health.lastSnapDay} — EUR rakamları güvenilmez olabilir.`);
  const expected = expectedSnapshotDay(now);
  if (eur.asOf < expected) anomalies.push(`Snapshot eksik: son ${eur.asOf}, beklenen ${expected} — rakamlar ${eur.asOf} kapanışına ait.`);
  const stale = stalePrices(phRows, now);
  for (const h of inv) {
    if (h.asset_type === 'currency' || valEUR(h) < 500) continue;
    if (h.manual_price === true) {
      const entered = h.manual_price_updated_at ? Date.parse(String(h.manual_price_updated_at)) : NaN;
      if (Number.isFinite(entered) && (now.getTime() - entered) / 86400000 <= STALE_DAYS) continue;
    }
    const st = stale.get(h.symbol); if (!st) continue;
    anomalies.push(`${h.symbol} fiyatı ${st.atLeast ? 'en az ' : ''}${st.days} gündür değişmemiş (€${Math.round(valEUR(h)).toLocaleString('de-DE')}) — elle güncelle.`);
  }
  // VADE KONTROLÜ (2026-09-28): eskiden tek sembol elle yazılıydı ve US900123CJ75 5,5 ay hayalet durdu (€1.685).
  // Artık maturity_date üzerinden GENEL: vadesi geçmiş ama açık duran pozisyon + 30 gün içinde yaklaşan vade.
  const todayMs = new Date(todayStr + 'T00:00:00Z').getTime();
  for (const h of inv) {
    const m = h.maturity_date ? String(h.maturity_date).slice(0, 10) : '';
    if (!m) continue;
    const days = Math.round((new Date(m + 'T00:00:00Z').getTime() - todayMs) / 86400000);
    if (days < 0) anomalies.push(`${h.symbol} vadesi ${m} (${-days} gün önce) GEÇMİŞ ama pozisyon açık (€${Math.round(valEUR(h)).toLocaleString('de-DE')}) — itfa oldu mu, ekstre kontrolü.`);
    else if (days <= 30) anomalies.push(`${h.symbol} vadesi ${m} — ${days} gün kaldı (€${Math.round(valEUR(h)).toLocaleString('de-DE')}). İtfa gününde ana parayı ve kapanışı işle.`);
  }
  if (!buyRes.error && (buyRes.count ?? 0) === 0) anomalies.push(`Son ${NO_BUY_DAYS} günde kayıtlı ALIM yok — haftalık €1.000 VWCE planı için alım girilmemiş olabilir.`);

  const alloc = (Object.keys(TARGET_ALLOCATION) as AllocationClass[]).map(t => {
    const note = t === 'commodity' ? ' (fiziki, satılmaz)' : TARGET_ALLOCATION[t].target === 0 ? ' (planda yok, alım yok)' : '';
    return `${CLASS_LABELS[t]}: %${(100 * (byClass[t] || 0) / total).toFixed(0)} → hedef %${TARGET_ALLOCATION[t].target}${note}`;
  }).join(' · ');
  const top = [...inv].sort((a, b) => valEUR(b) - valEUR(a)).slice(0, 15)
    .map(h => `${h.symbol} (${h.asset_type}): €${Math.round(valEUR(h)).toLocaleString('de-DE')}, ağırlık %${(100 * valEUR(h) / total).toFixed(1)}`).join('\n');
  const m = eur.mtd, lf = eur.lastFull;
  // Güvenilir seriden (RELIABLE_FROM, Nisan 2026) bu yana toplam — motorun kapanmış+açık ay satırlarından
  const sinceStart = model.months.length ? model.months[0].month : '';
  const sinceNominal = model.months.reduce((s, r) => s + r.gainEUR, 0);
  const sinceReal = model.months.reduce((s, r) => s + r.realGainEUR, 0);
  const nextYM = (() => { const y = Number(todayStr.slice(0, 4)), mo = Number(todayStr.slice(5, 7)); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; })();
  // Havuz/maaş cümleleri Telegram (api/lib/telegram.ts) ve Kâr Cüzdanı ile AYNI mantık: devreden, sıfırlama, ön izleme
  const carryIn = m?.carryInEUR ?? eur.poolEUR;
  const salary = await readActiveSalary(supabase, todayStr.slice(0, 7), holdings as unknown as import('../../src/lib/supabase.js').Holding[]);
  const poolLines = salary.plan ? [
    `${salary.plan.year} DİNAMİK MAAŞ: ${fmtEUR(salary.plan.monthlyEUR)}/ay · portföyden ${fmtEUR(salary.plan.fromPortfolioEUR)} + kasadan ${fmtEUR(salary.plan.fromKasaEUR)}`,
    `Maaş başlangıcı ${salary.salaryStartMonth}. ${salary.plan.fixed ? 'Yılın maaşı sabit.' : 'Maaş ön izlemesi; henüz sabitlenmedi.'}`,
    ...(salary.plan.noRealRaise ? ['Geçen yıl portföy düştü, bu yıl reel artış yok'] : []),
  ].join('\n') : [
    `KÂR HAVUZU (kapanmış aylardan): ${fmtSignedEUR(eur.poolEUR)} · ŞU AN ÇEKİLEBİLİR MAAŞ: ${fmtEUR(eur.entitlementEUR)} (havuz × ${String(SALARY_SAFETY).replace('.', ',')}, aylık tavan ${fmtEUR(MONTHLY_CAP_EUR)}, havuz tavanı ${fmtEUR(POOL_CAP_EUR)})`,
    m?.carryResetApplied
      ? `Bu ay (${monthLabelTR(m.month)}) devreden açık SIFIRLANDI (Nisan 2026 öncesi kâr yastığı kuralı, kullanıcı kararı 2026-09-20): eski açık devretmez, maaş bu aydan itibaren yeni kârdan.`
      : carryIn < 0
        ? `Bu aya devreden açık: ${fmtSignedEUR(carryIn)} — önce bu kapanır, sonra maaş oluşur. Zarar devreder.`
        : `Bu aya devreden havuz: ${fmtSignedEUR(carryIn)}. Zarar devreder, havuz tavana (${fmtEUR(POOL_CAP_EUR)}) kadar devreder.`,
    ...(m?.withdrawnEUR ? [`Bu ay çekilen: ${fmtEUR(m.withdrawnEUR)} → KALAN HAK: ${fmtEUR(Math.max(0, eur.entitlementEUR - m.withdrawnEUR))} (Kâr Cüzdanı 'Kalan hak' ile aynı)`] : []),
    `${monthLabelTR(nextYM)} maaş ÖN İZLEME (bu ayın birikimi ay kapanınca hak olur, ay sonuna kadar değişir): ${fmtEUR(m?.salaryEUR || 0)}`,
  ].join('\n');

  const text = `PORTFÖY (${todayStr}, tek ölçü EUR, kasa hariç):
Servet: ${fmtEUR(eur.wealthEUR)} (≈ ₺${Math.round(eur.wealthTRY).toLocaleString('tr-TR')}, EUR/TRY ${E.toFixed(2)}) · son snapshot ${eur.asOf}
Kâr: son gün ${fmtSignedEUR(eur.dayGainEUR)} (%${eur.dayGainPct.toFixed(2)}) · son 7 gün ${fmtSignedEUR(eur.weekGainEUR)} · bu ay (${m ? monthLabelTR(m.month) : '—'}) kâr ${fmtSignedEUR(m?.gainEUR || 0)} (enflasyon payı yıl sonunda YALNIZ Tan onaylarsa düşülür; bu ay düşülen −${fmtEUR(m?.inflationEUR || 0)}${(m?.inflationAwaitingApprovalEUR ?? 0) > 0 ? `; onay bekleyen ~${fmtEUR(m?.inflationAwaitingApprovalEUR || 0)}` : ''})
Geçen ay (${lf ? monthLabelTR(lf.month) : '—'}): nominal ${fmtSignedEUR(lf?.gainEUR || 0)}, reel ${fmtSignedEUR(lf?.realGainEUR || 0)}
Güvenilir seri başından (${sinceStart ? monthLabelTR(sinceStart) : '—'}) bu yana: nominal ${fmtSignedEUR(sinceNominal)}, reel ${fmtSignedEUR(sinceReal)} (öncesi için günlük veri yok — rakam verme)
${poolLines}
Kâr tanımı: euro servet artışı − para giriş/çıkışı. Tan Romanya'da euro harcar; TL ve USD'nin euro karşısındaki kur hareketi kârdır. Enflasyon payı %${(INFLATION_EUR * 100).toLocaleString('tr-TR')}/yıl (ayarlardan değişir), açık ayda gün oranında servetten düşülür.

DAĞILIM vs HEDEF: ${alloc}
Getirisiz nakit: ${fmtEUR(cashEUR)} (%${(100 * cashEUR / total).toFixed(0)}) — asıl "ölü sermaye" budur.
EV PARASI (hedef ve dengeleme dışı, kasadan ayrı): ${fmtEUR(houseEUR)}
KASA (portföy DIŞI, yastık): ${kasa || 'yok'}

HAFTALIK ALIM PLANI: ${copy.weekLine} ${copy.unitsLine} ${copy.cashLine} ${copy.holdLine} Kaynak yalnız EUR nakit. IB01 yeni alınmaz. Altın satılmaz. Kasa ve Ev Parası dengelemeye girmez.

POZİSYONLAR (EUR, ilk 15):
${top}

ANOMALİLER: ${anomalies.length ? anomalies.join(' | ') : 'yok'}`;

  return { text, eur, weekPlan, anomalies, trancheEUR, salary };
}
