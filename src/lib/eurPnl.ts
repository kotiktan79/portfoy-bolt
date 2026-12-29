import type { InflationDecisions } from './inflationDecision.js';
import { computeDailyMovers, type DailyMover } from './dailyMovers.js';
import { fxBasisCurrency, splitPriceAndFx } from './fxBasis.js';
import { cashAtClose, cashValueTRY, kasaFxEUR, snapshotIncludesCash, type CashBal, type CashTx, type TryRates } from './kasaDailyWealth.js';
// EURO BAZLI KÂR — TEK CETVEL (2026-09-19, standart araştırması + kullanıcı kararı)
//
// Dayanak: GIPS 2020 (dönem kârı = servet farkı − dış akış; tek raporlama para birimi),
// IAS 21 para 9 (fonksiyonel para = harcamaların yapıldığı para → kullanıcı EUR harcıyor),
// IAS 29 (TL hiperenflasyonist, nominal TL kâr geçersiz), Conceptual Framework 8.7
// (enflasyonu aşan kısım kârdır). Kullanıcı kararı 2026-09-19: tek EUR cetveli.
// 2026-11-30'dan itibaren kasa (cash_balances) günlük kapanış servetine dahildir.
// Enflasyon varsayılanı %3/yıl, sahip ayardan değiştirir.
//
//   g_t (EUR) = V_t/e_t − V_{t−1}/e_{t−1} − F_t/e_t
//   V = snapshot total_value (TL). e = o günün snapshot anındaki EURO fiyatı
//   (price_history, created_at + 10 dk). Yoksa exchange_rates_daily.
//   2026-11-30 öncesi V kasayı içermez; F_t = Δmaliyet − kurDrift − realize − kasa payout.
//   2026-11-30 ve sonrası V = holdings + cash_balances. Alım/satım/transfer iç harekettir;
//   F_t yalnız gerçek yatırma − çekmedir. Kasaya düşen temettü servette kalır, akış değildir.
//   Aylık kâr G = Σ g_t (para girişi/çıkışı ve veri düzeltmesi kâr DEĞİLDİR).
//   Enflasyon payı (kullanıcı kararı 2026-10-30): her ay PEŞİN düşülmez. Ay ay birikir
//   (M = W_baş × ((1+π)^(1/12) − 1)) ve YIL SONUNDA (Aralık satırında) bir kez düşülür.
//   Aralık dışı ayda G^r = G ; Aralık'ta G^r = G − (o yılın biriken payı).
//   Havuz: C_m = C_{m−1} + G^r ; çekilebilir D_m = max(0, C_m) ; maaş = min(tavan, 0,85 × D_m)

export const RELIABLE_FROM = '2026-04-06';   // EUR/USD 'api' kur serisinin başladığı gün — uygulama ve cron TEK kaynak
export const INFLATION_EUR = 0.03;           // varsayılan yıllık euro enflasyon; portfoy_bolt_salary_policy.inflation_annual ezebilir
export const ROW_CAP = 1000;                  // PostgREST max_rows — sayfalama adımı (fetchAll)
export const TZ = 'Europe/Bucharest';         // kullanıcının yaşadığı yer: ay sınırları buna göre

/** Verilen anın YYYY-AA'sı, kullanıcının saat diliminde (UTC ayın 1'inde saat farkıyla bir ay geri atıyordu) */
export function ymInTZ(now: Date = new Date(), tz: string = TZ): string {
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit' }).formatToParts(now);
  const y = p.find(x => x.type === 'year')!.value, m = p.find(x => x.type === 'month')!.value;
  return `${y}-${m}`;
}
/** YYYY-AA → bir önceki takvim ayı */
export function prevYMOf(ym: string): string {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`;
}
/** Bir anın kullanıcı saat dilimindeki YYYY-AA-GG'si */
export function dayInTZ(d: Date | string, tz: string = TZ): string {
  const dt = typeof d === 'string' ? new Date(d) : d;
  if (Number.isNaN(dt.getTime())) return '';     // bozuk tarih render'ı çökertmesin
  const p = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(dt);
  const g = (t: string) => p.find(x => x.type === t)!.value;
  return `${g('year')}-${g('month')}-${g('day')}`;
}

export interface SnapPoint { date: string; totalValue: number; totalInvestment: number; createdAt?: string }

/** closePricesOn ile aynı pencere: gün başı (UTC) … snapshot created_at + 10 dk. Son kayıt kazanır. */
export const SNAPSHOT_FX_GRACE_MS = 10 * 60 * 1000;

export function priceAtSnapshot(
  rows: Array<{ symbol: string; price: number | string; recorded_at: string }>,
  symbols: string[],
  day: string,
  createdAt?: string | null,
): number | null {
  const baseMs = createdAt ? new Date(createdAt).getTime() : new Date(`${day}T18:00:00Z`).getTime();
  if (!Number.isFinite(baseMs)) return null;
  const until = baseMs + SNAPSHOT_FX_GRACE_MS;
  const start = new Date(`${day}T00:00:00.000Z`).getTime();
  const want = new Set(symbols.map(s => s.toUpperCase()));
  let bestT = -Infinity;
  let best: number | null = null;
  for (const r of rows) {
    if (!want.has(String(r.symbol || '').toUpperCase())) continue;
    const t = new Date(r.recorded_at).getTime();
    if (!Number.isFinite(t) || t < start || t > until) continue;
    const p = Number(r.price);
    if (!Number.isFinite(p) || p <= 1) continue;
    if (t >= bestT) { bestT = t; best = p; }
  }
  return best;
}

function snapshotFxOverrides(
  snaps: SnapPoint[],
  rows: Array<{ symbol: string; price: number | string; recorded_at: string }>,
  symbols: string[],
): Array<{ recorded_at: string; rate: number }> {
  const out: Array<{ recorded_at: string; rate: number }> = [];
  for (const s of snaps) {
    const px = priceAtSnapshot(rows, symbols, s.date, s.createdAt);
    if (px != null) out.push({ recorded_at: s.date, rate: px });
  }
  return out;
}
export interface RateSeries { rateAt(date: string): number }

/** minRate: geçerli sayılan alt sınır. Varsayılan 1 — EUR/USD/TRY kurları için "bozuk 1.0 yer tutucusunu at" demek.
 *  RUB/RON gibi 1'in ALTINDA seyreden birimlerde 1 vermek seriyi tamamen siler (2026-09-27: ruble kuru 0,58 olduğu için
 *  sessizce düşüyordu, test yakaladı) → o birimler için küçük bir sınır geçilmeli. */
export function makeRateSeries(points: Array<{ date: string; rate: number }>, fallback: number, minRate = 1): RateSeries {
  const sorted = [...points].filter(p => Number.isFinite(p.rate) && p.rate > minRate).sort((a, b) => a.date.localeCompare(b.date));
  return {
    rateAt(date: string): number {
      let best = 0;
      for (const p of sorted) { if (p.date <= date) best = p.rate; else break; }
      if (best > minRate) return best;
      return sorted.length ? sorted[0].rate : fallback;
    },
  };
}

/** TL karşılığı kuru 1'in altında seyreden birimler için güvenli alt sınır (RUB ≈ 0,58, RON ≈ 10,6 ama garanti yok). */
export const MIN_RATE_MINOR = 1e-6;

/** Döviz cinsi maliyetlerin kur-drift'i (TL): Σ maliyet_native × (k_t − k_{t−1}) */
// 2026-09-27: para birimi serbest. Eskiden yalnız 'USD'|'EUR' idi; RUB/RON/GBP/CHF cinsi bir pozisyon
// açılsaydı drift hesabı onu sessizce EUR sanacaktı. Seriler dışarıdan gelir (series param).
export interface ForeignCost { currency: string; costNative: number }
export function fxDriftTRY(
  costs: ForeignCost[], prevDate: string, date: string,
  series: (ccy: string) => RateSeries | null,
): number {
  let d = 0;
  for (const c of costs) {
    const s = series(c.currency);
    if (!s) continue;                                   // kuru bilinmeyen birim: drift 0 (health'te uyarı çıkar)
    d += c.costNative * (s.rateAt(date) - s.rateAt(prevDate));
  }
  return d;
}

export function eurGainBetween(
  a: SnapPoint, b: SnapPoint, eur: RateSeries,
  opts: { realizedTRY?: number; fxDriftTRY?: number; payoutTRY?: number; externalFlowTRY?: number } = {},
): number {
  const ea = eur.rateAt(a.date), eb = eur.rateAt(b.date);
  const wealth = b.totalValue / eb - a.totalValue / ea;
  // externalFlowTRY: kasa kapanışa dahilken yalnız yatırma − çekme. İç alım/satım akış değildir.
  // payoutTRY (2026-09-27): temettü/kupon portföyden ÇIKTIYSA (kasaya geçtiyse) bu bir akıştır, zarar değil.
  // Ödeme günü hissenin fiyatı düşer → servet azalır; aynı tutar akıştan düşülünce kâr etkisi 0 olur.
  const flowTRY = opts.externalFlowTRY != null
    ? opts.externalFlowTRY
    : (b.totalInvestment - a.totalInvestment) - (opts.fxDriftTRY || 0) - (opts.realizedTRY || 0) - (opts.payoutTRY || 0);
  return wealth - flowTRY / eb;
}

/** Günlük yüzde: TABAN = önceki snapshot gününün serveti. Ekran, cron ve e-posta bunu kullanır. */
export const dayPct = (gainEUR: number, prevWealthEUR: number | undefined) =>
  prevWealthEUR && prevWealthEUR > 0 ? (100 * gainEUR) / prevWealthEUR : 0;

export interface DailyGain { date: string; gainEUR: number; wealthEUR: number }

export function dailyEurGains(
  snaps: SnapPoint[], eur: RateSeries,
  realizedByDay: Map<string, number>, driftByDay: Map<string, number>,
  payoutByDay?: Map<string, number> | null,
): DailyGain[] {
  const s = [...snaps].sort((x, y) => x.date.localeCompare(y.date));
  const out: DailyGain[] = [];
  for (let i = 0; i < s.length; i++) {
    const wealthEUR = s[i].totalValue / eur.rateAt(s[i].date);
    if (i === 0) { out.push({ date: s[i].date, gainEUR: 0, wealthEUR }); continue; }
    out.push({
      date: s[i].date, wealthEUR,
      gainEUR: eurGainBetween(s[i - 1], s[i], eur, {
        realizedTRY: realizedByDay.get(s[i].date) || 0,
        fxDriftTRY: driftByDay.get(s[i].date) || 0,
        payoutTRY: payoutByDay?.get(s[i].date) || 0,
      }),
    });
  }
  return out;
}

export interface MonthRow {
  month: string; firstDate: string; lastDate: string;
  carryResetApplied?: boolean;   // bu ayda devreden açık sıfırlandı (yastık kuralı)
  startWealthEUR: number; endWealthEUR: number;
  gainEUR: number;            // nominal
  /** Bu ay DÜŞÜLEN enflasyon payı. Yalnız yıl sonu (Aralık) satırında dolu: o yılın biriken payı. Diğer aylarda 0. */
  inflationEUR: number;
  /** gain − inflationEUR. Aralık dışında = gainEUR (enflasyon yıl sonuna kadar düşülmez). */
  realGainEUR: number;
  /** Bu ayın enflasyon payı (bilgi için; bu ay düşülmez, yıl sonuna birikir). */
  inflationAccruedEUR?: number;
  /** Bu yıl şimdiye kadar biriken, henüz düşülmemiş pay (bu ay dahil). Yıl sonu satırında düşüldüğü için 0. */
  inflationPendingEUR?: number;
  /** Yıl sonunda düşülmesi beklenen toplam pay: biriken + kalan aylar × (ay sonu servet × aylık oran). */
  inflationYearEndEstimateEUR?: number;
  /** Bu satırda yıl sonu enflasyon payı düşüldü (yalnız sahip onayladıysa) */
  yearEndInflationApplied?: boolean;
  /** Yalnız yılın son satırında: o yılın kararı. 'pending' = henüz karar yok, hiçbir şey düşülmedi. */
  inflationDecision?: 'approved' | 'declined' | 'pending';
  /** Yalnız yılın son satırında: Σ ay başı servet × gün oranı (son ay tam). Tutar = taban × aylık oran. */
  inflationYearBaseEUR?: number;
  /** Yalnız yılın son satırında: ayardaki oranla yılın tam payı (bilgi). */
  inflationYearAmountEUR?: number;
  /** Karar yoksa: onay bekleyen pay (düşülmedi). */
  inflationAwaitingApprovalEUR?: number;
  carryInEUR: number;         // ay başı devreden açık (≤0)
  withdrawableEUR: number;    // max(0, carryIn + realGain)
  carryOutEUR: number;        // ay sonu bakiye: havuz (+, tavanlı) ya da devreden açık (−)
  salaryEUR: number;          // min(aylık tavan, 0,85 × havuz)
  withdrawnEUR?: number;      // o ay gerçekten çekilen maaş
  poolSpilloverEUR?: number;  // havuz tavanını aşıp portföyde kalan kısım
  /** Snapshot'ı hiç olmayan takvim ayı: kâr 0, enflasyon yine düşülür */
  gapFilled?: boolean;
  /** Bu ayın snapshot'ları arasındaki en uzun boşluk (gün). Hafta sonu 1–2 gündür. */
  maxHoleDays?: number;
  /** İçinde bulunulan ay: enflasyon gün sayısına bölündü */
  openMonth?: boolean;
}

/** YYYY-AA ayının gün sayısı */
export function daysInCalendarMonth(ym: string): number {
  const y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7));
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/** Açık ayda gün/ay; kapanmış ayda 1. `today` YYYY-AA-GG. */
export function inflationFraction(month: string, today?: string | null): number {
  if (!today || today.slice(0, 7) !== month) return 1;
  const dim = daysInCalendarMonth(month);
  const day = Number(today.slice(8, 10));
  if (!Number.isFinite(day) || day <= 0 || !dim) return 1;
  return Math.min(day, dim) / dim;
}

/** (from, to) arasındaki takvim ayları, uçlar hariç. */
export function monthsBetween(fromYM: string, toYM: string): string[] {
  const out: string[] = [];
  let y = Number(fromYM.slice(0, 4)), m = Number(fromYM.slice(5, 7));
  const step = () => { m += 1; if (m === 13) { m = 1; y += 1; } return `${y}-${String(m).padStart(2, '0')}`; };
  let cur = step();
  while (cur < toYM) { out.push(cur); cur = step(); }
  return out;
}

function daySpan(a: string, b: string): number {
  return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 86400000);
}

/** 0–0,25 dışı ya da boş değer varsayılana döner. Ayar sütunu henüz yoksa da bu kullanılır. */
export function normalizeInflation(raw: unknown, fallback = INFLATION_EUR): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0 || n > 0.25) return fallback;
  return n;
}

export const SALARY_SAFETY = 0.85;

// ZARAR DEVRİ SIFIRLAMA (kullanıcı kararı 2026-09-20, seçenek A: "açığı sıfırla, maaş yeni kârdan")
// Gerekçe: ömür boyu EUR kâr +€18.219'un ~€18.0k'sı 6 Nisan 2026 ÖNCESİNDE oluştu (günlük seri o gün başlıyor;
// öncesinde 3,5 ay veri boşluğu ve doğrulanamayan Şubat kayıtları var). Nisan–Ağustos'un −€3.692'lik reel açığı
// o kazanılmış yastıkla karşılanmış sayılır; ana para yenmez. Bu aydan itibaren kural aynen işler: zarar yine devreder.
export const CARRY_RESET_MONTH = '2026-09';

// KÂR HAVUZU (kullanıcı kararı 2026-09-20): zarar devrediyordu ama artıda kalan kâr devretmiyordu — asimetrikti.
// Artık tek bakiye: her ay reel kâr eklenir, çekilen düşülür. Artı bakiye TAVANA kadar devreder (havuz),
// tavanı aşan kısım portföyde kalır ve çalışmaya devam eder.
// TAVAN €12.000 (kullanıcı kararı 2026-09-22; eskiden €3.000): kuralda ayların ~%85'i €0 verir, gelir nadir iyi aylardan gelir;
// €3.000 tavan tam o ayları kesiyordu (+%5'lik ay ≈ €8.850 reel kâr → €5.850 bir daha maaş olamıyordu). 12 aylık maaş = bir iyi yıl
// bir kötü yılı taşır. "Düşüşte toplu çekim" endişesini aylık tavan (MONTHLY_CAP_EUR) zaten çözer. Panel server.mjs aynı sabit.
export const POOL_CAP_EUR = 12000;       // ≈12 aylık geçim (aylık tavan × 12)
export const MONTHLY_CAP_EUR = 1000;     // geçim planı: aylık üst sınır

/** Şu an çekilebilecek maaş: havuzun %85'i, aylık tavanla sınırlı.
 *  TEK KAYNAK — cüzdan, cron, e-posta, Telegram ve panel aynı fonksiyonu kullanır.
 *  Taban KAPANMIŞ son ayın havuzudur: bitmemiş ayın kârı henüz geri dönebilir, ona karşı ödeme yapılmaz. */
export const entitlementEUR = (poolEUR: number, safety = SALARY_SAFETY, monthlyCap = MONTHLY_CAP_EUR) =>
  Math.min(monthlyCap, safety * Math.max(0, poolEUR));

/** Kalan hak. Havuz çekimleri zaten düşülmüş bakiyedir; burada yalnız bu ayın, çekim günündeki euro tutarı düşülür. */
export function remainingEntitlementEUR(poolCarryOutEUR: number, thisMonthWithdrawnEUR: number): number {
  return Math.max(0, entitlementEUR(poolCarryOutEUR) - Math.max(0, thisMonthWithdrawnEUR));
}

export interface MonthlyOpts {
  safety?: number;                       // 0,85 güvenlik payı
  carryResetFrom?: string | null;        // zarar devri sıfırlama ayı
  poolCapEUR?: number;                   // havuz tavanı: üstü portföyde kalır, çalışmaya devam eder
  monthlyCapEUR?: number;                // aylık çekim tavanı (geçim planı)
  withdrawnByMonth?: Map<string, number> | null;   // o ay gerçekten çekilen maaş (EUR) — havuzdan düşer
  /** Bükreş günü YYYY-AA-GG. Bu ayın enflasyonu gün/ay oranında alınır. */
  today?: string | null;
  /** Arada snapshot'ı olmayan takvim ayına da tam ay enflasyonu yaz. */
  fillGapMonths?: boolean;
  /** Yıl → sahibin enflasyon kararı. Karar olmayan yılda HİÇBİR ŞEY düşülmez. */
  inflationDecisions?: InflationDecisions | null;
}

export function monthlyRows(daily: DailyGain[], annualInflation: number, opts: MonthlyOpts | number = {}, carryResetFromLegacy: string | null = CARRY_RESET_MONTH): MonthRow[] {
  // Eski imza (safety, carryResetFrom) geriye dönük desteklenir
  const o: MonthlyOpts = typeof opts === 'number' ? { safety: opts, carryResetFrom: carryResetFromLegacy } : opts;
  const safety = o.safety ?? SALARY_SAFETY;
  const carryResetFrom = o.carryResetFrom === undefined ? CARRY_RESET_MONTH : o.carryResetFrom;
  const poolCap = o.poolCapEUR ?? POOL_CAP_EUR;
  const monthlyCap = o.monthlyCapEUR ?? MONTHLY_CAP_EUR;
  const withdrawn = o.withdrawnByMonth ?? null;
  const m = new Map<string, MonthRow>();
  const datesOf = new Map<string, string[]>();
  let prevWealth = daily.length ? daily[0].wealthEUR : 0;
  const mRate = Math.pow(1 + annualInflation, 1 / 12) - 1;
  for (let i = 0; i < daily.length; i++) {
    const d = daily[i]; const k = d.date.slice(0, 7);
    if (!m.has(k)) m.set(k, { month: k, firstDate: d.date, lastDate: d.date, startWealthEUR: prevWealth, endWealthEUR: d.wealthEUR, gainEUR: 0, inflationEUR: 0, realGainEUR: 0, carryInEUR: 0, withdrawableEUR: 0, carryOutEUR: 0, salaryEUR: 0 });
    if (!datesOf.has(k)) datesOf.set(k, []);
    datesOf.get(k)!.push(d.date);
    const r = m.get(k)!;
    if (i > 0) r.gainEUR += d.gainEUR;
    r.endWealthEUR = d.wealthEUR; r.lastDate = d.date; prevWealth = d.wealthEUR;
  }
  let rows = Array.from(m.values()).sort((a, b) => a.month.localeCompare(b.month));
  for (const r of rows) {
    const ds = (datesOf.get(r.month) || []).slice().sort();
    let hole = 0;
    for (let i = 1; i < ds.length; i++) {
      const h = daySpan(ds[i - 1], ds[i]) - 1;
      if (h > hole) hole = h;
    }
    r.maxHoleDays = hole;
  }
  if (o.fillGapMonths && rows.length > 1) {
    const filled: MonthRow[] = [];
    for (let i = 0; i < rows.length; i++) {
      if (i > 0) {
        const wealth = rows[i - 1].endWealthEUR;
        for (const g of monthsBetween(rows[i - 1].month, rows[i].month)) {
          const dim = daysInCalendarMonth(g);
          const last = `${g}-${String(dim).padStart(2, '0')}`;
          filled.push({
            month: g, firstDate: `${g}-01`, lastDate: last,
            startWealthEUR: wealth, endWealthEUR: wealth,
            gainEUR: 0, inflationEUR: 0, realGainEUR: 0, carryInEUR: 0, withdrawableEUR: 0, carryOutEUR: 0, salaryEUR: 0,
            gapFilled: true, maxHoleDays: dim,
          });
        }
      }
      filled.push(rows[i]);
    }
    rows = filled;
  }
  let carry = 0, didReset = false;
  let pendingInflation = 0;   // bu yıl biriken, henüz düşülmemiş enflasyon payı
  let pendingBase = 0;        // aynı payın tabanı: Σ ay başı servet × gün oranı (oran değişince tutar yeniden hesaplanır)
  const decisions = o.inflationDecisions ?? null;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    // devreden açık, CARRY_RESET_MONTH veya sonrasındaki İLK ayda bir kez sıfırlanır (o ay satırı hiç oluşmazsa kural düşmesin).
    // Yastık önceki ayları karşıladığı için o aylardan biriken enflasyon payı da sıfırlanır.
    if (carryResetFrom && !didReset && r.month >= carryResetFrom && carry < 0) { carry = 0; pendingInflation = 0; pendingBase = 0; r.carryResetApplied = true; didReset = true; }
    const frac = inflationFraction(r.month, o.today);
    r.openMonth = frac < 1;
    r.inflationAccruedEUR = r.startWealthEUR * mRate * frac;
    pendingInflation += r.inflationAccruedEUR;
    pendingBase += r.startWealthEUR * frac;
    // Yıl sonu: Aralık satırı; Aralık satırı yoksa yılın son satırı (sonraki satır yeni yılda).
    const next = rows[i + 1];
    const yearEnd = r.month.slice(5, 7) === '12' || (!!next && next.month.slice(0, 4) !== r.month.slice(0, 4));
    const monthNo = Number(r.month.slice(5, 7));
    r.inflationYearEndEstimateEUR = pendingInflation + (yearEnd ? 0 : Math.max(0, 12 - monthNo) * r.endWealthEUR * mRate
      + (1 - frac) * r.startWealthEUR * mRate);
    if (yearEnd) {
      // SAHİP ONAYI (2026-10-30): yıl sonu payı kendiliğinden DÜŞÜLMEZ. Yalnız onaylanan tutar, bu satırda bir kez.
      const yearBase = pendingBase + (1 - frac) * r.startWealthEUR;     // açık Aralık'ta bile tam yıl
      r.inflationYearBaseEUR = yearBase;
      r.inflationYearAmountEUR = yearBase * mRate;
      const dec = decisions?.[r.month.slice(0, 4)];
      if (dec && dec.decision === 'approved') {
        r.inflationEUR = Math.max(0, Number(dec.amountEUR) || 0);
        r.inflationDecision = 'approved';
      } else if (dec && dec.decision === 'declined') {
        r.inflationEUR = 0;
        r.inflationDecision = 'declined';
      } else {
        r.inflationEUR = 0;
        r.inflationDecision = 'pending';
        r.inflationAwaitingApprovalEUR = r.inflationYearAmountEUR;
      }
      r.yearEndInflationApplied = r.inflationEUR > 0;
      pendingInflation = 0;
      pendingBase = 0;
    } else {
      r.inflationEUR = 0;
    }
    r.inflationPendingEUR = pendingInflation;
    r.realGainEUR = r.gainEUR - r.inflationEUR;
    r.carryInEUR = carry;                                    // havuz (+) ya da devreden açık (−)
    const bal = carry + r.realGainEUR;
    r.withdrawableEUR = Math.max(0, bal);                    // havuzdaki para
    r.salaryEUR = Math.min(monthlyCap, safety * r.withdrawableEUR);   // bu ay çekilebilecek maaş
    const paid = withdrawn?.get(r.month) ?? 0;               // gerçekten çekilen (çekmezsen havuzda kalır)
    const after = bal - Math.max(0, paid);
    r.withdrawnEUR = Math.max(0, paid);
    r.carryOutEUR = after > 0 ? Math.min(poolCap, after) : after;     // artı bakiye TAVANA kadar devreder, açık tamamen devreder
    r.poolSpilloverEUR = after > poolCap ? after - poolCap : 0;       // tavanı aşan kısım portföyde kalır
    carry = r.carryOutEUR;
  }
  return rows;
}

// ------------------------------------------------------------------------------------
// HAM SATIRLARDAN MODEL — uygulama (eurPnlService) ve sunucu cron'ları (api/lib/eurEngine)
// AYNI fonksiyonu çağırır; iki tarafın farklı rakam üretmesi imkânsız olsun (2026-09-19).
// ------------------------------------------------------------------------------------
export interface EurDaily extends DailyGain { totalValueTRY: number; eurRate: number; usdRate: number }
export interface EurHealth {
  ok: boolean; lastEurRateDay: string; lastSnapDay: string;
  /** kuru bilinmeyen para birimleri — bu birimdeki realize/maliyet sessizce 0 sayılır, görünür olsun */
  unknownCcy?: string[];
  /** snapshot'ı henüz olmayan güne ait realize/temettü kaydı: düzeltme ERTELENDİ (sahte kâr yazmaktansa beklenir) */
  pendingAdjustments?: number;
  /** aynı tutar+gün iki kaynaktan geldi (mükerrer): bir kez sayıldı, kalanı elendi */
  duplicateAdjustments?: number;
  /** EUR serisi boş: usd×1,15 UYDURULMAZ. Son gerçek kur da yoksa ölçüm güvenilmez. */
  missingEurRate?: boolean;
  /** İşlem kaydı olmadan maliyet/adet değişen günler (veri düzeltmesi): kâra/zarara SAYILMADI */
  corrections?: Array<{ date: string; flowEUR: number; method: 'prices' | 'fallback' }>;
}
export interface EurModel {
  daily: EurDaily[]; months: MonthRow[]; health: EurHealth;
  lastSnapshot: SnapPoint | null;          // canlı (gün içi) kâr için taban
  foreignCostsAtLast: ForeignCost[];       // son snapshot günündeki döviz maliyetleri (drift için)
  /** son snapshot GÜNÜNDEKİ TL kurları, birim başına (anlık drift birim bazında hesaplansın diye) */
  ratesAtLast: Record<string, number>;
  /** Snapshot gününe hizalanmış realize (TL). Euro kâr formülü bunu zaten akıştan düşer;
   *  TL dönem panelleri aynı haritayı Δunrealized'a ekler. Gün anahtarı satış günü değil,
   *  kârın düştüğü snapshot günüdür. Henüz snapshot'ı olmayan satış burada yoktur. */
  realizedTRYByDay: Map<string, number>;
}

/** Çekim tutarı EUR. amount_eur doluysa o esas alınır (yeni kayıtlar).
 *  Eski satırlarda yalnız amount_usd vardır; çekim gününün kuruyla EUR'ya çevrilir. */
export function withdrawalEUR(
  w: { amount_usd?: number | string | null; amount_eur?: number | string | null },
  eurPerTry: number,
  usdPerTry: number,
): number {
  const eur = Number(w.amount_eur);
  if (Number.isFinite(eur) && eur > 0) return eur;
  const usd = Number(w.amount_usd) || 0;
  if (!(eurPerTry > 0) || !(usdPerTry > 0) || !(usd > 0)) return 0;
  return usd * usdPerTry / eurPerTry;
}

/** salary_withdrawals: yeni satırlar amount_eur yazar; eskiler USD kolonundan çevrilir. */
export function withdrawnMap(
  rows: Array<{ withdrawn_at: string; amount_usd?: number | string | null; amount_eur?: number | string | null }>,
  eurRates: Array<{ recorded_at: string; rate: number }>,
  usdRates: Array<{ recorded_at: string; rate: number }>,
): Map<string, number> {
  const eur = makeRateSeries(eurRates.map(r => ({ date: r.recorded_at, rate: r.rate })), NaN);
  const usd = makeRateSeries(usdRates.map(r => ({ date: r.recorded_at, rate: r.rate })), NaN);
  const m = new Map<string, number>();
  for (const w of rows) {
    const d = dayInTZ(String(w.withdrawn_at)); if (!d) continue;
    const direct = Number(w.amount_eur);
    const amt = Number.isFinite(direct) && direct > 0
      ? direct
      : withdrawalEUR(w, eur.rateAt(d), usd.rateAt(d));
    if (amt > 0) m.set(d.slice(0, 7), (m.get(d.slice(0, 7)) || 0) + amt);
  }
  return m;
}

/** amount_eur kolonu migration'dan önce yoksa eski seçime düşer; ölçüm kırılmaz. */
export async function fetchSalaryWithdrawalRows<T>(load: (columns: string) => Promise<T[]>): Promise<T[]> {
  try {
    return await load('withdrawn_at,amount_usd,amount_eur,from_pool_eur');
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (!/amount_eur|from_pool_eur|column|schema cache/i.test(msg)) throw e;
    return await load('withdrawn_at,amount_usd');
  }
}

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

export interface EurModelInput {
  /** snapshot_date ASC, created_at DESC sıralı (gün içi son kayıt önce) — sadece reliableFrom ve sonrası */
  snapshots: Array<{ snapshot_date: string; total_value: number | string | null; total_investment: number | string | null; created_at?: string | null }>;
  eurRates: Array<{ recorded_at: string; rate: number | string }>;   // source='api' — gün sonu yedeği
  usdRates: Array<{ recorded_at: string; rate: number | string }>;   // source='api' — gün sonu yedeği
  /** price_history EURO/USD. Varsa o günün kuru, snapshot anındaki fiyattır (exchange_rates_daily'nin ~22:35 baskısı değil). */
  fxCloses?: Array<{ symbol: string; price: number | string; recorded_at: string }> | null;
  /** TRY/USD/EUR dışı birimlerin TL kurları (RUB/RON/GBP/CHF). Yoksa o birimdeki kayıt 0 sayılır ve health'te uyarı çıkar. */
  otherRates?: Record<string, Array<{ recorded_at: string; rate: number | string }>> | null;
  transactions: Array<{ transaction_date: string; transaction_type: string; quantity: number | string | null; total_amount: number | string | null; realized_profit?: number | string | null; holding_id: string | number | null; currency?: string | null }>;
  cashSells: Array<{ created_at: string; currency: string | null; notes: string | null; related_holding_id?: string | number | null }>;
  // cost_basis seçilebilir ama kullanılmaz: adet 0 iken bayat toplam maliyetdir. Taban adet × alış fiyatıdır.
  holdings: Array<{ id: string | number; currency: string | null; quantity: number | string | null; purchase_price: number | string | null; created_at: string | null; cost_basis?: number | string | null }>;
  usdNow: number;            // seri boşsa yedek
  reliableFrom: string;
  annualInflation: number;
  /** Bükreş günü. Verilirse içinde bulunulan ayın enflasyonu gün sayısına bölünür. */
  asOf?: string | null;
  /** ay → o ay çekilen maaş (EUR); havuzdan düşülür. Yoksa çekim yok sayılır. */
  withdrawnByMonth?: Map<string, number> | null;
  /** Yıl → sahibin enflasyon kararı (portfoy_bolt_salary_policy.inflation_decisions). Yoksa hiçbir yıl düşülmez. */
  inflationDecisions?: InflationDecisions | null;
  /** PORTFÖYDEN ÇIKAN temettü/kupon (income_records.destination='kasa'): gün → tutar (kendi para biriminde).
   *  Akış olarak düşülür, yani ödeme günü zarar görünmez. 'profit_taking' DAHİL EDİLMEZ (realize zinciri onu sayıyor). */
  payouts?: Array<{ date: string; amount: number; currency: string | null; amountTRY?: number | null }> | null;
  /** price_history, TÜM pozisyonlar (holding_id ile). Veri düzeltmesi günlerinde kâr fiyat hareketinden ölçülür.
   *  Yoksa (eski çağıranlar/testler) o gün eski formülle kalır ve health.corrections'ta method:'fallback' görünür. */
  holdingPrices?: Array<{ holding_id: string | number | null; price: number | string; recorded_at: string }> | null;
  /** Verilirse 2026-11-30+ kapanışlar kasa dahil kabul edilir; kâr yalnız dış yatırma/çekmeyi düşer. */
  cashBalances?: CashBal[] | null;
  cashTransactions?: CashTx[] | null;
}

// VERİ DÜZELTMESİ KÂR/ZARAR DEĞİLDİR (kullanıcı kuralı; 2026-10-30 olayı)
// total_investment = Σ adet × alış fiyatı. İşlem kaydı OLMADAN elle yapılan bir maliyet ya da adet düzeltmesi
// Δmaliyet'i oynatır; eski formül bunu para girişi/çıkışı sanıyordu. 2026-10-28'de REVOLUT-ROBO maliyeti
// €7.490,58 → €8.021,00 düzeltildi, servet değişmedi ama +€530 "giriş" sayıldı → Ekim −€535 göründü (gerçek ≈ −€5).
// Kural: alım/satım içseldir (nakit ↔ varlık; satış hasılatı portföyde kalır) → akış ≈ 0. Gerçek akış yalnız
// kasaya giden temettü/kupon (payouts). Bir günün açıklanamayan akışı (|Δmaliyet − kurDrift − realize − payout|)
// CORRECTION_MIN_EUR'yu aşarsa o gün KAYITSIZ DEĞİŞİKLİK günüdür ve o günün kârı TOPLAMLARDAN DEĞİL, FİYATLARDAN
// ölçülür: Σ adet_{dün} × (fiyat_bugün×kur/€_bugün − fiyat_dün×kur/€_dün) + payout. Böylece:
//   · yalnız maliyet düzeltmesi (değer değişmez)   → kâr etkisi 0
//   · kayıtsız adet düzeltmesi / elle para ekleme  → değer etkisi kâra SIZMAZ (akış sayılır), kâr etkisi 0
//   · içsel hareketler (nakit → ETF, TL hisse → TRY, GPY1PPF alımı) zaten ≈ 0 akış → bu günler ETKİLENMEZ
// Adet_{dün} bugünkü adetten o günden sonraki işlemler geri sarılarak bulunur. Kayıtsız düzeltmenin kendisi
// adette kalır ama yalnız (adet farkı × o günkü fiyat değişimi) kadar etki eder — ihmal edilebilir.
// Fiyat verisi eksikse ya da geri sarılmış portföy snapshot değeriyle %1 içinde tutmuyorsa (silinmiş pozisyon vb.)
// o gün eski (toplamlar) formülüyle kalır ve health.corrections'ta method:'fallback' olarak görünür. Akışı körlemesine
// 0 saymak, kayıtsız girilmiş gerçek para yatırmayı kâr yapacağı için yedek olarak SEÇİLMEDİ.
export const CORRECTION_MIN_EUR = 50;
/** Geri sarılmış portföy değeri snapshot değerinden bu oranda saparsa fiyat ölçümüne güvenilmez. */
export const CORRECTION_RECON_TOL = 0.01;

export function buildEurModel(inp: EurModelInput): EurModel {
  const { reliableFrom } = inp;
  // gün → en son snapshot
  const byDay = new Map<string, SnapPoint>();
  for (const s of inp.snapshots) if (!byDay.has(s.snapshot_date) && Number(s.total_value) > 0)
    byDay.set(s.snapshot_date, { date: s.snapshot_date, totalValue: Number(s.total_value), totalInvestment: Number(s.total_investment) || 0, createdAt: s.created_at ? String(s.created_at) : undefined });
  const snaps = Array.from(byDay.values()).sort((a, b) => a.date.localeCompare(b.date));
  const snapDays = snaps.map(s => s.date);

  // kur serileri (gün → son kayıt)
  const toSeries = (rows: Array<{ recorded_at: string; rate: number | string }>, fb: number, minRate = 1) => {
    const m = new Map<string, number>(); for (const r of rows) m.set(String(r.recorded_at).slice(0, 10), Number(r.rate));
    return { series: makeRateSeries(Array.from(m, ([date, rate]) => ({ date, rate })), fb, minRate), lastDay: Array.from(m.keys()).sort().pop() || '' };
  };
  // Boş EUR serisinde usd×1,15 YOK. Seri varsa makeRateSeries son gerçek kuru taşır.
  // Snapshot toplamı 18:00 UTC'de EURO/USD holding fiyatıyla kurulur. exchange_rates_daily
  // UTC gününün son kurunu (~22:35) verdiği için servet o kurla geri çevrilince sahte günlük kâr doğar.
  // price_history'de snapshot anı + 10 dk içindeki EURO/USD fiyatı o günün kurudur; yoksa günlük kur durur.
  const closes = inp.fxCloses || [];
  const eurRows = [...inp.eurRates, ...snapshotFxOverrides(snaps, closes, ['EURO', 'EUR'])];
  const usdRows = [...inp.usdRates, ...snapshotFxOverrides(snaps, closes, ['USD'])];
  const E = toSeries(eurRows, Number.NaN), U = toSeries(usdRows, inp.usdNow);
  const eur = E.series, usd = U.series;
  // TRY/USD/EUR dışı birimler (RUB/RON/GBP/CHF) — varsa kendi serisiyle, yoksa 'bilinmeyen' listesine
  const otherSeries = new Map<string, RateSeries>();
  for (const [ccy, rows] of Object.entries(inp.otherRates || {})) {
    if (!rows?.length) continue;
    otherSeries.set(ccy.toUpperCase(), toSeries(rows, NaN, MIN_RATE_MINOR).series);   // ruble 0,58 → sınır 1 olamaz
  }
  const unknownCcy = new Set<string>();
  const seriesFor = (ccy: string): RateSeries | null => {
    const c = String(ccy || 'TRY').toUpperCase();
    if (c === 'USD') return usd;
    if (c === 'EUR') return eur;
    const o = otherSeries.get(c);
    if (o) return o;
    unknownCcy.add(c);
    return null;
  };

  // realize (TL, holding para birimine göre çevrilmiş), mükerrer elenir, snapshot gününe hizalanır
  const holds = inp.holdings;
  const ccyById = new Map<string, string>(holds.map(h => [String(h.id), String(h.currency || 'TRY').toUpperCase()]));
  const hourInTZ = (ts: string): number => {
    const dt = new Date(ts);
    if (Number.isNaN(dt.getTime())) return 12;
    const p = new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).formatToParts(dt);
    return Number(p.find(x => x.type === 'hour')!.value);
  };
  // Gün = Bükreş. Snapshot o gün 21:00'dan önce yazıldıysa satış bir sonraki snapshot gününe gider
  // (cron 18:00 UTC = 21:00 Bükreş). 21:00 UTC yaz satında zaten ertesi Bükreş günüdür.
  const alignEvent = (ts: string): string | null => {
    const day = dayInTZ(ts);
    if (!day) return null;
    const hour = hourInTZ(ts);
    for (const s of snaps) {
      if (s.date < day) continue;
      if (s.date > day) return s.date;
      if (s.createdAt) { if (s.createdAt >= ts) return s.date; continue; }
      if (hour >= 21) continue;
      return s.date;
    }
    return null;
  };
  // TL'ye çevrim: TRY=1, bilinen her birim kendi serisiyle. Bilinmeyen birim 0 (temkinli) ve health'te uyarı —
  // eskiden USD/EUR dışı her şey sessizce 0'dı; artık en az görünür. (2026-09-27)
  const toTRY = (amt: number, ccy: string, d: string) => {
    const c = String(ccy || 'TRY').toUpperCase();
    if (c === 'TRY') return amt;
    const s2 = seriesFor(c); if (!s2) return 0;
    const r = s2.rateAt(d);
    return Number.isFinite(r) ? amt * r : 0;
  };
  // HİZALAMA: ileri snapshot yoksa ERTELENİR (kapanmış güne sahte kâr yazılmaz).
  // Gün sınırı Bükreş'tir; 21:00'dan sonraki satış, o günün snapshot'ı çoktan yazıldıysa ertesi güne gider.
  const eventDay = (ts: string) => dayInTZ(ts) || String(ts).slice(0, 10);
  let pendingAdjustments = 0;
  let duplicateAdjustments = 0;
  const realizedByDay = new Map<string, number>(); const seen = new Set<string>();
  const txNative = new Set<string>();
  const noteNative = (notes: string | null) => {
    const m = String(notes || '').match(/Zarar[:\s]*\+?(-?[\d.]+)/) || String(notes || '').match(/K\/Z\s*\+?(-?[\d.]+)/);
    return m ? Number(m[1]) : null;
  };
  for (const t of inp.transactions) {
    const rp = Number(t.realized_profit) || 0; if (!rp) continue;
    const day = eventDay(String(t.transaction_date));
    if (!day || day < reliableFrom) continue;
    const ccy = ccyById.get(String(t.holding_id)) || String(t.currency || 'TRY').toUpperCase();
    const tl = toTRY(rp, ccy, day);
    txNative.add(`${day}|n|${Math.round(rp)}`);
    if (t.holding_id != null) txNative.add(`${day}|${t.holding_id}|${Math.round(rp)}`);
    if (!Number.isFinite(tl) || tl === 0) continue;
    const k = alignEvent(String(t.transaction_date)); if (!k) { pendingAdjustments++; continue; }
    realizedByDay.set(k, (realizedByDay.get(k) || 0) + tl); seen.add(`${day}|${Math.round(tl)}`);
  }
  for (const c of inp.cashSells) {
    const native = noteNative(c.notes); if (native == null || !native) continue;
    const day = eventDay(String(c.created_at));
    if (!day || day < reliableFrom) continue;
    const hid = c.related_holding_id == null ? '' : String(c.related_holding_id);
    if (txNative.has(`${day}|n|${Math.round(native)}`) || (hid && txNative.has(`${day}|${hid}|${Math.round(native)}`))) {
      duplicateAdjustments++; continue;
    }
    const ccy = (hid && ccyById.get(hid)) || String(c.currency || 'TRY').toUpperCase();
    const tl = toTRY(native, ccy, day);
    if (!Number.isFinite(tl) || tl === 0) continue;
    if (seen.has(`${day}|${Math.round(tl)}`)) { duplicateAdjustments++; continue; }
    const k = alignEvent(String(c.created_at)); if (!k) { pendingAdjustments++; continue; }
    realizedByDay.set(k, (realizedByDay.get(k) || 0) + tl); seen.add(`${day}|${Math.round(tl)}`);
  }

  // DÖVİZ MALİYET TAKVİMİ: her snapshot günü için USD/EUR cinsi pozisyonların native maliyeti.
  // Drift tabanı = quantity × purchase_price (snapshot total_investment bu tabanla kurulur; cost_basis bayat olabilir).
  // drift: TRY DIŞI her pozisyon (eskiden yalnız USD/EUR — ruble pozisyonu açılsa drift hiç hesaplanmazdı)
  const foreign = holds.filter(h => String(h.currency || 'TRY').toUpperCase() !== 'TRY');
  const txByHolding = new Map<string, Array<{ d: string; dCost: number }>>();
  for (const t of inp.transactions) {
    const h = foreign.find(x => String(x.id) === String(t.holding_id)); if (!h) continue;
    const d = eventDay(String(t.transaction_date));
    const q = Number(t.quantity) || 0, amt = Number(t.total_amount) || 0;
    const dCost = t.transaction_type === 'buy' ? amt : -(q * (Number(h.purchase_price) || 0));
    if (!txByHolding.has(String(h.id))) txByHolding.set(String(h.id), []);
    txByHolding.get(String(h.id))!.push({ d, dCost });
  }
  const costsOn = (date: string): ForeignCost[] => foreign.map(h => {
    let c = (Number(h.quantity) || 0) * (Number(h.purchase_price) || 0);
    for (const t of txByHolding.get(String(h.id)) || []) if (t.d > date) c -= t.dCost;
    if (h.created_at && eventDay(String(h.created_at)) > date) c = 0;
    return { currency: String(h.currency).toUpperCase(), costNative: Math.max(0, c) };
  });
  const driftByDay = new Map<string, number>();
  for (let i = 1; i < snaps.length; i++) {
    const prev = snaps[i - 1].date, cur = snaps[i].date;
    driftByDay.set(cur, fxDriftTRY(costsOn(prev), prev, cur, seriesFor));
  }

  // PORTFÖYDEN ÇIKAN temettü/kupon → TL'ye çevrilip snapshot gününe hizalanır (realize ile aynı yöntem)
  const payoutByDay = new Map<string, number>();
  for (const p of inp.payouts || []) {
    const d = eventDay(String(p.date));
    if (!d || d < reliableFrom) continue;
    // amountTRY verilmişse O kullanılır (kullanıcının elle düzelttiği gerçek tutar); yoksa kurla çevrilir
    const tl = Number.isFinite(Number(p.amountTRY)) && Number(p.amountTRY) > 0
      ? Number(p.amountTRY)
      : toTRY(Number(p.amount) || 0, String(p.currency || 'TRY').toUpperCase(), d);
    if (!Number.isFinite(tl) || tl <= 0) continue;
    // MÜKERRER ELEME (hakem 2026-09-27): aynı temettü iki kez girilirse ya da hem income_records'a hem K/Z notlu
    // cash sell olarak girilirse tutar iki kez akıştan düşülür → sahte kâr. realize ile AYNI 'seen' anahtarı.
    const key = `${d}|${Math.round(tl)}`;
    if (seen.has(key)) { duplicateAdjustments++; continue; }
    seen.add(key);
    const k = alignEvent(String(p.date)); if (!k) { pendingAdjustments++; continue; }
    payoutByDay.set(k, (payoutByDay.get(k) || 0) + tl);
  }

  const cashAware = Array.isArray(inp.cashBalances);
  const cashTxs = inp.cashTransactions || [];
  const cashNow = inp.cashBalances || [];
  const ratesOn = (d: string): TryRates => {
    const out: TryRates = { TRY: 1, USD: usd.rateAt(d), EUR: eur.rateAt(d) };
    for (const [c, ser] of otherSeries) {
      const r = ser.rateAt(d);
      if (Number.isFinite(r) && r > 0) out[c] = r;
    }
    return out;
  };
  const cashTRYAt = (snap: SnapPoint): number => {
    if (!cashAware) return 0;
    const at = snap.createdAt || `${snap.date}T18:00:00Z`;
    return cashValueTRY(cashAtClose(cashNow, cashTxs, at), ratesOn(snap.date)).tryValue;
  };
  const externalFlowTRYBetween = (prev: SnapPoint, cur: SnapPoint): number => {
    const t0 = Date.parse(prev.createdAt || `${prev.date}T18:00:00Z`);
    const t1 = Date.parse(cur.createdAt || `${cur.date}T18:00:00Z`);
    let flow = 0;
    for (const tx of cashTxs) {
      const t = Date.parse(String(tx.created_at || ''));
      if (!Number.isFinite(t) || !Number.isFinite(t0) || !Number.isFinite(t1) || t <= t0 || t > t1) continue;
      const kind = String(tx.transaction_type || tx.type || '').toLowerCase();
      if (kind !== 'deposit' && kind !== 'withdrawal' && kind !== 'withdraw') continue;
      const day = eventDay(String(tx.created_at || ''));
      const tl = toTRY(Math.abs(Number(tx.amount) || 0), String(tx.currency || 'TRY').toUpperCase(), day || cur.date);
      flow += kind === 'deposit' ? tl : -tl;
    }
    return flow;
  };

  // Kasaya giden temettü, kasa kapanışa dahilken servette kalır — akış olarak düşülmez.
  if (cashAware) {
    for (const d of [...payoutByDay.keys()]) {
      if (snapshotIncludesCash(d)) payoutByDay.delete(d);
    }
  }

  const dailyRaw = dailyEurGains(snaps, eur, realizedByDay, driftByDay, payoutByDay);
  if (cashAware) {
    for (let i = 1; i < dailyRaw.length; i++) {
      if (!snapshotIncludesCash(snaps[i].date)) continue;
      let flowTRY = externalFlowTRYBetween(snaps[i - 1], snaps[i]);
      // İlk kasa-dahil gün: önceki kapanış holdings-only ise kasayı ölçüye giriş say, kâr yazma.
      if (!snapshotIncludesCash(snaps[i - 1].date)) flowTRY += cashTRYAt(snaps[i - 1]);
      dailyRaw[i].gainEUR = eurGainBetween(snaps[i - 1], snaps[i], eur, { externalFlowTRY: flowTRY });
    }
  }

  // ---- VERİ DÜZELTMESİ NÖTRLEME (bkz. CORRECTION_MIN_EUR açıklaması) ----
  const priceRate = (ccy: string, d: string): number | null => {
    const c = String(ccy || 'TRY').toUpperCase();
    if (c === 'TRY') return 1;
    const s2 = seriesFor(c); if (!s2) return null;
    const r = s2.rateAt(d);
    return Number.isFinite(r) && r > 0 ? r : null;
  };
  // gün → (holding → snapshot anındaki son fiyat). Pencere priceAtSnapshot ile aynı.
  const hp = inp.holdingPrices || [];
  const hpByUtcDay = new Map<string, Array<{ id: string; p: number; t: number }>>();
  for (const r of hp) {
    if (r.holding_id == null) continue;
    const t = new Date(r.recorded_at).getTime(); if (!Number.isFinite(t)) continue;
    const p = Number(r.price); if (!Number.isFinite(p)) continue;
    const k = new Date(t).toISOString().slice(0, 10);
    if (!hpByUtcDay.has(k)) hpByUtcDay.set(k, []);
    hpByUtcDay.get(k)!.push({ id: String(r.holding_id), p, t });
  }
  const pricesAt = (s: SnapPoint): Map<string, number> => {
    const until = (s.createdAt ? new Date(s.createdAt).getTime() : new Date(`${s.date}T18:00:00Z`).getTime()) + SNAPSHOT_FX_GRACE_MS;
    const best = new Map<string, { p: number; t: number }>();
    for (const r of hpByUtcDay.get(s.date) || []) {
      if (r.t > until) continue;
      const b = best.get(r.id); if (!b || r.t >= b.t) best.set(r.id, { p: r.p, t: r.t });
    }
    return new Map(Array.from(best, ([id, v]) => [id, v.p]));
  };
  // adet geri sarma: işlemin yansıdığı snapshot günü (yoksa Bükreş günü) > d olanlar geri alınır
  const qtyMoves = new Map<string, Array<{ k: string; dq: number }>>();
  for (const t of inp.transactions) {
    if (t.holding_id == null) continue;
    const q = Number(t.quantity) || 0; if (!q) continue;
    const ts = String(t.transaction_date);
    const k = alignEvent(ts) || eventDay(ts);
    const dq = t.transaction_type === 'buy' ? q : t.transaction_type === 'sell' ? -q : 0; if (!dq) continue;
    const id = String(t.holding_id);
    if (!qtyMoves.has(id)) qtyMoves.set(id, []);
    qtyMoves.get(id)!.push({ k, dq });
  }
  const qtyAt = (h: EurModelInput['holdings'][number], d: string): number => {
    if (h.created_at && eventDay(String(h.created_at)) > d) return 0;
    let q = Number(h.quantity) || 0;
    for (const m of qtyMoves.get(String(h.id)) || []) if (m.k > d) q -= m.dq;
    return q;
  };
  const corrections: NonNullable<EurHealth['corrections']> = [];
  const priceGainEUR = (prev: SnapPoint, cur: SnapPoint): number | null => {
    if (!hp.length) return null;
    const p0 = pricesAt(prev), p1 = pricesAt(cur);
    if (!p0.size || !p1.size) return null;
    const e0 = eur.rateAt(prev.date), e1 = eur.rateAt(cur.date);
    let g = 0, vCur = 0;
    for (const h of holds) {
      const id = String(h.id), ccy = String(h.currency || 'TRY').toUpperCase();
      const q0 = qtyAt(h, prev.date), q1 = qtyAt(h, cur.date);
      if (!q0 && !q1) continue;
      const r0 = priceRate(ccy, prev.date), r1 = priceRate(ccy, cur.date);
      if (r0 == null || r1 == null) return null;
      const a = p0.get(id), b = p1.get(id);
      if (q1 && b === undefined) return null;
      if (b !== undefined) vCur += q1 * b * r1;
      if (!q0) continue;
      if (a === undefined || b === undefined) return null;
      g += q0 * (b * r1 / e1 - a * r0 / e0);
    }
    // bugünkü (düzeltme sonrası) adetlerle kurulan değer snapshot'ı tutmalı; tutmuyorsa eksik/silinmiş pozisyon var
    const cashTRY = cashAware && snapshotIncludesCash(cur.date) ? cashTRYAt(cur) : 0;
    if (!(cur.totalValue > 0) || Math.abs(vCur + cashTRY - cur.totalValue) > CORRECTION_RECON_TOL * cur.totalValue) return null;
    return g;
  };
  for (let i = 1; i < dailyRaw.length; i++) {
    const d = dailyRaw[i], e1 = eur.rateAt(d.date);
    const cashDay = cashAware && snapshotIncludesCash(d.date);
    const flowEUR = (d.wealthEUR - dailyRaw[i - 1].wealthEUR) - d.gainEUR;   // = açıklanamayan akış (alım/satım ≈ 0)
    const payoutEUR = (payoutByDay.get(d.date) || 0) / e1;
    if (cashDay) {
      const pg = priceGainEUR(snaps[i - 1], snaps[i]);
      const prevAt = snaps[i - 1].createdAt || `${snaps[i - 1].date}T18:00:00Z`;
      const cashFx = kasaFxEUR(
        cashAtClose(cashNow, cashTxs, prevAt),
        ratesOn(snaps[i].date), ratesOn(snaps[i - 1].date),
        e1, eur.rateAt(snaps[i - 1].date),
      );
      if (pg != null && Math.abs(d.gainEUR - (pg + cashFx)) >= CORRECTION_MIN_EUR) {
        corrections.push({ date: d.date, flowEUR: d.gainEUR - (pg + cashFx), method: 'prices' });
        d.gainEUR = pg + cashFx;
      }
      continue;
    }
    const unexplained = flowEUR + payoutEUR;                                   // payout gerçek akıştır, düzeltme değil
    if (!(Math.abs(unexplained) >= CORRECTION_MIN_EUR)) continue;
    const pg = priceGainEUR(snaps[i - 1], snaps[i]);
    if (pg != null) {
      d.gainEUR = pg + payoutEUR;                                              // temettü fiyat düşüşü zarar değil
      corrections.push({ date: d.date, flowEUR: unexplained, method: 'prices' });
    } else {
      // Fiyatla ölçülemiyor: eski (toplamlar) sonucu korunur. Akışı 0 saymak, kayıtsız girilmiş GERÇEK para
      // yatırmayı kâr yapardı (Nisan–Mayıs 2026'da +€2.500 sahte kâr çıkıyordu) — o daha büyük hata.
      corrections.push({ date: d.date, flowEUR: unexplained, method: 'fallback' });
    }
  }

  const daily: EurDaily[] = dailyRaw.map((d, i) => ({ ...d, totalValueTRY: snaps[i].totalValue, eurRate: eur.rateAt(d.date), usdRate: usd.rateAt(d.date) }));
  const months = monthlyRows(daily, inp.annualInflation, { withdrawnByMonth: inp.withdrawnByMonth ?? null, today: inp.asOf ?? null, fillGapMonths: true, inflationDecisions: inp.inflationDecisions ?? null });
  const lastSnapDay = snapDays[snapDays.length - 1] || '';
  const health: EurHealth = {
    ok: Boolean(E.lastDay) && E.lastDay >= lastSnapDay && Boolean(U.lastDay) && U.lastDay >= lastSnapDay,
    lastEurRateDay: E.lastDay, lastSnapDay,
    ...(!E.lastDay ? { missingEurRate: true } : {}),
    ...(unknownCcy.size ? { unknownCcy: Array.from(unknownCcy).sort() } : {}),
    ...(pendingAdjustments ? { pendingAdjustments } : {}),
    ...(duplicateAdjustments ? { duplicateAdjustments } : {}),
    ...(corrections.length ? { corrections } : {}),
  };
  const lastSnapshot = snaps.length ? snaps[snaps.length - 1] : null;
  // son kapanış günündeki kurlar: USD/EUR + varsa diğerleri (anlık kâr drift'i birim bazında hesaplasın)
  const ratesAtLast: Record<string, number> = {};
  if (lastSnapshot) {
    ratesAtLast.USD = usd.rateAt(lastSnapshot.date);
    ratesAtLast.EUR = eur.rateAt(lastSnapshot.date);
    for (const [c, ser] of otherSeries) { const r = ser.rateAt(lastSnapshot.date); if (Number.isFinite(r) && r > 0) ratesAtLast[c] = r; }
  }
  return { daily, months, health, lastSnapshot, foreignCostsAtLast: lastSnapshot ? costsOn(lastSnapshot.date) : [], ratesAtLast, realizedTRYByDay: realizedByDay };
}

/** Rapor/cron özeti: son gün, son 7 gün, bu ay (MTD), geçen tam ay (= bu ayın maaşı). Saf; tarih dışarıdan verilir. */
export interface EurSummary {
  asOf: string;                       // son snapshot günü
  prevWealthEUR: number;              // önceki snapshot günü serveti (günlük % tabanı — uygulama ve cron aynı tabanı kullanır)
  wealthEUR: number; wealthTRY: number; eurRate: number; usdRate: number;
  dayGainEUR: number; dayGainPct: number;          // son snapshot günü, önceki servete göre
  weekGainEUR: number; weekGainPct: number;        // son 7 takvim günü (akış düzeltilmiş)
  mtd: MonthRow | null;                            // içinde bulunulan ay
  lastFull: MonthRow | null;                       // bir önceki (kapanmış) ay
  entitlementEUR: number;                          // ŞU AN çekilebilecek maaş (kapanmış havuzdan)
  poolEUR: number;                                 // kapanmış son ayın havuz bakiyesi (+ havuz, − açık)
  health: EurHealth;
}
export function summarizeEur(model: EurModel, todayYM: string): EurSummary {
  const d = model.daily; const n = d.length;
  const last = n ? d[n - 1] : null; const prev = n > 1 ? d[n - 2] : null;
  const dayGainEUR = last ? last.gainEUR : 0;
  const dayGainPct = dayPct(dayGainEUR, prev?.wealthEUR);
  let weekGainEUR = 0, weekBase = 0;
  if (last) {
    const from = new Date(last.date + 'T00:00:00Z'); from.setUTCDate(from.getUTCDate() - 7);
    const fromStr = from.toISOString().slice(0, 10);
    const idx = d.findIndex(x => x.date > fromStr);
    // seri 7 günden kısaysa (idx=0) ilk gün taban olur; ilk günün kârı tanım gereği 0
    if (idx >= 0) { const start = Math.max(idx, 1); weekBase = d[start - 1].wealthEUR; for (let i = start; i < n; i++) weekGainEUR += d[i].gainEUR; }
  }
  const prevYM = (() => { const y = Number(todayYM.slice(0, 4)), m = Number(todayYM.slice(5, 7)); const p = m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; return p; })();
  const lastFull = model.months.find(m => m.month === prevYM) || null;
  const poolEUR = lastFull ? lastFull.carryOutEUR : 0;
  return {
    asOf: last?.date || '', prevWealthEUR: prev?.wealthEUR || 0, wealthEUR: last?.wealthEUR || 0, wealthTRY: last?.totalValueTRY || 0, eurRate: last?.eurRate || 0, usdRate: last?.usdRate || 0,
    dayGainEUR, dayGainPct, weekGainEUR, weekGainPct: weekBase > 0 ? (weekGainEUR / weekBase) * 100 : 0,
    mtd: model.months.find(m => m.month === todayYM) || null,
    lastFull, poolEUR, entitlementEUR: entitlementEUR(poolEUR),
    health: model.health,
  };
}


// ------------------------------------------------------------------------------------
// CANLI (GÜN İÇİ) KÂR — son snapshot'tan şu ana, AYNI formülle (servet farkı − akış, kur-drift arındırılmış).
// Eski 'anlık' rakam TL'ydi ve kur şişmesi taşıyordu; bu sürüm euro cetveliyle motorun devamıdır.
// Snapshot alındığında (18:00 UTC) motorun o günkü gainEUR'üne yakınsar, sonra sıfırdan başlar.
// ------------------------------------------------------------------------------------
export interface LiveHolding { symbol?: string; asset_type?: string | null; currency?: string | null; quantity: number | string | null; current_price?: number | string | null; purchase_price?: number | string | null; manual_price?: boolean | null }
export interface LiveGainInput {
  holdings: LiveHolding[];
  usdNow: number; eurNow: number;        // şu anki kurlar (snapshot cron'u ile aynı kaynak: USD/EURO pozisyon fiyatı)
  /** TRY/USD/EUR dışı birimlerin ŞU ANKİ TL kuru (RUB/RON/GBP/CHF). Eksikse o pozisyon TL sanılır — snapshot ile aynı davranış. */
  otherNow?: Record<string, number> | null;
  realizedTodayTRY?: number;             // son snapshot ZAMANINDAN sonra gerçekleşen satış K/Z (TL)
  /** son snapshot GÜNÜNDEN sonra portföyden çıkan temettü/kupon (TL) — yoksa ödeme günü anlık ekranda ZARAR görünür */
  payoutTodayTRY?: number;
  closePrices?: Map<string, number> | null;   // son snapshot günündeki fiyatlar (price_history) — kırılım için
  /** Güncel cash_balances TL karşılığı. Son kapanış kasa içeriyorsa canlı servete eklenir. */
  cashTRY?: number | null;
  /** Son snapshot'tan beri yatırma − çekme (TL). Kasa dahil kapanışta iç alım/satım burada yoktur. */
  externalFlowTRY?: number | null;
}
/** Günlük hareketin kırılımı: hangi varlık ne kattı + kur payı (2026-09-24: "neden eksi?" ekranda cevaplansın). */
export interface LiveGainPart { symbol: string; eurDelta: number; pricePct: number }
export interface LiveGain {
  gainEUR: number; wealthEUR: number; sinceDate: string; totalValueTRY: number;
  fxEUR?: number;              // kapanış portföyüne kurun etkisi (fiyatlar sabitken)
  unknownCcy?: string[];       // kuru bilinmeyen birim: o pozisyon anlık hesaba KATILMADI
  parts?: LiveGainPart[];      // fiyat hareketinden gelenler, mutlak büyüklüğe göre sıralı
  otherEUR?: number;           // kalan (miktar değişimi, fiyatı bilinmeyen pozisyon, akış artığı)
  /** kayıtsız maliyet/adet düzeltmesi algılandı: bu tutar (EUR) kâra SAYILMADI */
  correctionEUR?: number;
  /** pozisyon başına € değişim (kur dahil) — 'Bugün en çok yükselen / düşen' paneli. Kapanış fiyatı yoksa tanımsız. */
  movers?: DailyMover[];
}

export function liveEurGain(model: EurModel, inp: LiveGainInput): LiveGain | null {
  const last = model.lastSnapshot; if (!last) return null;
  // 2026-09-27: TRY/USD/EUR dışı birim artık verilen kurla çevrilir. Eksikse 1 (TL) — daily-snapshot tryValueOf ile
  // AYNI davranış, yani anlık rakam kapanışla tutarlı kalır; tutarsız bir tahmin üretmekten iyidir.
  // 2026-09-27 (hakem): kuru bilinmeyen birimi 1 (TL) saymak sessiz hataydı; artık null döner, pozisyon dışlanır
  // ve unknownCcy ile bildirilir. otherNow SABİT TABLODAN DEĞİL, kur serisinin son gününden gelir (sabit kur yasak).
  const unknownLive = new Set<string>();
  const fxNow = (c: string | null | undefined): number | null => {
    const cur = String(c || 'TRY').toUpperCase();
    if (cur === 'TRY') return 1;
    if (cur === 'USD') return inp.usdNow;
    if (cur === 'EUR') return inp.eurNow;
    const r = Number(inp.otherNow?.[cur]);
    if (Number.isFinite(r) && r > 0) return r;
    unknownLive.add(cur);
    return null;
  };
  // daily-snapshot.ts tryValueOf ile aynı: USD/EUR kurla, diğerleri ham
  let V = 0, I = 0;
  for (const h of inp.holdings) {
    const f = fxNow(h.currency); if (f === null) continue;     // kuru yok → sessiz yanlış değer yerine dışla
    const q = Number(h.quantity) || 0, cp = Number(h.current_price) || Number(h.purchase_price) || 0, pp = Number(h.purchase_price) || 0;
    V += q * cp * f; I += q * pp * f;
  }
  const cashLive = snapshotIncludesCash(last.date) && inp.cashTRY != null && Number.isFinite(inp.cashTRY);
  if (cashLive) {
    V += Number(inp.cashTRY);
    I += Number(inp.cashTRY);
  }
  const lastDaily = model.daily[model.daily.length - 1];
  // eurLast / usdLast = son snapshot'ın kendi kuru (price_history EURO/USD, yoksa günlük seri). Canlı EUR kuru değil.
  const eurLast = lastDaily?.eurRate || inp.eurNow, usdLast = lastDaily?.usdRate || inp.usdNow;
  // eurGainBetween ile aynı cebir, doğrudan (aynı gün içinde de çalışsın diye tarih yerine kurlar verilir):
  //   g = V/e_now − V0/e_0 − (ΔI − drift − realize)/e_now ;  drift = Σ maliyet_native × (kur_now − kur_0)
  // DRIFT BİRİM BAZINDA (2026-09-27 hakem bulgusu): eskiden 'USD değilse EUR' idi — ruble maliyeti EUR/TRY
  // farkıyla çarpılıyor, tek günde on binlerce euro sahte kâr/zarar üretebiliyordu.
  const rateLastOf = (cur: string): number | null => {
    if (cur === 'USD') return usdLast;
    if (cur === 'EUR') return eurLast;
    const r = Number(model.ratesAtLast?.[cur]);
    return Number.isFinite(r) && r > 0 ? r : null;
  };
  const drift = model.foreignCostsAtLast.reduce((d, c) => {
    const cur = String(c.currency || '').toUpperCase();
    const now = fxNow(cur), then = rateLastOf(cur);
    if (now === null || then === null) return d;               // kuru bilinmeyen birim: drift 0 + unknownCcy'de görünür
    return d + c.costNative * (now - then);
  }, 0);
  const flowTRY = cashLive
    ? (Number(inp.externalFlowTRY) || 0)
    : (I - last.totalInvestment) - drift - (inp.realizedTodayTRY || 0) - (inp.payoutTodayTRY || 0);
  let gainEUR = V / inp.eurNow - last.totalValue / eurLast - flowTRY / inp.eurNow;
  // VERİ DÜZELTMESİ (motorla aynı kural, bkz. CORRECTION_MIN_EUR): son kapanıştan beri işlem kaydı olmadan maliyet/adet
  // değiştiyse açıklanamayan akış büyür. O zaman kâr toplamlardan değil fiyatlardan ölçülür: Σ adet × (fiyat_now×kur/€_now −
  // kapanış×kur/€_kapanış). Kapanış fiyatı olmayan (bugün açılmış) pozisyon 0 katkı verir.
  const wealthGainEUR = gainEUR;
  let correctionEUR: number | undefined;
  if (inp.closePrices && inp.closePrices.size) {
    let pg = 0;
    for (const h of inp.holdings) {
      const q = Number(h.quantity) || 0; if (!q) continue;
      const cur = String(h.currency || 'TRY').toUpperCase();
      const fNow = fxNow(cur); const fThen = cur === 'TRY' ? 1 : rateLastOf(cur);
      if (fNow === null || fThen === null) continue;
      const p0 = inp.closePrices.get(String(h.symbol || ''));
      if (p0 === undefined || !Number.isFinite(p0) || !p0) continue;
      const cp = Number(h.current_price) || Number(h.purchase_price) || 0;
      pg += q * (cp * fNow / inp.eurNow - p0 * fThen / eurLast);
    }
    const priceGainEUR = pg + (cashLive ? 0 : (inp.payoutTodayTRY || 0) / inp.eurNow);
    const unexplainedEUR = cashLive
      ? wealthGainEUR - priceGainEUR
      : (flowTRY + (inp.payoutTodayTRY || 0)) / inp.eurNow;
    if (Math.abs(unexplainedEUR) >= CORRECTION_MIN_EUR) {
      gainEUR = priceGainEUR;
      correctionEUR = unexplainedEUR;
    }
  }
  const out: LiveGain = {
    gainEUR, wealthEUR: V / inp.eurNow, sinceDate: last.date, totalValueTRY: V,
    ...(unknownLive.size ? { unknownCcy: Array.from(unknownLive).sort() } : {}),
    ...(correctionEUR !== undefined ? { correctionEUR } : {}),
  };

  // KIRILIM (varsa kapanış fiyatları): kur payı + pozisyon bazında fiyat payı + kalan.
  // Kur payı, KAPANIŞ portföyünün kur değişiminden etkilenmesi: V0 × (1/e_now − 1/e_0).
  // Fiyat payı, her pozisyonun bugünkü kurla değerlenmiş fiyat farkı. Toplamları gainEUR'a eşitlenir (kalan 'other').
  if (inp.closePrices && inp.closePrices.size) {
    // NAKİT DÖVİZ AYRI TUTULUR (2026-09-24, hakem bulgusu): EURO satırının "fiyatı" kurun KENDİSİ olduğu için
    // klasik fiyat/kur ayrıştırması onu iki şişik kalem olarak bölüyordu (part_EURO + kur payı = tam olarak 0).
    // Doğrusu: nakit döviz için doğrudan euro karşılığının değişimi — q×(p_now/e_now − p_0/e_0). EURO'da bu
    // tanım gereği 0 çıkar (30.100 € her zaman 30.100 €), USD nakitte gerçek parite kârını verir.
    // Kur payı da yalnız NAKİT DIŞI kapanış değeri üzerinden hesaplanır; toplam yine gainEUR'a eşit kalır.
    const isCash = (h: LiveHolding) => String(h.asset_type || '').toLowerCase() === 'currency';
    const parts: LiveGainPart[] = [];
    let cashCloseTRY = 0;
    // Emtia (gram altın) TL kotelidir ama kur bazı USD'dir. Kapanış TL değeri battaniyeden çıkar,
    // yerine yalnız EUR/USD payı konur. USD/TRY sabitse EUR/USD = EUR/TRY olduğundan eski rakamla aynıdır.
    // gainEUR ve servet değişmez; otherEUR artığı da (pay + kur toplamı aynı net) değişmez.
    let commodityCloseTRY = 0;
    let commodityFxEUR = 0;
    const nowRates = { usd: inp.usdNow, eur: inp.eurNow };
    const prevRates = { usd: usdLast, eur: eurLast };
    for (const h of inp.holdings) {
      const sym = String(h.symbol || ''); if (!sym) continue;
      const p0 = inp.closePrices.get(sym);
      if (p0 === undefined || !isFinite(p0) || !p0) continue;
      const q = Number(h.quantity) || 0, cp = Number(h.current_price) || Number(h.purchase_price) || 0;
      if (!q || !cp) continue;
      const cash = isCash(h);
      const f = fxNow(h.currency); if (f === null) continue;         // kuru yok → V'ye de girmedi, kırılıma da girmez
      if (cash) cashCloseTRY += q * p0 * f;
      const quote = String(h.currency || 'TRY').toUpperCase();
      let eurDelta = cash
        ? q * f * (cp / inp.eurNow - p0 / eurLast)                   // nakit: euro karşılığının değişimi (kur dahil)
        : q * (cp - p0) * f / inp.eurNow;                            // diğer: fiyat farkı, bugünkü kurla
      const basis = fxBasisCurrency(h);
      if (!cash && inp.usdNow > 0 && usdLast > 0 && basis !== quote) {
        const split = splitPriceAndFx({ quantity: q, priceNow: cp, pricePrev: p0, quote, basis, now: nowRates, prev: prevRates });
        if (split.combined) {
          eurDelta = split.priceEUR;
          commodityCloseTRY += q * p0 * f;
          commodityFxEUR += split.fxEUR;
        }
      }
      if (Math.abs(eurDelta) < 0.5) continue;      // gürültüyü gösterme (EURO nakdi tanım gereği burada elenir)
      parts.push({ symbol: sym, eurDelta, pricePct: (cp / p0 - 1) * 100 });
    }
    parts.sort((a, b) => Math.abs(b.eurDelta) - Math.abs(a.eurDelta));
    const fxEUR = (last.totalValue - cashCloseTRY - commodityCloseTRY) * (1 / inp.eurNow - 1 / eurLast) + commodityFxEUR;
    out.fxEUR = fxEUR;
    out.parts = parts;
    out.otherEUR = gainEUR - fxEUR - parts.reduce((t, p) => t + p.eurDelta, 0);
    out.movers = computeDailyMovers({
      holdings: inp.holdings, closePrices: inp.closePrices,
      rateNow: fxNow, rateClose: rateLastOf, eurNow: inp.eurNow, eurClose: eurLast,
    });
  }
  return out;
}
