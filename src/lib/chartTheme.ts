// Grafik tema sistemi — doğrulanmış kategorik palet + eksen/grid renkleri + formatlar.
//
// Palet, dataviz validator'ından geçirildi (2026-07-03):
//  - Light (beyaz kart yüzeyi):  CVD worst adjacent ΔE 25.0 → PASS
//    (aqua/yellow/magenta <3:1 kontrast → "relief" kuralı: grafiklerin yanında
//     görünür etiket veya tablo şart — dağılım sayfasında tablo zaten var)
//  - Dark (gray-900 kart yüzeyi): tüm kontroller PASS
//
// KURAL: Renk varlık sınıfını izler, sıralamayı değil. Filtre/sıralama değişince
// renk değişmez. 8.+ seri asla yeni renk almaz → "Diğer"e katlanır.

export type AssetTypeKey =
  | 'stock' | 'commodity' | 'currency' | 'crypto' | 'safe'
  | 'eurobond' | 'money_market' | 'treasury_etf' | 'cash' | 'fund';

// Slot sırası CVD-güvenliği için seçildi (blue→yellow→aqua→orange→violet→green→magenta)
const ASSET_COLORS: Record<AssetTypeKey, { light: string; dark: string; name: string }> = {
  stock:     { light: '#2a78d6', dark: '#3987e5', name: 'Hisse/ETF (global)' },
  commodity: { light: '#eda100', dark: '#c98500', name: 'Emtia (Altın)' },
  currency:  { light: '#1baf7a', dark: '#199e70', name: 'Döviz' },
  crypto:    { light: '#eb6834', dark: '#d95926', name: 'Kripto Para' },
  safe:      { light: '#4a3aa7', dark: '#9085e9', name: 'Güvenli taraf' },
  eurobond:  { light: '#4a3aa7', dark: '#9085e9', name: 'Eurobond' },
  money_market: { light: '#0e7490', dark: '#22d3ee', name: 'Para Piyasası' },
  treasury_etf: { light: '#4338ca', dark: '#a5b4fc', name: 'Hazine Bonosu ETF' },
  cash:      { light: '#008300', dark: '#008300', name: 'Nakit' },
  fund:      { light: '#e87ba4', dark: '#d55181', name: 'Fon' },
};

const FALLBACK_SLOT = { light: '#898781', dark: '#898781', name: 'Diğer' };

export function assetColor(assetType: string, isDark: boolean): string {
  const slot = ASSET_COLORS[assetType as AssetTypeKey] || FALLBACK_SLOT;
  return isDark ? slot.dark : slot.light;
}

export function isBistStock(h: { symbol?: string | null; currency?: string | null; asset_type?: string | null }): boolean {
  if (String(h.asset_type || '') !== 'stock') return false;
  const sym = String(h.symbol || '').toUpperCase();
  if (sym.endsWith('.IS')) return true;
  return String(h.currency || '').toUpperCase() === 'TRY';
}

export function stockMarketLabel(holdings: Array<{ symbol?: string | null; currency?: string | null; asset_type?: string | null; quantity?: number | string | null }>): string {
  const stocks = holdings.filter(h => String(h.asset_type || '') === 'stock' && Number(h.quantity) > 0);
  const bist = stocks.some(isBistStock);
  const global = stocks.some(h => !isBistStock(h));
  if (bist && !global) return 'BIST Hisseleri';
  if (global && !bist) return 'Hisse/ETF (global)';
  if (bist && global) return 'Hisse/ETF';
  return 'Hisse/ETF (global)';
}

export function assetName(assetType: string, holdings?: Array<{ symbol?: string | null; currency?: string | null; asset_type?: string | null; quantity?: number | string | null }>): string {
  if (assetType === 'stock' && holdings) return stockMarketLabel(holdings);
  return (ASSET_COLORS[assetType as AssetTypeKey] || FALLBACK_SLOT).name;
}

// Grafik iskeleti (grid/eksen/tooltip) — Tailwind slate/gray tonlarıyla uyumlu
export function chartChrome(isDark: boolean) {
  return {
    grid: isDark ? '#2c2c34' : '#e8e8ee',
    axis: isDark ? '#8a8a95' : '#8a8a95',
    tooltipBg: isDark ? '#111827' : '#ffffff',
    tooltipBorder: isDark ? '#374151' : '#e5e7eb',
    tooltipText: isDark ? '#f9fafb' : '#111827',
    positive: isDark ? '#34d399' : '#059669',
    negative: isDark ? '#f87171' : '#dc2626',
    neutralLine: isDark ? '#6b7280' : '#94a3b8',
  };
}

// ── Sayı formatları ──────────────────────────────────────────────────────
// Eksen: kompakt (₺7,3M) — tooltip/tile: tam sayı, ondalıksız.

export function fmtAxisTRY(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1_000_000) return `${sign}₺${(abs / 1_000_000).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}M`;
  if (abs >= 1_000) return `${sign}₺${(abs / 1_000).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}K`;
  return `${sign}₺${abs.toLocaleString('tr-TR', { maximumFractionDigits: 0 })}`;
}

export function fmtTRY0(n: number): string {
  return '₺' + n.toLocaleString('tr-TR', { maximumFractionDigits: 0 });
}

export function fmtUSD0(n: number): string {
  return '$' + n.toLocaleString('en-US', { maximumFractionDigits: 0 });
}

export function fmtSignedTRY0(n: number): string {
  return (n >= 0 ? '+' : '−') + fmtTRY0(Math.abs(n));
}

// Miktar: tam sayılar ondalıksız, kesirliler en çok 4 anlamlı ondalıkla,
// kuyruk sıfırları olmadan. (37.550,00000000 → 37.550 · 0,06321882 → 0,0632)
export function fmtQty(n: number): string {
  if (!isFinite(n)) return '0';
  if (Number.isInteger(n) || Math.abs(n - Math.round(n)) < 1e-9) {
    return Math.round(n).toLocaleString('tr-TR');
  }
  const decimals = Math.abs(n) >= 1 ? 4 : 6;
  return n.toLocaleString('tr-TR', { maximumFractionDigits: decimals });
}

// Fiyat: büyüklüğe göre ondalık — ₺3.350.478 gibi büyükler tam sayı,
// normal fiyatlar 2 hane, kuruş-altı fiyatlar 4 hane.
export function fmtPrice(n: number): string {
  if (!isFinite(n)) return '0';
  const abs = Math.abs(n);
  const decimals = abs >= 10000 ? 0 : abs >= 1 ? 2 : 4;
  return n.toLocaleString('tr-TR', { maximumFractionDigits: decimals, minimumFractionDigits: abs >= 1 && abs < 10000 ? 2 : 0 });
}

// Recharts YAxis domain'i: 0-tabanlı düz çizgi yerine veriye oturan,
// %1,5 nefes paylı aralık. (Pozitif seriler için; negatifler kırpılmaz.)
export const paddedDomain: [(dataMin: number) => number, (dataMax: number) => number] = [
  (dataMin: number) => (dataMin >= 0 ? Math.floor(dataMin * 0.985) : Math.floor(dataMin * 1.015)),
  (dataMax: number) => Math.ceil(dataMax * 1.015),
];

// EURO cetveli (2026-09-19): Performans sayfası ve K/Z ekranları
export const fmtEUR0 = (n: number) => '€' + Math.round(n).toLocaleString('de-DE');
export const fmtSignedEUR0 = (n: number) => (n >= 0 ? '+' : '−') + fmtEUR0(Math.abs(n));
export const fmtAxisEUR = (n: number) => Math.abs(n) >= 1e6 ? '€' + (n / 1e6).toFixed(1) + 'M' : Math.abs(n) >= 1e3 ? '€' + (n / 1e3).toFixed(0) + 'K' : '€' + Math.round(n);

/** 1-2-2.5-5-10 adımıyla yuvarlak, eşit aralıklı eksen tikleri. */
export function niceTicks(min: number, max: number, targetCount = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0];
  let lo = Math.min(min, max);
  let hi = Math.max(min, max);
  if (lo === hi) {
    const pad = Math.abs(lo) * 0.1 || 1;
    lo -= pad;
    hi += pad;
  }
  const rawStep = (hi - lo) / Math.max(1, targetCount - 1);
  const mag = 10 ** Math.floor(Math.log10(rawStep || 1));
  const residual = rawStep / mag;
  const niceResidual = residual <= 1 ? 1 : residual <= 2 ? 2 : residual <= 2.5 ? 2.5 : residual <= 5 ? 5 : 10;
  const step = niceResidual * mag;
  const niceMin = Math.floor(lo / step) * step;
  const niceMax = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = niceMin; v <= niceMax + step / 2; v += step) {
    ticks.push(Number(v.toPrecision(12)));
  }
  return ticks.length ? ticks : [0];
}

function axisScale(absMax: number): { scale: number; suffix: string } {
  if (absMax >= 1_000_000) return { scale: 1_000_000, suffix: 'M' };
  if (absMax >= 10_000) return { scale: 1_000, suffix: 'K' };
  return { scale: 1, suffix: '' };
}

function decimalsForTicks(ticks: number[], scale: number): number {
  if (scale === 1) return 0;
  const needs = ticks.some((t) => {
    const scaled = Math.abs(t) / scale;
    return Math.abs(scaled - Math.round(scaled)) > 1e-8;
  });
  return needs ? 1 : 0;
}

/** Tik kümesine göre tutarlı eksen etiketi: işaret sembolden önce, K/M aynı basamakla. */
export function fmtNiceAxis(n: number, unit: 'TRY' | 'EUR', ticks: number[] = [n]): string {
  const absMax = Math.max(0, ...ticks.map((t) => Math.abs(t)), Math.abs(n));
  const { scale, suffix } = axisScale(absMax);
  const decimals = decimalsForTicks(ticks.length ? ticks : [n], scale);
  const locale = unit === 'EUR' ? 'de-DE' : 'tr-TR';
  const sym = unit === 'EUR' ? '€' : '₺';
  const sign = n < 0 ? '-' : '';
  const scaled = Math.abs(n) / scale;
  const body = scaled.toLocaleString(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
  return `${sign}${sym}${body}${suffix}`;
}

/** Dar ekranda çubuklar incelmesin diye seriyi ilk/son noktayı koruyarak seyrekleştirir. */
export function downsampleChartPoints<T>(points: T[], maxPoints: number): T[] {
  if (maxPoints < 2 || points.length <= maxPoints) return points;
  const last = points.length - 1;
  const out: T[] = [];
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round((i * last) / (maxPoints - 1));
    const point = points[idx];
    if (out[out.length - 1] !== point) out.push(point);
  }
  return out;
}
