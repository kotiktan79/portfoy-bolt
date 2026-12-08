// 2026-10-13: EUR/TRY gün boyu 55.11 kaldı (36 satır), Yahoo kapanışı ~55.31.
// Sapma %0.36, kapanış kârı günler arasında ~€460 kaydı. Bu modül yalnız karar verir;
// euro motoruna dokunmaz. Çağıran, seçilen kuru eskisi gibi source='api' yazar
// (motor exchange_rates'te source=api / ecb okur).

export const FX_DEVIATION_LIMIT = 0.002; // %0.2 — kaynaklar arası sapma eşiği
export const FX_SANITY_LIMIT = 0.10; // %10 — tek yedek bu kadar ayrılıyorsa bozuk sayılır
export const FX_STALE_REPEAT = 6;
export const FX_STALE_HOURS = 6;
// 2026-11-25: open.er gün boyu 55.5585'te (günlük kur, takılı sayıldı), 18:00 UTC'de Yahoo tek
// tik 55.6556 verdi (%0.17), son iyi kur penceresi boştu → tik doğrudan servete yazıldı.
// Canlı tik kaynağı (Yahoo) birincilden bu kadar uzaksa ikinci bir kaynakla doğrulanmalı.
export const FX_TICK_LIMIT = 0.0015; // %0.15
export const FX_TICK_SOURCES = ['yahoo'];
// 2026-12-07: kapanış 55.1737 (open.er, 00:02 UTC günlük kur) yazdı; Yahoo ~55.49, ECB 55.4345.
// "Son iyi kur" bir önceki günün open.er değeriydi (55.1730) — takılı birincille aynı seri.
// Bu yüzden gün içi hareket "son iyi kurdan daha uzak" sayılıp reddedildi, euro hareketi ertesi güne kaydı.
// Son iyi kur birincilden bu kadar yakınsa bağımsız bir hakem değildir; o karşılaştırma yapılmaz.
// %1 sıçrama sınırı ve Yahoo tik doğrulaması aynen kalır.
export const FX_LAST_GOOD_MIN_GAP = 0.001; // %0.1
// open.er günde bir kez (≈00:00 UTC) yenilenir. Kaynağın kendi zamanı bundan eskiyse,
// kayıt geçmişi kısa olsa da birincil bayat sayılır.
export const FX_PRIMARY_MAX_AGE_HOURS = 6;

export interface FxSample {
  rate: number;
  recordedAt: string;
}

export interface FxDecision {
  rate: number | null;
  action: 'primary' | 'secondary' | 'none';
  stale: boolean;
  deviation: number | null;
  secondaryName: string | null;
  /** Doluysa çağıran bunu günlüğe yazmalı. */
  log: string | null;
  /** true: yedek tek kaynaklı tik; çağıran başka bir kaynaktan doğrulama getirip yeniden sormalı. */
  needsConfirm?: boolean;
}

function positive(n: number | null | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function sameQuote(a: number, b: number): boolean {
  return Math.abs(a - b) <= 0.00005;
}

function fmt(n: number): string {
  return n.toFixed(4);
}

function pct(fraction: number): string {
  return (fraction * 100).toFixed(2);
}

/** recent en yeni başta olmak zorunda değil; içeride sıralanır. */
export function isStuckPrimary(
  primary: number,
  recent: FxSample[],
  now: number,
  repeat = FX_STALE_REPEAT,
  staleHours = FX_STALE_HOURS,
): boolean {
  const samples = recent
    .filter(s => positive(s.rate) && Number.isFinite(Date.parse(s.recordedAt)))
    .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
  if (samples.length < repeat) return false;
  const window = samples.slice(0, repeat);
  if (!window.every(s => sameQuote(s.rate, primary))) return false;
  const oldest = Math.min(...window.map(s => Date.parse(s.recordedAt)));
  return now - oldest >= staleHours * 3_600_000;
}

export function decideFxRate(input: {
  pair: string;
  primary: number | null;
  secondary: number | null;
  secondaryName?: string | null;
  recent?: FxSample[];
  now?: number;
  /** Yedekten bağımsız ikinci kaynak (Frankfurter/ECB) — yalnız tik doğrulaması için. */
  confirm?: number | null;
  confirmName?: string | null;
  /** Birincil kaynağın kendi yayın zamanı (open.er time_last_update), ms. */
  primaryUpdatedAt?: number | null;
}): FxDecision {
  const now = input.now ?? Date.now();
  const primary = positive(input.primary) ? input.primary : null;
  const secondary = positive(input.secondary) ? input.secondary : null;
  const name = input.secondaryName || 'yedek';
  const sourceOld = primary != null && positive(input.primaryUpdatedAt)
    && now - input.primaryUpdatedAt >= FX_PRIMARY_MAX_AGE_HOURS * 3_600_000;
  const stale = primary != null && (sourceOld || isStuckPrimary(primary, input.recent ?? [], now));
  const deviation = primary != null && secondary != null
    ? Math.abs(primary - secondary) / secondary
    : null;
  const base = {
    stale,
    deviation,
    secondaryName: secondary != null ? name : null,
  };

  if (primary == null && secondary == null) {
    return { ...base, rate: null, action: 'none', log: null };
  }

  if (primary == null && secondary != null) {
    return {
      ...base,
      rate: secondary,
      action: 'secondary',
      log: `${input.pair}: birincil yok — yedek ${name} ${fmt(secondary)} kullanıldı`,
    };
  }

  if (secondary == null || primary == null) {
    return {
      ...base,
      rate: primary,
      action: 'primary',
      log: stale
        ? `${input.pair}: birincil ${fmt(primary!)} son ${FX_STALE_REPEAT} kayıtta aynı (≥${FX_STALE_HOURS} saat) ama yedek kaynak yok — birincil korundu`
        : null,
    };
  }

  if (deviation != null && deviation > FX_SANITY_LIMIT) {
    return {
      ...base,
      rate: primary,
      action: 'primary',
      log: `${input.pair}: yedek ${name} ${fmt(secondary)} sapma %${pct(deviation)} (> %${pct(FX_SANITY_LIMIT)}), yok sayıldı — birincil ${fmt(primary)} korundu`,
    };
  }

  const disagrees = deviation != null && deviation > FX_DEVIATION_LIMIT && !sameQuote(primary, secondary);
  if (stale) {
    if (sameQuote(primary, secondary)) {
      return { ...base, rate: primary, action: 'primary', log: null };
    }
    const lastGood = (input.recent ?? [])
      .filter(s => positive(s.rate) && Number.isFinite(Date.parse(s.recordedAt))
        && Date.parse(s.recordedAt) <= now && !sameQuote(s.rate, primary))
      .sort((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt))[0];
    if (lastGood) {
      const primaryMove = Math.abs(primary - lastGood.rate) / lastGood.rate;
      const secondaryMove = Math.abs(secondary - lastGood.rate) / lastGood.rate;
      const lastGoodIndependent = Math.abs(lastGood.rate - primary) / primary > FX_LAST_GOOD_MIN_GAP;
      if (secondaryMove > 0.01 || (lastGoodIndependent && secondaryMove > primaryMove)) {
        const why = secondaryMove > 0.01
          ? 'son iyi kura göre %1 üstü sıçrama'
          : 'son iyi kurdan birincilden daha uzak';
        return {
          ...base,
          rate: primary,
          action: 'primary',
          log: `${input.pair}: yedek ${name} ${fmt(secondary)} ${why} (${fmt(lastGood.rate)}) — birincil ${fmt(primary)} korundu`,
        };
      }
    }
    const jump = Math.abs(secondary - primary) / primary;
    if (FX_TICK_SOURCES.includes(name) && jump > FX_TICK_LIMIT) {
      const nearLastGood = !!lastGood && Math.abs(secondary - lastGood.rate) / lastGood.rate <= FX_TICK_LIMIT;
      const confirm = positive(input.confirm) ? input.confirm : null;
      const confirmed = confirm != null && Math.abs(confirm - secondary) < Math.abs(confirm - primary);
      if (!nearLastGood && !confirmed) {
        const cName = input.confirmName || 'ikinci kaynak';
        return {
          ...base,
          rate: primary,
          action: 'primary',
          needsConfirm: confirm == null,
          log: confirm == null
            ? `${input.pair}: yedek ${name} ${fmt(secondary)} birincilden %${pct(jump)} uzak (> %${pct(FX_TICK_LIMIT)}), doğrulayan kaynak yok — tek tik sayıldı, birincil ${fmt(primary)} korundu`
            : `${input.pair}: yedek ${name} ${fmt(secondary)} tik; ${cName} ${fmt(confirm)} birincile daha yakın — birincil ${fmt(primary)} korundu`,
        };
      }
    }
    const why: string[] = [];
    if (stale) why.push(`birincil ${fmt(primary)} son ${FX_STALE_REPEAT} kayıtta aynı (≥${FX_STALE_HOURS} saat)`);
    if (disagrees && deviation != null) why.push(`sapma %${pct(deviation)} (> %${pct(FX_DEVIATION_LIMIT)})`);
    return {
      ...base,
      rate: secondary,
      action: 'secondary',
      log: `${input.pair}: ${why.join('; ')} — yedek ${name} ${fmt(secondary)} kullanıldı`,
    };
  }

  return { ...base, rate: primary, action: 'primary', log: null };
}
