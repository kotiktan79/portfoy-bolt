import { Holding } from '../lib/supabase';
import { INFLATION_EUR } from '../lib/eurPnl';
import { TARGET_ALLOCATION, PHYSICAL_FIXED_TYPES, allocationClassFor, isHouseMoney, effectiveAssetType, CLASS_LABELS, allocationClassVisible, type AllocationClass } from '../config/portfolioPolicy';
import { getFxRatesFromHoldings, holdingValueTRY, holdingCostTRY } from '../lib/fx';
import { isHiddenPosition } from '../lib/openPosition';

export interface XRayFinding {
  id: string;
  severity: 'high' | 'medium' | 'low' | 'info';
  category: 'concentration' | 'dead-money' | 'currency' | 'sector' | 'staleness'
    | 'drift' | 'geographic' | 'tax-loss' | 'winner-ride' | 'diversification' | 'currency-mix';
  title: string;
  detail: string;
  amount?: number;
  symbols?: string[];
}

export interface SectorBreakdown {
  sector: string;
  value: number;
  weight: number;
  count: number;
  symbols: string[];
}

export interface AllocationDrift {
  asset_type: string;
  currentPct: number;
  targetPct: number;
  drift: number; // current - target
  value: number;
}

export interface GeographicExposure {
  region: string;
  value: number;
  pct: number;
}

export interface XRayReport {
  findings: XRayFinding[];
  totalValue: number;
  effectiveCurrencyExposure: number;
  effectiveCurrencyPct: number;
  topConcentration: { symbol: string; weight: number; value: number } | null;
  deadMoneyCount: number;
  deadMoneyTotal: number;
  sectorBreakdown: SectorBreakdown[];
  missingSectors: string[];
  healthScore: number;

  // YENİ — profesyonel metrikler
  hhi: number;                   // Herfindahl-Hirschman concentration index (0-10000)
  diversificationScore: number;  // 0-100 (HHI'den türetilmiş)
  assetClassCount: number;       // kaç farklı asset class
  allocationDrift: AllocationDrift[];
  geographicExposure: GeographicExposure[];
  taxLossOpportunities: { symbol: string; value: number; pnl: number; pnlPct: number }[];
  bigWinners: { symbol: string; value: number; pnlPct: number; weight: number }[];
  eurRate: number;               // TL tutarları €'ya çevirmek için (tek ölçü EUR)
  tlPct: number;                 // gerçek TL maruziyeti (BIST + TL fon + TL nakit) %
  currencyMix: { currency: string; value: number; pct: number }[];
}

export type LetterGrade = 'A+' | 'A' | 'B+' | 'B' | 'C' | 'D';

/** Yüksek uyarı (atıl nakit vb.) varken A / A+ verilmez. Puanın kendisi değişmez. */
export function letterGrade(score: number, findings: Array<{ severity: string }>): { grade: LetterGrade; capped: boolean } {
  const raw: LetterGrade =
    score >= 85 ? 'A+' :
    score >= 75 ? 'A' :
    score >= 65 ? 'B+' :
    score >= 55 ? 'B' :
    score >= 40 ? 'C' : 'D';
  const high = findings.some(f => f.severity === 'high');
  if (high && (raw === 'A+' || raw === 'A')) return { grade: 'B+', capped: true };
  return { grade: raw, capped: false };
}

const BIST_SECTORS: Record<string, string> = {
  GARAN: 'Bankacılık', AKBNK: 'Bankacılık', ISCTR: 'Bankacılık', YKBNK: 'Bankacılık',
  HALKB: 'Bankacılık', VAKBN: 'Bankacılık',
  KCHOL: 'Holding', SAHOL: 'Holding', DOHOL: 'Holding',
  BIMAS: 'Perakende', MGROS: 'Perakende', CCOLA: 'Perakende',
  TUPRS: 'Enerji', PETKM: 'Enerji', AKSEN: 'Enerji',
  ASELS: 'Savunma',
  THYAO: 'Havacılık', PGSUS: 'Havacılık', TAVHL: 'Havacılık',
  ENKAI: 'İnşaat', EKGYO: 'İnşaat',
  TCELL: 'Telekom', TTKOM: 'Telekom',
  EREGL: 'Metal', KRDMD: 'Metal',
  SISE: 'Cam',
  TOASO: 'Otomotiv', FROTO: 'Otomotiv',
  ARCLK: 'Beyaz Eşya', VESTL: 'Beyaz Eşya',
  KOZAL: 'Madencilik', KOZAA: 'Madencilik',
  HEKTS: 'Tarım', GUBRF: 'Tarım',
  SASA: 'Kimya',
};

const KEY_SECTORS = ['Bankacılık', 'Holding', 'Perakende', 'Enerji', 'Savunma', 'Telekom'];

const FUND_CURRENCY_PROXY: Record<string, string> = {
  EUROFON: 'EUR',
};

// PROFİL: Romanya/EUR-bazlı yatırımcı.
// Kullanıcı Romanya'da yaşıyor → EUR ev parası. EUR maruziyeti "risk" değil "ev",
// Hedef dağılım TEK KAYNAKTAN — config/portfolioPolicy (memory ile senkron).
// Eskiden burada ayrı hardcoded hedef vardı (%25 hisse/%25 nakit/%20 eurobond) → AI
// Yönetici ile çelişiyordu. Artık üçü de aynı politikadan okuyor.
const DEFAULT_TARGETS: Record<AllocationClass, number> = {
  stock: TARGET_ALLOCATION.stock.target,
  safe: TARGET_ALLOCATION.safe.target,
  commodity: TARGET_ALLOCATION.commodity.target,
  crypto: TARGET_ALLOCATION.crypto.target,
  fund: TARGET_ALLOCATION.fund.target,
  currency: TARGET_ALLOCATION.currency.target,
};

// Sembol → coğrafi bölge (Global = ABD/Avrupa yabancı hisseler, TR = BIST/TL)
const GLOBAL_SYMBOLS = new Set([
  'JNJ', 'KO', 'PG', 'SCHD', 'NESN', 'AAPL', 'MSFT', 'GOOGL', 'AMZN', 'TSLA',
  'NVDA', 'META', 'V', 'MA', 'WMT', 'XOM',
  'ASML', 'ADYEN', 'PROSUS', 'LVMH', 'TTE', 'SAP', 'BMW', 'SIE',
  'V3YL', 'VWCE', 'VUSA', 'EUNL', 'IWDA',
  'IB01', 'IBTL', 'TLT', 'SGOV', 'BND', 'IUSB', 'JNK', 'HYG',
  'REVOLUT-ROBO', 'XEON', 'IEGE', 'ERNE',   // TL fiyatlı saklansa da yabancı varlık (2026-09-22)
]);

function regionOf(h: Holding): string {
  const sym = (h.symbol || '').toUpperCase();
  if (h.asset_type === 'crypto') return 'Global (Kripto)';
  if (GLOBAL_SYMBOLS.has(sym)) {
    if ((h.currency || '').toUpperCase() === 'USD') return 'Global (USD)';
    if ((h.currency || '').toUpperCase() === 'EUR') return 'Avrupa (EUR)';
    return 'Global';
  }
  if (h.asset_type === 'commodity') return 'Global (Emtia)';
  if (h.asset_type === 'currency') {
    const c = (h.symbol || '').toUpperCase();
    if (c === 'USD' || c === 'USDC') return 'Global (USD)';
    if (c === 'EURO' || c === 'EUR') return 'Avrupa (EUR)';
    return 'Diğer Para';
  }
  if (h.asset_type === 'fund' && sym === 'EUROFON') return 'Avrupa (EUR)';
  return 'Türkiye (TRY)';
}

function isCurrencyHolding(h: Holding): boolean {
  if (h.asset_type === 'currency') return true;
  if (h.asset_type === 'fund' && FUND_CURRENCY_PROXY[h.symbol.toUpperCase()]) return true;
  // Eurobonds count as foreign-currency exposure ONLY when actually denominated
  // in a foreign currency. A TRY-denominated bond (e.g. US900123CJ75, currency
  // ='TRY') would otherwise be double-miscounted as both EUR and TL exposure.
  const kind = effectiveAssetType(h.asset_type, h.symbol);
  if (kind === 'eurobond' || kind === 'money_market' || kind === 'treasury_etf') return (h.currency || 'TRY').toUpperCase() !== 'TRY';
  return false;
}

export function analyzeXRay(holdings: Holding[]): XRayReport {
  const findings: XRayFinding[] = [];
  const fxRates = getFxRatesFromHoldings(holdings);

  const positions = holdings
    .filter(h => !isHiddenPosition(h) && h.asset_type !== 'cash')
    .map(h => ({
      ...h,
      value: holdingValueTRY(h, fxRates),
      cost: holdingCostTRY(h, fxRates),
    }));

  const totalValue = positions.reduce((s, p) => s + p.value, 0);
  if (totalValue === 0) {
    return {
      findings: [], totalValue: 0, effectiveCurrencyExposure: 0, effectiveCurrencyPct: 0,
      topConcentration: null, deadMoneyCount: 0, deadMoneyTotal: 0,
      sectorBreakdown: [], missingSectors: [], healthScore: 0,
      hhi: 0, diversificationScore: 0, assetClassCount: 0,
      allocationDrift: [], geographicExposure: [], taxLossOpportunities: [],
      bigWinners: [], currencyMix: [], eurRate: 1, tlPct: 0,
    };
  }

  // ── 1. Konsantrasyon (mevcut) ──────────────────────────────
  const concentrations = positions
    .map(p => ({ symbol: p.symbol, value: p.value, weight: (p.value / totalValue) * 100 }))
    .sort((a, b) => b.weight - a.weight);
  const topConcentration = concentrations[0] || null;

  // Konsantrasyon uyarısı — currency tipi pozisyonlar nakit-eşdeğeri kabul edilir
  // (ev parası EUR/USD birikim risk değil), bu yüzden hariç tut.
  const topRisk = positions
    .filter(p => p.asset_type !== 'currency')
    .map(p => ({ symbol: p.symbol, weight: (p.value / totalValue) * 100, value: p.value }))
    .sort((a, b) => b.weight - a.weight)[0];

  if (topRisk && topRisk.weight > 25) {
    findings.push({
      id: 'concentration-top',
      severity: topRisk.weight > 35 ? 'high' : 'medium',
      category: 'concentration',
      title: `${topRisk.symbol} portföyün %${topRisk.weight.toFixed(1)}'i`,
      detail: `Tek varlıkta yoğunlaşma riski. Önerilen üst sınır %25 (nakit hariç).`,
      amount: topRisk.value,
      symbols: [topRisk.symbol],
    });
  }

  // ── 2. Herfindahl-Hirschman Index (HHI) ──────────────────────
  // Σ (weight%)² — 10000 tek varlık, <1500 iyi çeşitlenmiş, >2500 yüksek konsantrasyon
  const hhi = concentrations.reduce((s, c) => s + c.weight * c.weight, 0);
  const diversificationScore = Math.max(0, Math.min(100, Math.round(100 - (hhi / 100))));

  if (hhi > 2500) {
    findings.push({
      id: 'hhi-high',
      severity: hhi > 3500 ? 'high' : 'medium',
      category: 'diversification',
      title: `HHI=${hhi.toFixed(0)} — yüksek konsantrasyon`,
      detail: `Herfindahl indexi >2500 ${hhi > 3500 ? 'çok yüksek' : 'yüksek'}. Çeşitlendirme skoru: ${diversificationScore}/100. Top 3 pozisyon: ${concentrations.slice(0, 3).map(c => `${c.symbol} (%${c.weight.toFixed(0)})`).join(', ')}.`,
    });
  }

  // ── 3. Asset Class Sayısı ────────────────────────────────────
  const assetClasses = new Set(positions.map(p => p.asset_type));
  const assetClassCount = assetClasses.size;

  if (assetClassCount < 3) {
    findings.push({
      id: 'low-asset-variety',
      severity: 'medium',
      category: 'diversification',
      title: `Sadece ${assetClassCount} farklı varlık sınıfı`,
      detail: `Sistematik risk yüksek. En az 4-5 sınıf (hisse + fon + kripto + döviz + emtia + tahvil) öneriliyor.`,
    });
  }

  // ── 4. Ölü Sermaye = GETİRİSİZ NAKİT (2026-09-22 düzeltmesi) ──
  // Eski kural fiyatı ±%2 içinde kalan her pozisyonu 'ölü' sayıyordu → IB01/XEON gibi faiz işleyen
  // kısa vadeli fonları (tasarımı gereği düz fiyat) suçlarken sıfır getirili €60k nakdi görmüyordu.
  // Şimdi: döviz/nakit pozisyonlarının politika hedefini (%5) aşan kısmı = atıl para.
  const cashTarget = (TARGET_ALLOCATION.currency?.target ?? 5) / 100;
  const cashPositions = positions.filter(p => p.asset_type === 'currency').sort((a, b) => b.value - a.value);
  const cashTotal = cashPositions.reduce((s, p) => s + p.value, 0);
  const deadMoneyTotal = Math.max(0, cashTotal - totalValue * cashTarget);
  const deadMoney = deadMoneyTotal > 0 ? cashPositions : [];

  if (deadMoneyTotal > totalValue * 0.02) {
    findings.push({
      id: 'dead-money',
      severity: deadMoneyTotal > totalValue * 0.20 ? 'high' : deadMoneyTotal > totalValue * 0.08 ? 'medium' : 'low',
      category: 'dead-money',
      title: `Getirisi olmayan nakit %${(cashTotal / totalValue * 100).toFixed(0)} — hedef %${Math.round(cashTarget * 100)}`,
      detail: `${cashPositions.map(p => `${p.symbol === 'EURO' ? 'EUR' : p.symbol} €${Math.round(p.value / fxRates.eur).toLocaleString('de-DE')}`).join(' + ')} sıfır getiride; hedef üstü €${Math.round(deadMoneyTotal / fxRates.eur).toLocaleString('de-DE')}. Enflasyon her yıl ~%${Math.round(INFLATION_EUR * 100)}'ünü yiyor. Haftalık plan: EUR nakitten €1.000, tamamı VWCE. €7.000 kenarda kalır.`,
      amount: deadMoneyTotal,
      symbols: cashPositions.map(p => p.symbol),
    });
  }

  // ── 5. Döviz Maruziyeti — Romanya/EUR profil ─────────────────
  // Ev parası EUR. EUR pozisyonları "risk" değil "anavatan". Asıl FX riski:
  // TL ve yabancı paralar. TL exposure >%35 ise alarm (BIST hisseleri + TL nakit).
  const currencyHoldings = positions.filter(isCurrencyHolding);
  const effectiveCurrencyExposure = currencyHoldings.reduce((s, p) => s + p.value, 0);
  const effectiveCurrencyPct = (effectiveCurrencyExposure / totalValue) * 100;

  // Ev parası (EUR) ve EUR endeksli pozisyonlar
  const eurExposure = positions.filter(p => {
    const cur = (p.currency || '').toUpperCase();
    const sym = p.symbol.toUpperCase();
    if (p.asset_type === 'currency') return sym === 'EURO' || sym === 'EUR';
    if (p.asset_type === 'fund' && sym === 'EUROFON') return true;
    return cur === 'EUR';
  }).reduce((s, p) => s + p.value, 0);
  const eurPct = (eurExposure / totalValue) * 100;

  // TL maruziyeti (BIST + TL nakit + TL fonlar)
  const tlExposure = positions.filter(p => {
    const cur = (p.currency || '').toUpperCase();
    const sym = p.symbol.toUpperCase();
    if (cur !== 'TRY') return false;
    // TL FİYATLI ≠ TL VARLIĞI: altın, kripto, eurobond ve global ETF'ler TL ile fiyatlansa da TL riski taşımaz (2026-09-22)
    const kind = effectiveAssetType(p.asset_type, p.symbol);
    if (kind === 'commodity' || kind === 'crypto' || kind === 'eurobond' || kind === 'money_market' || kind === 'treasury_etf') return false;
    if (GLOBAL_SYMBOLS.has(sym)) return false;
    // currency tipi pozisyonlar TL fiyatlı saklanır ama yalnız TRY/TL nakit gerçekten TL'dir
    if (p.asset_type === 'currency') return sym === 'TRY' || sym === 'TL';
    return true;   // BIST hissesi, TL fon
  }).reduce((s, p) => s + p.value, 0);
  const tlPct = (tlExposure / totalValue) * 100;

  if (tlPct > 35) {
    findings.push({
      id: 'tl-exposure',
      severity: tlPct > 55 ? 'high' : 'medium',
      category: 'currency',
      title: `TL maruziyeti %${tlPct.toFixed(1)}`,
      detail: `Romanya/EUR-bazlı yatırımcı için TL yabancı para riskidir. BIST hisseleri + TL fonlar dahil. Eşik %35.`,
      amount: tlExposure,
    });
  }

  // EUR çok düşükse uyar (ev parası yetersiz)
  if (eurPct < 20 && totalValue > 100000) {
    findings.push({
      id: 'low-home-currency',
      severity: 'low',
      category: 'currency',
      title: `EUR maruziyeti sadece %${eurPct.toFixed(1)}`,
      detail: `Ev paranı düşük tutuyorsun. Romanya'da yaşıyorsan EUR pozisyon %25-40 sağlıklı denge.`,
    });
  }

  // ── 6. Currency Mix — döviz içinde tek currency dominantsa ────
  // Kullanıcı 'currency' tipi holding'leri (USD/EURO) TRY currency-field ile saklıyor
  // (TL fiyat olarak). Bu yüzden symbol'a bakmak gerek, currency field'a değil.
  const detectCcy = (p: typeof positions[number]): string => {
    const sym = (p.symbol || '').toUpperCase();
    if (p.asset_type === 'currency') {
      // currency tipi: symbol = currency kodu
      if (sym === 'USD' || sym === 'USDC') return 'USD';
      if (sym === 'EURO' || sym === 'EUR') return 'EUR';
      if (sym === 'GBP') return 'GBP';
      if (sym === 'CHF') return 'CHF';
      if (sym === 'RON') return 'RON';
      if (sym === 'RUB') return 'RUB';
      return sym;
    }
    // eurobond/fund/stock için holding.currency field'ı doğru kaynak
    const cur = (p.currency || '').toUpperCase();
    if (cur === 'USD' || cur === 'EUR' || cur === 'GBP') return cur;
    // EUROFON gibi proxy
    if (p.asset_type === 'fund' && FUND_CURRENCY_PROXY[sym]) return FUND_CURRENCY_PROXY[sym];
    return 'EUR'; // default eurobond/intl
  };
  const currencyByCcy: Record<string, number> = {};
  for (const p of currencyHoldings) {
    const key = detectCcy(p);
    currencyByCcy[key] = (currencyByCcy[key] || 0) + p.value;
  }
  const currencyMix = Object.entries(currencyByCcy)
    .map(([currency, value]) => ({ currency, value, pct: (value / totalValue) * 100 }))
    .sort((a, b) => b.value - a.value);

  // 'currency-mix' (USD+EUR 50/50) bulgusu KAPATILDI (2026-09-22): tek plan güvenli bacağı EUR'da toplar, USD ağırlığı bilinçli düşer.
  if (false as boolean && currencyMix.length > 0 && currencyMix[0].pct > 30 && effectiveCurrencyPct > 35) {
    findings.push({
      id: 'currency-mix',
      severity: currencyMix[0].pct > 45 ? 'medium' : 'low',
      category: 'currency-mix',
      title: `${currencyMix[0].currency} dövizin %${(currencyMix[0].value / effectiveCurrencyExposure * 100).toFixed(0)}'i`,
      detail: `Döviz içinde tek currency'e bağlısın. USD + EUR dengesi öneriliyor (50/50).`,
    });
  }

  // ── 7. Coğrafi Maruziyet ─────────────────────────────────────
  const regionMap: Record<string, number> = {};
  for (const p of positions) {
    const r = regionOf(p);
    regionMap[r] = (regionMap[r] || 0) + p.value;
  }
  const geographicExposure = Object.entries(regionMap)
    .map(([region, value]) => ({ region, value, pct: (value / totalValue) * 100 }))
    .sort((a, b) => b.value - a.value);

  const trPct = geographicExposure.filter(r => r.region.startsWith('Türkiye')).reduce((s, r) => s + r.pct, 0);
  // Romanya'da yaşayan biri için TR exposure = emerging market.
  // %10-30 sağlıklı, >%40 fazla EM yoğunluğu.
  if (trPct > 40) {
    findings.push({
      id: 'tr-concentration',
      severity: trPct > 60 ? 'high' : 'medium',
      category: 'geographic',
      title: `Türkiye maruziyeti %${trPct.toFixed(0)}`,
      detail: `EM (emerging market) ağırlığın yüksek. EUR/Global ETF (V3YL, VWCE) ile dengele.`,
    });
  } else if (false as boolean && trPct < 5 && totalValue > 100000) {   // 'EM'e git' önerisi planla çelişir — KAPALI (2026-09-22)
    findings.push({
      id: 'no-em-exposure',
      severity: 'info',
      category: 'geographic',
      title: `EM (Türkiye) maruziyeti %${trPct.toFixed(0)}`,
      detail: `EM allokasyonun çok düşük. %10-25 sağlıklı çeşitlendirme.`,
    });
  }

  // ── 8. Sektör Eksikliği (mevcut) ─────────────────────────────
  const stocks = positions.filter(p => p.asset_type === 'stock');
  const stockTotal = stocks.reduce((s, p) => s + p.value, 0);
  const sectorMap: Record<string, SectorBreakdown> = {};
  for (const s of stocks) {
    const sector = BIST_SECTORS[s.symbol.toUpperCase()] || 'Diğer';
    if (!sectorMap[sector]) sectorMap[sector] = { sector, value: 0, weight: 0, count: 0, symbols: [] };
    sectorMap[sector].value += s.value;
    sectorMap[sector].count++;
    sectorMap[sector].symbols.push(s.symbol);
  }
  for (const sector of Object.values(sectorMap)) {
    sector.weight = stockTotal > 0 ? (sector.value / stockTotal) * 100 : 0;
  }
  const sectorBreakdown = Object.values(sectorMap).sort((a, b) => b.value - a.value);
  // 'Eksik sektör' KALDIRILDI (2026-09-22): tek plan BIST'e taze para koymuyor; sektör listesi yalnız bilgi.
  const missingSectors: string[] = [];
  void KEY_SECTORS;

  if (missingSectors.length > 0 && stocks.length >= 5) {   // artık hiç tetiklenmez (dizi boş) — geriye uyum
    findings.push({
      id: 'missing-sectors',
      severity: missingSectors.length > 3 ? 'medium' : 'low',
      category: 'sector',
      title: `${missingSectors.length} ana sektör eksik veya çok az`,
      detail: `${missingSectors.join(', ')} — BIST temettü/büyüme dengesini aşağı çekiyor.`,
    });
  }

  // ── 9. Asset Class Hedef Sapması (Drift) ─────────────────────
  const valueByClass: Record<string, number> = {};
  let houseValue = 0;
  for (const p of positions) {
    if (isHouseMoney(p)) { houseValue += p.value; continue; }
    const cls = allocationClassFor(p);
    if (!cls) continue;
    valueByClass[cls] = (valueByClass[cls] || 0) + p.value;
  }
  const allocBase = totalValue - houseValue;
  // Hedef 0 ve değer 0 (fon, elde yok) X-Ray satırı değildir. Değer > 0 ise sapma görünür.
  const allocationDrift: AllocationDrift[] = (Object.keys(DEFAULT_TARGETS) as AllocationClass[]).map(at => {
    const value = valueByClass[at] || 0;
    const currentPct = allocBase > 0 ? (value / allocBase) * 100 : 0;
    const targetPct = DEFAULT_TARGETS[at];
    return { asset_type: at, value, currentPct, targetPct, drift: currentPct - targetPct };
  }).filter(d => allocationClassVisible(d.targetPct, d.value));

  const bigDrifts = allocationDrift.filter(d => Math.abs(d.drift) > 10);
  if (bigDrifts.length > 0) {
    const top = bigDrifts.sort((a, b) => Math.abs(b.drift) - Math.abs(a.drift))[0];
    findings.push({
      id: 'allocation-drift',
      severity: Math.abs(top.drift) > 20 ? 'medium' : 'low',
      category: 'drift',
      title: `${bigDrifts.length} varlık sınıfı hedeften sapmış`,
      detail: `En büyük sapma: ${CLASS_LABELS[top.asset_type as AllocationClass] || top.asset_type} %${top.currentPct.toFixed(0)} (hedef %${top.targetPct}, sapma ${top.drift > 0 ? '+' : ''}${top.drift.toFixed(0)} puan). Bant dışındaysa önce satışsız adım; ±10 puanı geçince tutar.`,
    });
  }

  // ── 10. Vergi-Avantajlı Satış Fırsatı (Tax Loss Harvest) ─────
  const taxLossOpportunities = positions
    .filter(p => p.cost > 0 && p.asset_type !== 'currency' && !PHYSICAL_FIXED_TYPES.has(p.asset_type))
    .map(p => {
      const pnl = p.value - p.cost;
      const pnlPct = (pnl / p.cost) * 100;
      return { symbol: p.symbol, value: p.value, pnl, pnlPct };
    })
    .filter(p => p.pnlPct < -10 && p.value > 5000)
    .sort((a, b) => a.pnlPct - b.pnlPct);

  if (taxLossOpportunities.length > 0) {
    const totalLoss = taxLossOpportunities.reduce((s, p) => s + p.pnl, 0);
    findings.push({
      id: 'tax-loss-harvest',
      severity: 'info',
      category: 'tax-loss',
      title: `${taxLossOpportunities.length} pozisyonda kayıp realizasyon fırsatı`,
      detail: `${taxLossOpportunities.slice(0, 3).map(p => `${p.symbol} (%${p.pnlPct.toFixed(0)} TL)`).join(', ')} — toplam €${Math.round(Math.abs(totalLoss) / fxRates.eur).toLocaleString('de-DE')} realize edilmemiş zarar (bilgi; satış rotasyonu durduruldu).`,
      amount: Math.abs(totalLoss),
      symbols: taxLossOpportunities.map(p => p.symbol),
    });
  }

  // ── 11. Winner-ride: Büyük kârda büyük pozisyonlar ───────────
  const bigWinners = positions
    .filter(p => p.cost > 0 && p.asset_type !== 'currency')
    .map(p => {
      const pnl = p.value - p.cost;
      const pnlPct = (pnl / p.cost) * 100;
      const weight = (p.value / totalValue) * 100;
      return { symbol: p.symbol, value: p.value, pnlPct, weight };
    })
    .filter(p => p.pnlPct > 50 && p.weight > 5)
    // Fiziki altın politika gereği SATILMAZ → trim önerisine girmez (2026-09-22)
    .filter(p => !PHYSICAL_FIXED_TYPES.has(positions.find(x => x.symbol === p.symbol)?.asset_type || ''))
    .sort((a, b) => b.pnlPct - a.pnlPct);

  if (bigWinners.length > 0) {
    findings.push({
      id: 'winners-ride',
      severity: 'info',
      category: 'winner-ride',
      title: `${bigWinners.length} pozisyon %50+ kârda (TL nominal)`,
      detail: `${bigWinners.slice(0, 3).map(p => `${p.symbol} (+%${p.pnlPct.toFixed(0)} TL, ağırlık %${p.weight.toFixed(0)})`).join(', ')} — bilgi: satış rotasyonu durduruldu (21.08 kararın), euro bazlı kâr daha düşük.`,
      symbols: bigWinners.map(p => p.symbol),
    });
  }

  // ── 12. Stale Prices (mevcut) ────────────────────────────────
  const stale = positions.filter(p => {
    if (!p.updated_at) return false;
    const days = (Date.now() - new Date(p.updated_at).getTime()) / (1000 * 60 * 60 * 24);
    return days > 7;
  });
  if (stale.length > positions.length * 0.3) {
    findings.push({
      id: 'stale-prices',
      severity: 'low',
      category: 'staleness',
      title: `${stale.length} pozisyon fiyatı 7+ gün eski`,
      detail: 'Fiyat güncelleme cron çalışmıyor olabilir. /api/cron/daily-snapshot kontrol et.',
      symbols: stale.map(p => p.symbol),
    });
  }

  // ── Health Score — Romanya/EUR profili ──────────────────────
  let healthScore = 100;
  // Konsantrasyon (currency hariç)
  if (topRisk && topRisk.weight > 35) healthScore -= 25;
  else if (topRisk && topRisk.weight > 25) healthScore -= 10;
  // Atıl nakit (politika hedefinin üstü): %35 atıl → −20
  healthScore -= Math.min(20, (deadMoneyTotal / totalValue) * 57);
  // TL maruziyeti = foreign currency risk
  if (tlPct > 55) healthScore -= 15;
  else if (tlPct > 35) healthScore -= 8;
  // EUR (ev parası) yetersiz
  if (eurPct < 15 && totalValue > 100000) healthScore -= 5;
  // Sektör eksikliği cezası yok (2026-09-22): plan BIST'e taze para koymuyor
  // HHI konsantrasyon
  if (hhi > 3500) healthScore -= 15;
  else if (hhi > 2500) healthScore -= 8;
  // Asset class variety
  if (assetClassCount < 3) healthScore -= 8;
  // TR EM exposure aşırı
  if (trPct > 60) healthScore -= 10;
  else if (trPct > 40) healthScore -= 5;
  healthScore = Math.max(0, Math.round(healthScore));

  return {
    findings: findings.sort((a, b) => {
      const order = { high: 0, medium: 1, low: 2, info: 3 };
      return order[a.severity] - order[b.severity];
    }),
    totalValue,
    effectiveCurrencyExposure,
    effectiveCurrencyPct,
    topConcentration,
    deadMoneyCount: deadMoney.length,
    deadMoneyTotal,
    sectorBreakdown,
    missingSectors,
    healthScore,
    hhi: Math.round(hhi),
    diversificationScore,
    assetClassCount,
    allocationDrift,
    geographicExposure,
    taxLossOpportunities,
    bigWinners,
    currencyMix,
    eurRate: fxRates.eur,
    tlPct,
  };
}
