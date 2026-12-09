// Kur / fiyat kırılımının para birimi. Değerleme (servet, günlük toplam, maaş) değişmez:
// tutar hâlâ kotasyon birimiyle euroya çevrilir. Yalnız "kur payı" ile "fiyat payı"nın
// ayrımı bu baza bakar.
//
// Gram altın TL/gram kotelidir ama fiyatı ABD altını × USD/TRY izler. Kur payı bu yüzden
// EUR/TRY değil, saklanan EURO ve USD kurlarından türeyen EUR/USD hareketidir.
// TL hisse/fon TRY kalır; USD nakit ve USD varlık kendi biriminde kalır.

export interface BasisRates { usd: number; eur: number; gbp?: number }

export function fxBasisCurrency(asset: { asset_type?: string | null; currency?: string | null }): string {
  const quote = String(asset.currency || 'TRY').toUpperCase();
  if (String(asset.asset_type || '').toLowerCase() === 'commodity') return 'USD';
  return quote;
}

export interface PriceFxSplit {
  /** Baz fiyattaki değişim, bugünkü baz/euro kuruyla. */
  priceEUR: number;
  /** Dünkü baz fiyat sabitken baz para biriminin euroya karşı hareketi. */
  fxEUR: number;
  /** İkisinin toplamı = kotasyonla hesaplanan euro değer değişimi. */
  netEUR: number;
  /** Baz, kotasyondan farklı (TL gram altın → USD). Satırda kur ve fiyat ayrı yazılmaz. */
  combined: boolean;
}

// fx.ts ile aynı çeviri (ölçüme sabit çapraz sızmasın diye oradan import edilmez; api zinciri de fx.ts'e bağlanmaz).
const USD_CROSS: Record<string, number> = { RUB: 86, RON: 4.52, CHF: 0.81 };

function unitTRY(ccy: string, rates: BasisRates): number {
  const c = (ccy || 'TRY').toUpperCase();
  let n = 1;
  if (c === 'TRY') n = 1;
  else if (c === 'USD') n = rates.usd;
  else if (c === 'EUR') n = rates.eur;
  else if (c === 'GBP') n = rates.gbp ?? rates.usd * 1.27;
  else if (USD_CROSS[c]) n = rates.usd / USD_CROSS[c];
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Kotasyon fiyatını baz para birimine çevirip kur ve fiyat payına ayırır. Baz kuru yoksa kotasyon bazı kullanılır; kur uydurulmaz. */
export function splitPriceAndFx(input: {
  quantity: number;
  priceNow: number;
  pricePrev: number;
  quote: string;
  basis: string;
  now: BasisRates;
  prev: BasisRates;
}): PriceFxSplit {
  const quote = String(input.quote || 'TRY').toUpperCase();
  const asked = String(input.basis || quote).toUpperCase();
  const eurNow = input.now.eur;
  const eurPrev = input.prev.eur;
  const qNow = unitTRY(quote, input.now);
  const qPrev = unitTRY(quote, input.prev);
  const bNow = unitTRY(asked, input.now);
  const bPrev = unitTRY(asked, input.prev);
  const basisOk = asked !== quote && qNow > 0 && qPrev > 0 && bNow > 0 && bPrev > 0 && eurNow > 0 && eurPrev > 0;
  if (!basisOk) {
    const fNow = qNow > 0 ? qNow : 1;
    const fPrev = qPrev > 0 ? qPrev : 1;
    const priceEUR = eurNow > 0 ? input.quantity * (input.priceNow - input.pricePrev) * fNow / eurNow : 0;
    const fxEUR = eurNow > 0 && eurPrev > 0 ? input.quantity * input.pricePrev * (fNow / eurNow - fPrev / eurPrev) : 0;
    return { priceEUR, fxEUR, netEUR: priceEUR + fxEUR, combined: false };
  }
  const gNow = input.priceNow * qNow / bNow;
  const gPrev = input.pricePrev * qPrev / bPrev;
  const fxEUR = input.quantity * gPrev * (bNow / eurNow - bPrev / eurPrev);
  const priceEUR = input.quantity * (gNow - gPrev) * (bNow / eurNow);
  return { priceEUR, fxEUR, netEUR: priceEUR + fxEUR, combined: true };
}
