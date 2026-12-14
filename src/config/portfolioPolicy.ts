// ============================================================
// TEK DOĞRU KAYNAK — Portföy Politikası
// ============================================================
// Rebalans Planı (RebalancePlan), X-Ray (xrayService), AI bağlamı (api/lib/aiContext) ve
// AI Advisor (aiAdvisorService) HEPSİ buradan okur.
//
// Profil: Romanya yerleşiği, EUR-bazlı ölçüm, ORTA risk, gelir = DİNAMİK MAAŞ (kâr havuzu).
// Hedef (2026-12-14, kasa hariç portföy): hisse 66 / güvenli taraf 14 / altın 10 / kripto 5 / fon 0 / nakit 5.
// Fon sınıfı plandan çıktı: hedef 0, bant yok. Elde fon yoksa sapma sayılmaz; fon alımı önerilmez.
// Güvenli taraf = Eurobond + Para Piyasası (XEON) + Hazine Bonosu ETF (IB01).
// Haftalık alım: EUR nakitten €1.000, tamamı VWCE. €7.000 EUR nakit kenarda.
// V3YL ve XEON'a yeni alım yok; XEON ancak güvenli taraf %14 altına inerse.
// Detay: src/lib/buyPlan.ts ve src/lib/rebalance.ts
//
// Hisse hedefinin içinde (bilgi, ayrı bant değil): küresel ETF ~%75, TL hisse ~%25.

// Yalnız Türkiye evi bilgi kartı. Holding değildir; hiçbir hesap girdisine eklenmez.
export const HOUSE_NOTE = Object.freeze({ costTRY: 700_000, valueTRY: 3_400_000, paidOn: '2026-12-04' });

export interface AllocationBand {
  min: number;
  max: number;
  target: number;
}

export type AllocationClass = 'stock' | 'safe' | 'commodity' | 'crypto' | 'fund' | 'currency';

// Sınıf → hedef bant (yüzde). Toplam target = 100. Kasa bu hesaba girmez.
// Bantlar hedefin çevresindeki açık aralıklardır (kripto ve nakit ±5'ten daha dardır).
// Fonun bandı yoktur: min = max = hedef = 0. %0 fon bant dışı değildir ve alım adayı olmaz.
export const TARGET_ALLOCATION: Record<AllocationClass, AllocationBand> = {
  stock:     { min: 61, max: 71, target: 66 }, // hisse — büyüme motoru
  safe:      { min: 9,  max: 19, target: 14 }, // eurobond + para piyasası + hazine bonosu ETF
  commodity: { min: 5,  max: 15, target: 10 }, // ALTIN — FİZİKİ, satılamaz
  crypto:    { min: 2,  max: 8,  target: 5  }, // BTC, elle yönetilir
  fund:      { min: 0,  max: 0,  target: 0  }, // planda yok; elde yoksa sapma değil, alım yok
  currency:  { min: 2,  max: 8,  target: 5  }, // likit nakit tamponu (kasa değil)
};

export const CLASS_LABELS: Record<AllocationClass, string> = {
  stock: 'Hisse',
  safe: 'Güvenli taraf',
  commodity: 'Altın',
  crypto: 'Kripto',
  fund: 'Fon',
  currency: 'Nakit',
};

/**
 * Hedefi 0 ve elde değeri 0 olan sınıf (fon) satır ve dilim olmaz.
 * Değer 0'dan büyükse satır durur.
 */
export function allocationClassVisible(targetPct: number, value: number): boolean {
  return !(targetPct === 0 && !(value > 0));
}

/** Hisse satırında gösterilen iç kompozisyon (bilgi). Ayrı rebalans bantı değildir. */
export const STOCK_MIX_HINT = 'İçinde: küresel ETF ~%75, TL hisse ~%25';

// Basit {sınıf: hedef%} haritası (drift hesabı için).
export const TARGET_PCT: Record<string, number> = Object.fromEntries(
  Object.entries(TARGET_ALLOCATION).map(([k, v]) => [k, v.target]),
);

// Güvenli taraf grubu. Yeni para buraya XEON (para piyasası) olarak gider; IB01 yeni alınmaz.
export const SAFE_ASSET_TYPES = new Set(['eurobond', 'money_market', 'treasury_etf', 'bond']);

// Sembol → kayıt kategorisi. Veritabanı hâlâ eurobond dese de ekran ve hesap bunu kullanır.
export const SYMBOL_ASSET_TYPE: Record<string, string> = {
  XEON: 'money_market',
  IB01: 'treasury_etf',
};

export function effectiveAssetType(assetType: string, symbol?: string | null): string {
  const override = SYMBOL_ASSET_TYPE[String(symbol || '').trim().toUpperCase()];
  return override || assetType || 'stock';
}

/** Kasa ve 'cash' tipi rebalans dışıdır (null). Bilinmeyen tipler de dışarıda kalır. */
export function allocationClassOf(assetType: string, symbol?: string | null): AllocationClass | null {
  const t = effectiveAssetType(assetType, symbol);
  if (t === 'cash' || t === 'kasa') return null;
  if (SAFE_ASSET_TYPES.has(t)) return 'safe';
  if (t === 'stock' || t === 'commodity' || t === 'crypto' || t === 'fund' || t === 'currency') return t;
  return null;
}

function evKey(s: string): string {
  return s.trim().toLocaleLowerCase('tr-TR');
}

function isEvLabel(s: string, prefix: boolean): boolean {
  const k = evKey(s);
  const names = ['ev parası', 'ev parasi'];
  return prefix ? names.some(n => k.startsWith(n)) : names.some(n => k === n);
}

/**
 * Ev Parası: hedef ve dengeleme dışı (kasa gibi), ekranda ayrı satır.
 * Kalıcı işaret holdings.house_money. İşaret yokken de GPY1PPF notu,
 * sembolü "Ev Parası" olan nakit ve notu "Ev Parası" ile başlayan TRY currency satırı tanınır.
 */
export function isHouseMoney(h: {
  symbol?: string | null;
  asset_type?: string | null;
  currency?: string | null;
  price_notes?: string | null;
  house_money?: boolean | null;
}): boolean {
  if (h.house_money === true) return true;
  const sym = String(h.symbol || '');
  const notes = String(h.price_notes || '');
  const type = String(h.asset_type || '').toLowerCase();
  const cur = String(h.currency || 'TRY').toUpperCase();
  if (sym.trim().toUpperCase() === 'GPY1PPF' && isEvLabel(notes, true)) return true;
  if (isEvLabel(sym, false)) return true;
  if (type === 'cash' && cur === 'TRY' && (isEvLabel(sym, true) || isEvLabel(notes, true))) return true;
  if (sym.trim().toUpperCase() === 'TRY' && type === 'currency' && isEvLabel(notes, true)) return true;
  return false;
}

/** Dağılım sınıfı. Ev Parası ve kasa null — paydada yok. */
export function allocationClassFor(h: {
  asset_type?: string | null;
  symbol?: string | null;
  currency?: string | null;
  price_notes?: string | null;
  house_money?: boolean | null;
}): AllocationClass | null {
  if (isHouseMoney(h)) return null;
  return allocationClassOf(String(h.asset_type || ''), h.symbol);
}

// Fiziki/satılamaz varlık tipleri — rebalans ASLA "sat" önermez; fazlaysa
// "ekleme yapma, gerisini büyüt → seyrelt" mantığı uygulanır.
export const PHYSICAL_FIXED_TYPES = new Set(['commodity']);

// Dinamik güvenli maaş: reel EUR kârın bu kadarı havuzdan çekilebilir.
export const DYNAMIC_WITHDRAWAL_SAFETY = 0.85;

export const POLICY_META = {
  residence: 'RO',
  baseCurrency: 'EUR',
  horizonYears: 10,
  risk: 'moderate' as const,
  maxDrawdownPct: 20,
};
