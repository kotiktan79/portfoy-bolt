import { describe, it, expect } from 'vitest';
import { makeRateSeries, eurGainBetween, fxDriftTRY, monthlyRows, CARRY_RESET_MONTH, POOL_CAP_EUR } from './eurPnl';
import { sumRealizedTryBetween } from './portfolioMetrics';

const eur = makeRateSeries([{ date: '2026-08-01', rate: 54.7 }, { date: '2026-08-31', rate: 55.94 }], 55);
const usd = makeRateSeries([{ date: '2026-08-01', rate: 47.5 }, { date: '2026-08-31', rate: 48.25 }], 48);

describe('eurPnl', () => {
  it('(a) USD nakit $34K sabit, USD/TRY +%1,6, EUR/TRY +%2,3 → EUR kâr = EUR/USD kaymasından ibaret (küçük −)', () => {
    const a = { date: '2026-08-01', totalValue: 34000 * 47.5, totalInvestment: 34000 * 38.2 };
    const b = { date: '2026-08-31', totalValue: 34000 * 48.25, totalInvestment: 34000 * 38.2 };
    const g = eurGainBetween(a, b, eur);
    // $34.000: 34000×47.5/54.7 = €29.525 → 34000×48.25/55.94 = €29.326 → −€199 (EUR güçlendi). Kur "kâr"ı YOK.
    expect(g).toBeCloseTo(34000 * 48.25 / 55.94 - 34000 * 47.5 / 54.7, 4);
    expect(Math.abs(g)).toBeLessThan(250);
  });
  it('(b) sadece EUR nakit €30.100, kur ne olursa olsun → kâr 0', () => {
    const a = { date: '2026-08-01', totalValue: 30100 * 54.7, totalInvestment: 30100 * 48 };
    const b = { date: '2026-08-31', totalValue: 30100 * 55.94, totalInvestment: 30100 * 48 };
    expect(eurGainBetween(a, b, eur)).toBeCloseTo(0, 6);
  });
  it('(c) yeni para kâr değil', () => {
    const a = { date: '2026-08-01', totalValue: 1_000_000, totalInvestment: 800_000 };
    const b = { date: '2026-08-31', totalValue: 1_000_000 * (55.94 / 54.7) + 100_000, totalInvestment: 900_000 };
    expect(eurGainBetween(a, b, eur)).toBeCloseTo(0, 6);
  });
  it('(d) satış: hasılat portföyde kalır, kâr değişmez (realize geri eklenir)', () => {
    const a = { date: '2026-08-01', totalValue: 130 * 54.7, totalInvestment: 100 * 54.7 };
    const b = { date: '2026-08-31', totalValue: 130 * 55.94, totalInvestment: 0 };
    const realizedTRY = 30 * 55.94;
    // maliyet 100→0 çıktı (Δ=−5470), realize +1678 → akış = −5470 − 1678 = −7148 TL = −€127.8 ← hasılatın kendisi (130€×55.94=7272; lot maliyeti farkı)
    const g = eurGainBetween(a, b, eur, { realizedTRY });
    expect(g).toBeCloseTo(130 - 130 - (0 - 100 * 54.7 - realizedTRY) / 55.94, 4);
  });
  it('(e) kur-drift: €7.188 V3YL maliyeti, EUR/TRY 54.7→55.94, alım yok → drift = 7188×1.24 TL; akıştan düşülünce kâr 0', () => {
    const a = { date: '2026-08-01', totalValue: 7188 * 54.7, totalInvestment: 7188 * 54.7 };
    const b = { date: '2026-08-31', totalValue: 7188 * 55.94, totalInvestment: 7188 * 55.94 }; // snapshot maliyeti kurla büyüdü
    const ser = (c: string) => (c === 'USD' ? usd : c === 'EUR' ? eur : null);
    const drift = fxDriftTRY([{ currency: 'EUR', costNative: 7188 }], '2026-08-01', '2026-08-31', ser);
    expect(drift).toBeCloseTo(7188 * (55.94 - 54.7), 4);
    expect(eurGainBetween(a, b, eur, { fxDriftTRY: drift })).toBeCloseTo(0, 6);
    expect(eurGainBetween(a, b, eur)).toBeLessThan(-100); // drift düşülmezse sahte zarar
  });
  it('(e2) kuru bilinmeyen para birimi: drift 0 katar, hesap çökmez (2026-09-27)', () => {
    const ser = (c: string) => (c === 'USD' ? usd : c === 'EUR' ? eur : null);
    const d = fxDriftTRY([{ currency: 'RUB', costNative: 1_000_000 }, { currency: 'EUR', costNative: 100 }], '2026-08-01', '2026-08-31', ser);
    expect(d).toBeCloseTo(100 * (55.94 - 54.7), 6);      // yalnız EUR bacağı sayıldı, RUB sessizce 0
  });

  it('(e3) TEMETTÜ portföyden çıkınca zarar sayılmaz, akış olur (2026-09-27)', () => {
    // Kapanış 100.000 TL. Temettü 5.000 TL ödendi: hissenin fiyatı düştü (servet 95.000) ve para KASAYA geçti.
    // Kur sabit 50. Düzeltme yoksa −€100 zarar görünür; payout akış olarak düşülünce kâr 0 olur.
    const a = { date: '2026-08-01', totalValue: 100_000, totalInvestment: 80_000 };
    const b = { date: '2026-08-02', totalValue: 95_000, totalInvestment: 80_000 };
    const flat = makeRateSeries([{ date: '2026-08-01', rate: 50 }, { date: '2026-08-02', rate: 50 }], 50);
    expect(eurGainBetween(a, b, flat)).toBeCloseTo(-100, 6);                        // düzeltme yok → sahte zarar
    expect(eurGainBetween(a, b, flat, { payoutTRY: 5_000 })).toBeCloseTo(0, 6);     // akış olarak düşüldü → kâr 0
  });

  it('(e4) temettü portföyde KALIRSA düzeltme yapılmaz (servet zaten değişmedi)', () => {
    // Fiyat düştü ama nakit portföy içine geçti → toplam servet aynı → kâr 0; payout GEÇİLMEMELİ.
    const a = { date: '2026-08-01', totalValue: 100_000, totalInvestment: 80_000 };
    const b = { date: '2026-08-02', totalValue: 100_000, totalInvestment: 80_000 };
    const flat = makeRateSeries([{ date: '2026-08-01', rate: 50 }, { date: '2026-08-02', rate: 50 }], 50);
    expect(eurGainBetween(a, b, flat)).toBeCloseTo(0, 6);
    // yanlışlıkla payout geçilirse SAHTE KÂR doğar — bu yüzden destination='kasa' şartı var
    expect(eurGainBetween(a, b, flat, { payoutTRY: 5_000 })).toBeCloseTo(100, 6);
  });

  it('(e5) snapshot GÜNÜ OLMAYAN temettü/realize ERTELENİR — kapanmış güne sahte kâr yazılmaz (hakem 2026-09-27)', () => {
    // Snapshot serisi 1-2 Ağustos. Temettü 5 Ağustos tarihli (henüz snapshot yok).
    // Eski davranış: son güne (2 Ağustos, KAPANMIŞ) yazılıp +€100 sahte kâr üretiyordu.
    const model = buildEurModel({
      snapshots: [
        { snapshot_date: '2026-08-01', total_value: 100_000, total_investment: 80_000 },
        { snapshot_date: '2026-08-02', total_value: 100_000, total_investment: 80_000 },
      ],
      eurRates: [{ recorded_at: '2026-08-01', rate: 50 }, { recorded_at: '2026-08-02', rate: 50 }],
      usdRates: [{ recorded_at: '2026-08-01', rate: 40 }, { recorded_at: '2026-08-02', rate: 40 }],
      transactions: [], cashSells: [], holdings: [],
      usdNow: 40, reliableFrom: '2026-08-01', annualInflation: 0,
      payouts: [{ date: '2026-08-05', amount: 5_000, currency: 'TRY' }],
    });
    expect(model.daily[1].gainEUR).toBeCloseTo(0, 6);          // sahte kâr YOK
    expect(model.health.pendingAdjustments).toBe(1);            // ertelendi ve görünür
  });

  it('(e6) snapshot günü GELDİĞİNDE temettü doğru güne işlenir', () => {
    const model = buildEurModel({
      snapshots: [
        { snapshot_date: '2026-08-01', total_value: 100_000, total_investment: 80_000 },
        { snapshot_date: '2026-08-05', total_value: 95_000, total_investment: 80_000 },   // temettü kadar düştü
      ],
      eurRates: [{ recorded_at: '2026-08-01', rate: 50 }, { recorded_at: '2026-08-05', rate: 50 }],
      usdRates: [{ recorded_at: '2026-08-01', rate: 40 }, { recorded_at: '2026-08-05', rate: 40 }],
      transactions: [], cashSells: [], holdings: [],
      usdNow: 40, reliableFrom: '2026-08-01', annualInflation: 0,
      payouts: [{ date: '2026-08-05', amount: 5_000, currency: 'TRY' }],
    });
    expect(model.daily[1].gainEUR).toBeCloseTo(0, 6);           // düşüş akışla eşleşti → kâr 0
    expect(model.health.pendingAdjustments).toBeUndefined();
  });

  it('(e7) anlık drift BİRİM BAZINDA: ruble maliyeti EUR/TRY farkıyla çarpılmaz (hakem 2026-09-27)', () => {
    // 1.000.000 ₽ maliyet. Kapanıştan şimdiye: EUR/TRY 50→52 (büyük), RUB/TRY 0,60→0,61 (küçük).
    // Eski kod rubleyi 'EUR' kovasına atıp drift = 1.000.000 × 2 = 2.000.000 TL hesaplıyordu (doğrusu 10.000 TL).
    const model: any = {
      daily: [{ date: '2026-08-02', wealthEUR: 2000, gainEUR: 0, totalValueTRY: 100_000, eurRate: 50, usdRate: 40 }],
      months: [], health: { ok: true, lastEurRateDay: '2026-08-02', lastSnapDay: '2026-08-02' },
      lastSnapshot: { date: '2026-08-02', totalValue: 100_000, totalInvestment: 100_000 },
      foreignCostsAtLast: [{ currency: 'RUB', costNative: 1_000_000 }],
      ratesAtLast: { USD: 40, EUR: 50, RUB: 0.60 },
    };
    const holdings = [{ symbol: 'RUBPOS', asset_type: 'currency', currency: 'RUB', quantity: 1_000_000, current_price: 1, purchase_price: 1 }];
    const g = liveEurGain(model, { holdings, usdNow: 40, eurNow: 52, otherNow: { RUB: 0.61 } })!;
    // V = 1.000.000 × 1 × 0,61 = 610.000 TL → €11.730,77 ; V0/e0 = 100.000/50 = €2.000
    // akış = (I − I0) − drift = (610.000 − 100.000) − 1.000.000×(0,61−0,60) = 510.000 − 10.000 = 500.000
    // kâr = 11.730,77 − 2.000 − 500.000/52 = 11.730,77 − 2.000 − 9.615,38 = €115,39
    expect(g.gainEUR).toBeCloseTo(610_000 / 52 - 2_000 - (510_000 - 10_000) / 52, 6);
    expect(g.unknownCcy).toBeUndefined();
  });

  it('(e8) kuru BİLİNMEYEN birim anlık hesaba katılmaz ve bildirilir', () => {
    const model: any = {
      daily: [{ date: '2026-08-02', wealthEUR: 2000, gainEUR: 0, totalValueTRY: 100_000, eurRate: 50, usdRate: 40 }],
      months: [], health: { ok: true, lastEurRateDay: '2026-08-02', lastSnapDay: '2026-08-02' },
      lastSnapshot: { date: '2026-08-02', totalValue: 100_000, totalInvestment: 100_000 },
      foreignCostsAtLast: [], ratesAtLast: { USD: 40, EUR: 50 },
    };
    const holdings = [
      { symbol: 'TL', asset_type: 'stock', currency: 'TRY', quantity: 1, current_price: 100_000, purchase_price: 100_000 },
      { symbol: 'GARIP', asset_type: 'stock', currency: 'XYZ', quantity: 5, current_price: 1000, purchase_price: 1000 },
    ];
    const g = liveEurGain(model, { holdings, usdNow: 40, eurNow: 50 })!;
    expect(g.unknownCcy).toEqual(['XYZ']);
    expect(g.totalValueTRY).toBeCloseTo(100_000, 6);      // XYZ pozisyonu değere KATILMADI (1 TL sayılmadı)
    expect(g.gainEUR).toBeCloseTo(0, 6);
  });

  it('(e9) MÜKERRER temettü bir kez sayılır (aynı kayıt iki kez / iki kaynaktan) — hakem 2026-09-27', () => {
    const base = {
      snapshots: [
        { snapshot_date: '2026-08-01', total_value: 100_000, total_investment: 80_000 },
        { snapshot_date: '2026-08-02', total_value: 95_000, total_investment: 80_000 },
      ],
      eurRates: [{ recorded_at: '2026-08-01', rate: 50 }, { recorded_at: '2026-08-02', rate: 50 }],
      usdRates: [{ recorded_at: '2026-08-01', rate: 40 }, { recorded_at: '2026-08-02', rate: 40 }],
      transactions: [], cashSells: [], holdings: [],
      usdNow: 40, reliableFrom: '2026-08-01', annualInflation: 0,
    };
    const tek = buildEurModel({ ...base, payouts: [{ date: '2026-08-02', amount: 5_000, currency: 'TRY' }] });
    const cift = buildEurModel({ ...base, payouts: [
      { date: '2026-08-02', amount: 5_000, currency: 'TRY' },
      { date: '2026-08-02', amount: 5_000, currency: 'TRY' },   // aynı temettü iki kez girildi
    ] });
    expect(tek.daily[1].gainEUR).toBeCloseTo(0, 6);
    expect(cift.daily[1].gainEUR).toBeCloseTo(0, 6);            // ikinci kayıt elendi → sahte +€100 YOK
    expect(cift.health.duplicateAdjustments).toBe(1);
  });

  it('(e10) amountTRY verilmişse kurla çevrim yerine O kullanılır', () => {
    const m = buildEurModel({
      snapshots: [
        { snapshot_date: '2026-08-01', total_value: 100_000, total_investment: 80_000 },
        { snapshot_date: '2026-08-02', total_value: 95_000, total_investment: 80_000 },
      ],
      eurRates: [{ recorded_at: '2026-08-01', rate: 50 }, { recorded_at: '2026-08-02', rate: 50 }],
      usdRates: [{ recorded_at: '2026-08-01', rate: 40 }, { recorded_at: '2026-08-02', rate: 40 }],
      transactions: [], cashSells: [], holdings: [],
      usdNow: 40, reliableFrom: '2026-08-01', annualInflation: 0,
      // 125 USD ama kullanıcı gerçek TL tutarını 5.000 olarak düzeltmiş (kur 40 olsa 5.000 çıkmazdı)
      payouts: [{ date: '2026-08-02', amount: 125, currency: 'USD', amountTRY: 5_000 }],
    });
    expect(m.daily[1].gainEUR).toBeCloseTo(0, 6);
  });

  it('(e11) ANLIK ekranda da temettü zarar görünmez (payoutTodayTRY)', () => {
    const model: any = {
      daily: [{ date: '2026-08-02', wealthEUR: 2000, gainEUR: 0, totalValueTRY: 100_000, eurRate: 50, usdRate: 40 }],
      months: [], health: { ok: true, lastEurRateDay: '2026-08-02', lastSnapDay: '2026-08-02' },
      lastSnapshot: { date: '2026-08-02', totalValue: 100_000, totalInvestment: 80_000 },
      foreignCostsAtLast: [], ratesAtLast: { USD: 40, EUR: 50 },
    };
    // Temettü bugün ödendi: pozisyon değeri 95.000'e düştü, para kasaya gitti.
    const holdings = [{ symbol: 'X', asset_type: 'stock', currency: 'TRY', quantity: 1, current_price: 95_000, purchase_price: 80_000 }];
    const wrong = liveEurGain(model, { holdings, usdNow: 40, eurNow: 50 })!;
    expect(wrong.gainEUR).toBeCloseTo(-100, 6);                                          // düzeltme yoksa sahte zarar
    const right = liveEurGain(model, { holdings, usdNow: 40, eurNow: 50, payoutTodayTRY: 5_000 })!;
    expect(right.gainEUR).toBeCloseTo(0, 6);                                             // düzeltmeyle 0
  });

  it('(f) aylık: kâr, zarar devri, maaş (enflasyon ay içinde düşülmez)', () => {
    const daily = [
      { date: '2026-06-01', gainEUR: 0, wealthEUR: 150000 }, { date: '2026-06-30', gainEUR: -4000, wealthEUR: 146000 },
      { date: '2026-07-31', gainEUR: 1000, wealthEUR: 147000 }, { date: '2026-08-31', gainEUR: 3500, wealthEUR: 150500 },
    ];
    const rows = monthlyRows(daily, 0.02);
    const [jun, jul, aug] = rows;
    expect(jun.inflationAccruedEUR).toBeCloseTo(150000 * (Math.pow(1.02, 1 / 12) - 1), 4);
    expect(jun.inflationEUR).toBe(0);                             // ay içinde düşülmez
    expect(jun.withdrawableEUR).toBe(0); expect(jun.carryOutEUR).toBe(-4000);
    expect(jul.withdrawableEUR).toBe(0);                          // açık henüz kapanmadı
    expect(aug.carryInEUR).toBeCloseTo(jul.carryOutEUR, 6);
    expect(aug.salaryEUR).toBeCloseTo(0.85 * Math.max(0, aug.carryInEUR + aug.realGainEUR), 6);
  });
});

describe('enflasyon payı yıl sonunda bir kez düşülür (2026-10-30)', () => {
  const mRate = Math.pow(1.03, 1 / 12) - 1;
  // Ekim 2026 ekran örneği: servet €148.074 → €148.061, akışa göre kâr −€535 (+€522 para girişi kâr değildir)
  const oct = [
    { date: '2026-09-30', gainEUR: 0, wealthEUR: 148_074 },
    { date: '2026-10-15', gainEUR: -300, wealthEUR: 148_300 },
    { date: '2026-10-30', gainEUR: -235, wealthEUR: 148_061 },
  ];

  it('ay satırı akışa göre düzeltilmiş kârı gösterir, enflasyon düşmez', () => {
    const rows = monthlyRows(oct, 0.03, { today: '2026-10-30', carryResetFrom: null });
    const r = rows.find(x => x.month === '2026-10')!;
    expect(r.gainEUR).toBe(-535);
    expect(r.realGainEUR).toBe(-535);                 // eski: −535 − €353 pay = −€888
    expect(r.inflationEUR).toBe(0);
    expect(r.inflationAccruedEUR).toBeCloseTo(148_074 * mRate * 30 / 31, 4);
    expect(r.inflationAccruedEUR!).toBeGreaterThan(352); expect(r.inflationAccruedEUR!).toBeLessThan(354);
    expect(r.yearEndInflationApplied).toBeFalsy();
    expect(r.inflationYearEndEstimateEUR!).toBeGreaterThan(r.inflationPendingEUR!);
  });

  it('para girişi kâr sayılmaz: servet artsa da kâr akış hariçtir', () => {
    const rows = monthlyRows([
      { date: '2026-10-01', gainEUR: 0, wealthEUR: 100_000 },
      { date: '2026-10-02', gainEUR: -100, wealthEUR: 104_900 },   // +€5.000 yatırıldı, piyasa −€100
    ], 0.03, { carryResetFrom: null });
    expect(rows[0].gainEUR).toBe(-100);
    expect(rows[0].realGainEUR).toBe(-100);
  });

  it('Aralık satırı yılın biriken payını bir kez düşer, Ocak yeniden başlar', () => {
    const daily = [
      { date: '2026-10-01', gainEUR: 0, wealthEUR: 120_000 },
      { date: '2026-10-31', gainEUR: 1_000, wealthEUR: 121_000 },
      { date: '2026-11-30', gainEUR: 500, wealthEUR: 121_500 },
      { date: '2026-12-31', gainEUR: 800, wealthEUR: 122_300 },
      { date: '2027-01-31', gainEUR: 200, wealthEUR: 122_500 },
    ];
    // Onay yoksa hiçbir şey düşülmez, pay onay bekler
    const [, , pd] = monthlyRows(daily, 0.03, { carryResetFrom: null });
    expect(pd.inflationEUR).toBe(0); expect(pd.inflationDecision).toBe('pending');
    expect(pd.realGainEUR).toBe(800);
    const base = monthlyRows(daily, 0.03, { carryResetFrom: null });
    const due0 = (base[0].inflationAccruedEUR ?? 0) + (base[1].inflationAccruedEUR ?? 0) + (base[2].inflationAccruedEUR ?? 0);
    expect(pd.inflationAwaitingApprovalEUR).toBeCloseTo(due0, 6);
    // Sahip onaylarsa onaylanan tutar Aralık'ta bir kez düşer
    const approved = { '2026': { year: 2026, decision: 'approved' as const, rate: 0.03, amountEUR: due0, decidedAt: '2026-12-31T10:00:00Z' } };
    const [o, n, d, j] = monthlyRows(daily, 0.03, { carryResetFrom: null, inflationDecisions: approved });
    const due = (o.inflationAccruedEUR ?? 0) + (n.inflationAccruedEUR ?? 0) + (d.inflationAccruedEUR ?? 0);
    expect(o.inflationEUR).toBe(0); expect(n.inflationEUR).toBe(0);
    expect(o.realGainEUR).toBe(1_000); expect(n.realGainEUR).toBe(500);
    expect(d.yearEndInflationApplied).toBe(true); expect(d.inflationDecision).toBe('approved');
    expect(d.inflationEUR).toBeCloseTo(due, 6);
    expect(d.realGainEUR).toBeCloseTo(800 - due, 6);
    expect(d.inflationPendingEUR).toBe(0);
    expect(j.inflationEUR).toBe(0);
    expect(j.inflationPendingEUR).toBeCloseTo(j.inflationAccruedEUR!, 6);
    // Havuz yıl boyunca nominal kârla büyür, yıl sonu payı bir kez düşer
    expect(d.carryOutEUR).toBeCloseTo(1_000 + 500 + 800 - due, 6);
    // Ekim sonundaki tahmin = Ekim payı + Kasım/Aralık × ay sonu servet × oran
    expect(o.inflationYearEndEstimateEUR).toBeCloseTo(o.inflationAccruedEUR! + 2 * 121_000 * mRate, 6);
  });

  it('maaş o ayın kârından hesaplanır (tavan aynı)', () => {
    const rows = monthlyRows([
      { date: '2026-10-01', gainEUR: 0, wealthEUR: 100_000 },
      { date: '2026-10-31', gainEUR: 600, wealthEUR: 100_600 },
    ], 0.03, { carryResetFrom: null });
    expect(rows[0].salaryEUR).toBeCloseTo(0.85 * 600, 6);
    const big = monthlyRows([
      { date: '2026-10-01', gainEUR: 0, wealthEUR: 100_000 },
      { date: '2026-10-31', gainEUR: 5_000, wealthEUR: 105_000 },
    ], 0.03, { carryResetFrom: null });
    expect(big[0].salaryEUR).toBe(1_000);
  });

  it('Aralık satırı yoksa yılın son satırında (onaylıysa) düşülür', () => {
    const data = [
      { date: '2026-11-01', gainEUR: 0, wealthEUR: 100_000 },
      { date: '2026-11-30', gainEUR: 100, wealthEUR: 100_100 },
      { date: '2027-01-31', gainEUR: 100, wealthEUR: 100_200 },
    ];
    const [pn] = monthlyRows(data, 0.03, { carryResetFrom: null });
    expect(pn.inflationEUR).toBe(0); expect(pn.inflationDecision).toBe('pending');
    const amt = pn.inflationAwaitingApprovalEUR!;
    expect(amt).toBeCloseTo(pn.inflationAccruedEUR!, 6);
    const [n, j] = monthlyRows(data, 0.03, { carryResetFrom: null,
      inflationDecisions: { '2026': { year: 2026, decision: 'approved', rate: 0.03, amountEUR: amt, decidedAt: '2027-01-01T00:00:00Z' } } });
    expect(n.yearEndInflationApplied).toBe(true);
    expect(n.inflationEUR).toBeCloseTo(n.inflationAccruedEUR!, 6);
    expect(j.inflationEUR).toBe(0);
  });

  it('zarar devri sıfırlanınca o aylardan biriken pay da sıfırlanır', () => {
    const rowsCR = monthlyRows([
      { date: '2026-08-01', gainEUR: 0, wealthEUR: 100_000 },
      { date: '2026-08-31', gainEUR: -2_000, wealthEUR: 98_000 },
      { date: '2026-09-30', gainEUR: 100, wealthEUR: 98_100 },
      { date: '2026-10-31', gainEUR: 100, wealthEUR: 98_200 },
      { date: '2026-12-31', gainEUR: 100, wealthEUR: 98_300 },
    ], 0.03, { carryResetFrom: '2026-09', fillGapMonths: true });
    const [aug, sep] = rowsCR; const dec = rowsCR.find(r => r.month === '2026-12')!;
    expect(aug.carryOutEUR).toBe(-2_000);
    expect(sep.carryResetApplied).toBe(true);
    expect(sep.inflationPendingEUR).toBeCloseTo(sep.inflationAccruedEUR!, 6);
    expect(dec.inflationEUR).toBe(0);                                 // onaysız düşülmez
    expect(dec.inflationAwaitingApprovalEUR!).toBeGreaterThan(0);
    expect(dec.inflationAwaitingApprovalEUR!).toBeLessThan(4 * 98_300 * mRate);   // Ağustos payı dahil değil
  });
});

import { buildEurModel, summarizeEur, entitlementEUR } from './eurPnl';

describe('buildEurModel + summarizeEur (ham satır → model, uygulama = cron)', () => {
  it('satış realize\'ı snapshot gününe yazılır; sonraki satış haritaya girmez', () => {
    // TL paneli bu haritayı ekler. 22 Ekim satışı henüz snapshot olmadığı için
    // pending kalır — geceki snapshot unrealized'ı düşürünce aynı anda girer.
    const model = buildEurModel({
      snapshots: [
        { snapshot_date: '2026-10-09', total_value: 100_000, total_investment: 80_000, created_at: '2026-10-09T18:00:00Z' },
        { snapshot_date: '2026-10-14', total_value: 90_000, total_investment: 70_000, created_at: '2026-10-14T18:00:00Z' },
        { snapshot_date: '2026-10-21', total_value: 88_000, total_investment: 70_000, created_at: '2026-10-21T18:00:00Z' },
      ],
      eurRates: [
        { recorded_at: '2026-10-09', rate: 50 },
        { recorded_at: '2026-10-14', rate: 50 },
        { recorded_at: '2026-10-21', rate: 50 },
      ],
      usdRates: [
        { recorded_at: '2026-10-09', rate: 40 },
        { recorded_at: '2026-10-14', rate: 40 },
        { recorded_at: '2026-10-21', rate: 40 },
      ],
      transactions: [
        { transaction_date: '2026-10-09T10:00:00Z', transaction_type: 'sell', quantity: 1, total_amount: 1, realized_profit: 5668, holding_id: 'a', currency: 'TRY' },
        { transaction_date: '2026-10-14T10:00:00Z', transaction_type: 'sell', quantity: 1, total_amount: 1, realized_profit: 114087, holding_id: 'b', currency: 'TRY' },
        { transaction_date: '2026-10-22T08:00:00Z', transaction_type: 'sell', quantity: 1, total_amount: 1, realized_profit: 7757, holding_id: 'c', currency: 'TRY' },
      ],
      cashSells: [],
      holdings: [],
      usdNow: 40,
      reliableFrom: '2026-04-06',
      annualInflation: 0,
    });
    expect(model.realizedTRYByDay.get('2026-10-09')).toBe(5668);
    expect(model.realizedTRYByDay.get('2026-10-14')).toBe(114087);
    expect(model.realizedTRYByDay.has('2026-10-22')).toBe(false);
    expect(model.health.pendingAdjustments).toBe(1);
    expect(sumRealizedTryBetween(model.realizedTRYByDay, '2026-09-30', '2026-10-21')).toBe(5668 + 114087);
    // Euro kâr formülü aynı realize'ı akıştan düşmeye devam eder (maaş cetveli değişmedi).
    const oct9 = model.daily.find(d => d.date === '2026-10-09');
    expect(oct9).toBeTruthy();
    expect(Number.isFinite(oct9!.gainEUR)).toBe(true);
  });

  const snaps = [
    // €100 EUR pozisyon (q=100, pp=1): snapshot total_investment her gün O GÜNÜN kuruyla TL'ye çevrilir (daily-snapshot.ts) → drift
    { snapshot_date: '2026-08-30', total_value: 100 * 55, total_investment: 100 * 55 },
    { snapshot_date: '2026-08-31', total_value: 100 * 55.5, total_investment: 100 * 55.5 },   // kur 55→55.5: değer VE maliyet büyüdü → kâr 0
    { snapshot_date: '2026-09-01', total_value: 100 * 56 + 560, total_investment: 100 * 56 }, // +€10 gerçek kâr (560 TL / 56)
    { snapshot_date: '2026-09-02', total_value: 100 * 56 + 560 + 5600, total_investment: 100 * 56 + 5600 }, // €100 yeni para (TL pozisyon) → kâr 0
  ];
  const rates = (r: number[]) => ['2026-08-30', '2026-08-31', '2026-09-01', '2026-09-02'].map((d, i) => ({ recorded_at: d, rate: r[i] }));
  const model = buildEurModel({
    snapshots: snaps, eurRates: rates([55, 55.5, 56, 56]), usdRates: rates([47, 47.2, 47.5, 47.5]),
    transactions: [], cashSells: [], holdings: [{ id: 1, currency: 'EUR', quantity: 100, purchase_price: 1, created_at: '2026-08-01' }],
    usdNow: 47.5, reliableFrom: '2026-08-30', annualInflation: 0.02,
  });
  it('kur oynaması kâr değil; gerçek kâr ve yeni para doğru ayrışır', () => {
    const g = model.daily.map(d => Math.round(d.gainEUR * 100) / 100);
    expect(g[0]).toBe(0);
    expect(g[1]).toBeCloseTo(0, 6);        // EUR/TRY 55→55.5, maliyet drift'i düşülür → 0
    expect(g[2]).toBeCloseTo(10, 6);       // +560 TL / 56 = €10
    expect(g[3]).toBeCloseTo(0, 6);        // 5600 TL yeni para = €100 → akış, kâr değil
  });
  it('aylık satırlar ve özet (MTD / geçen ay) tutarlı', () => {
    expect(model.months.map(m => m.month)).toEqual(['2026-08', '2026-09']);
    expect(model.months[1].gainEUR).toBeCloseTo(10, 6);
    const s = summarizeEur(model, '2026-09');
    expect(s.asOf).toBe('2026-09-02');
    expect(s.wealthEUR).toBeCloseTo(210, 6);          // 100 + 10 + 100
    expect(s.dayGainEUR).toBeCloseTo(0, 6);
    expect(s.weekGainEUR).toBeCloseTo(10, 6);
    expect(s.mtd?.month).toBe('2026-09');
    expect(s.lastFull?.month).toBe('2026-08');
    expect(s.health.ok).toBe(true);
  });
  it('kur serisi snapshot’tan geride kalırsa sağlık bozuk', () => {
    const m2 = buildEurModel({ snapshots: snaps, eurRates: rates([55, 55.5, 56, 56]).slice(0, 2), usdRates: rates([47, 47.2, 47.5, 47.5]), transactions: [], cashSells: [], holdings: [], usdNow: 47.5, reliableFrom: '2026-08-30', annualInflation: 0.02 });
    expect(m2.health.ok).toBe(false);
    expect(m2.health.lastEurRateDay).toBe('2026-08-31');
  });
});

import { ymInTZ, prevYMOf, dayInTZ, dayPct } from './eurPnl';

describe('ay/gün sınırı (kullanıcının saat dilimi)', () => {
  it('1 Ekim 02:00 Bükreş (= 30 Eylül 23:00 UTC) yeni aydır', () => {
    expect(ymInTZ(new Date('2026-09-30T23:00:00Z'))).toBe('2026-10');
    expect(prevYMOf(ymInTZ(new Date('2026-09-30T23:00:00Z')))).toBe('2026-09');
  });
  it('30 Eylül 23:00 Bükreş (= 20:00 UTC) hâlâ Eylül', () => {
    expect(ymInTZ(new Date('2026-09-30T20:00:00Z'))).toBe('2026-09');
  });
  it('yıl sınırı: 1 Ocak 01:00 Bükreş → önceki ay Aralık', () => {
    const ym = ymInTZ(new Date('2026-12-31T23:00:00Z'));
    expect(ym).toBe('2027-01');
    expect(prevYMOf(ym)).toBe('2026-12');
  });
  it('gün anahtarı da yerel: 30 Eylül 22:30 UTC → 1 Ekim', () => {
    expect(dayInTZ('2026-09-30T22:30:00Z')).toBe('2026-10-01');
  });
});

describe('günlük yüzde tabanı = önceki günün serveti (akış olan gün)', () => {
  it('€10.000 yeni para giren günde yüzde akışla şişmez', () => {
    const rates = ['2026-08-30', '2026-08-31'].map(d => ({ recorded_at: d, rate: 50 }));
    const model = buildEurModel({
      snapshots: [
        { snapshot_date: '2026-08-30', total_value: 100_000 * 50, total_investment: 80_000 * 50 },
        { snapshot_date: '2026-08-31', total_value: (100_000 + 10_000 + 500) * 50, total_investment: (80_000 + 10_000) * 50 },
      ],
      eurRates: rates, usdRates: rates, transactions: [], cashSells: [], holdings: [],
      usdNow: 45, reliableFrom: '2026-08-30', annualInflation: 0.02,
    });
    const s = summarizeEur(model, '2026-08');
    expect(s.dayGainEUR).toBeCloseTo(500, 6);
    expect(s.prevWealthEUR).toBeCloseTo(100_000, 6);
    expect(s.dayGainPct).toBeCloseTo(0.5, 6);           // 500 / 100.000 (taban dünkü servet)
    expect(500 / (s.wealthEUR - s.dayGainEUR) * 100).toBeCloseTo(0.4545, 3);  // eski taban olsaydı: yanlış
  });
});

describe('dayPct — tek taban kuralı (ekran ve cron aynı fonksiyonu kullanır)', () => {
  it('taban yoksa 0, taban varsa gain/prevWealth', () => {
    expect(dayPct(500, undefined)).toBe(0);
    expect(dayPct(500, 0)).toBe(0);
    expect(dayPct(500, 100_000)).toBeCloseTo(0.5, 9);
    expect(dayPct(-210, 148_281)).toBeCloseTo(-0.1416, 4);
  });
});

describe('zarar devri sıfırlama (CARRY_RESET_MONTH)', () => {
  const daily = [
    { date: '2026-07-01', gainEUR: 0, wealthEUR: 100_000 },
    { date: '2026-07-31', gainEUR: -1_000, wealthEUR: 99_000 },
    { date: '2026-08-31', gainEUR: -500, wealthEUR: 98_500 },
    { date: '2026-09-30', gainEUR: 800, wealthEUR: 99_300 },
  ];
  it('sıfırlamasız: Eylül kârı önce açığı kapatır, maaş 0', () => {
    const rows = monthlyRows(daily, 0, 0.85, null);
    const eyl = rows.find(r => r.month === '2026-09')!;
    expect(eyl.carryInEUR).toBeCloseTo(-1_500, 6);
    expect(eyl.withdrawableEUR).toBe(0);
    expect(eyl.salaryEUR).toBe(0);
  });
  it('Eylül’de sıfırlanınca: açık silinir, maaş = 0,85 × o ayın reel kârı', () => {
    const rows = monthlyRows(daily, 0, 0.85, '2026-09');
    const agu = rows.find(r => r.month === '2026-08')!;
    const eyl = rows.find(r => r.month === '2026-09')!;
    expect(agu.carryOutEUR).toBeCloseTo(-1_500, 6);      // geçmiş aylar dürüst kalır
    expect(eyl.carryInEUR).toBe(0);
    expect(eyl.carryResetApplied).toBe(true);
    expect(eyl.withdrawableEUR).toBeCloseTo(800, 6);
    expect(eyl.salaryEUR).toBeCloseTo(680, 6);
    // sıfırlama tek seferlik; havuz kuralı: Eylül'ün çekilmemiş €800'ü Ekim'e DEVREDER
    const rows2 = monthlyRows([...daily, { date: '2026-10-31', gainEUR: -300, wealthEUR: 99_000 }], 0, { safety: 0.85, carryResetFrom: '2026-09' });
    const eki = rows2.find(r => r.month === '2026-10')!;
    expect(eki.carryInEUR).toBeCloseTo(800, 6);
    expect(eki.carryOutEUR).toBeCloseTo(500, 6);        // 800 − 300 zarar
    expect(eki.salaryEUR).toBeCloseTo(0.85 * 500, 6);
  });
  it('artıda olan devir sıfırlanmaz (yalnız açık silinir)', () => {
    const artida = [
      { date: '2026-08-01', gainEUR: 0, wealthEUR: 100_000 },
      { date: '2026-08-31', gainEUR: 1_000, wealthEUR: 101_000 },
      { date: '2026-09-30', gainEUR: 500, wealthEUR: 101_500 },
    ];
    const rows = monthlyRows(artida, 0, 0.85, '2026-09');
    expect(rows.find(r => r.month === '2026-09')!.carryResetApplied).toBeUndefined();
  });
});

describe('üretim varsayılanı: CARRY_RESET_MONTH', () => {
  it('4. argüman verilmeden de sıfırlama uygulanır ve ay sabiti 2026-09', () => {
    expect(CARRY_RESET_MONTH).toBe('2026-09');
    const daily = [
      { date: '2026-08-01', gainEUR: 0, wealthEUR: 100_000 },
      { date: '2026-08-31', gainEUR: -1_000, wealthEUR: 99_000 },
      { date: '2026-09-30', gainEUR: 600, wealthEUR: 99_600 },
    ];
    const rows = monthlyRows(daily, 0);           // üretim yolu
    const eyl = rows.find(r => r.month === '2026-09')!;
    expect(eyl.carryResetApplied).toBe(true);
    expect(eyl.salaryEUR).toBeCloseTo(0.85 * 600, 6);
  });
  it('sıfırlama geçmiş ayları BOZMAZ (Eylül öncesi satırlar birebir aynı)', () => {
    const daily = [
      { date: '2026-06-01', gainEUR: 0, wealthEUR: 100_000 },
      { date: '2026-06-30', gainEUR: -400, wealthEUR: 99_600 },
      { date: '2026-07-31', gainEUR: -300, wealthEUR: 99_300 },
      { date: '2026-08-31', gainEUR: 200, wealthEUR: 99_500 },
      { date: '2026-09-30', gainEUR: 500, wealthEUR: 100_000 },
    ];
    const ile = monthlyRows(daily, 0.02, 0.85, '2026-09');
    const siz = monthlyRows(daily, 0.02, 0.85, null);
    for (const ym of ['2026-06', '2026-07', '2026-08']) {
      expect(JSON.stringify(ile.find(r => r.month === ym))).toBe(JSON.stringify(siz.find(r => r.month === ym)));
    }
    expect(siz.find(r => r.month === '2026-09')!.salaryEUR).toBe(0);      // sıfırlamasız: maaş yok
    expect(ile.find(r => r.month === '2026-09')!.salaryEUR).toBeGreaterThan(0);
  });
});

describe('kâr havuzu (tavanlı)', () => {
  const mk = (gains: Array<[string, number]>) => {
    const out = [{ date: '2026-08-31', gainEUR: 0, wealthEUR: 100_000 }];
    let w = 100_000;
    for (const [d, g] of gains) { w += g; out.push({ date: d, gainEUR: g, wealthEUR: w }); }
    return out;
  };
  it('çekilmeyen kâr havuzda birikir, aylık tavan €1.000', () => {
    const rows = monthlyRows(mk([['2026-09-30', 900], ['2026-10-31', 900], ['2026-11-30', 900]]), 0, { carryResetFrom: null });
    const [eyl, eki, kas] = ['2026-09', '2026-10', '2026-11'].map(k => rows.find(r => r.month === k)!);
    expect(eyl.carryOutEUR).toBeCloseTo(900, 6);                 // çekilmedi → havuzda
    expect(eki.carryInEUR).toBeCloseTo(900, 6);
    expect(eki.withdrawableEUR).toBeCloseTo(1_800, 6);
    expect(eki.salaryEUR).toBeCloseTo(1_000, 6);                 // 0,85 × 1.800 = 1.530 → aylık tavan 1.000
    expect(kas.carryInEUR).toBeCloseTo(1_800, 6);
  });
  it('havuz tavanı €12.000 (2026-09-22): fazlası portföyde kalır; €3.000 artık KESMEZ', () => {
    const rows = monthlyRows(mk([['2026-09-30', 2_500], ['2026-10-31', 2_500]]), 0, { carryResetFrom: null });
    const eki = rows.find(r => r.month === '2026-10')!;
    expect(eki.carryOutEUR).toBeCloseTo(5_000, 6);               // eski tavan 3.000 burada 2.000 kesiyordu
    expect(eki.poolSpilloverEUR).toBe(0);
    const big = monthlyRows(mk([['2026-09-30', 9_000], ['2026-10-31', 9_000]]), 0, { carryResetFrom: null });
    const eki2 = big.find(r => r.month === '2026-10')!;
    expect(eki2.carryOutEUR).toBeCloseTo(POOL_CAP_EUR, 6);
    expect(eki2.poolSpilloverEUR).toBeCloseTo(18_000 - POOL_CAP_EUR, 6);
    expect(POOL_CAP_EUR).toBe(12_000);
  });
  it('çekilen maaş havuzdan düşer', () => {
    const w = new Map([['2026-09', 500]]);
    const rows = monthlyRows(mk([['2026-09-30', 900], ['2026-10-31', 0]]), 0, { carryResetFrom: null, withdrawnByMonth: w });
    const eyl = rows.find(r => r.month === '2026-09')!, eki = rows.find(r => r.month === '2026-10')!;
    expect(eyl.withdrawnEUR).toBe(500);
    expect(eyl.carryOutEUR).toBeCloseTo(400, 6);
    expect(eki.carryInEUR).toBeCloseTo(400, 6);
  });
  it('zarar önce havuzu yer, sonra açığa döner', () => {
    const rows = monthlyRows(mk([['2026-09-30', 600], ['2026-10-31', -1_000]]), 0, { carryResetFrom: null });
    const eki = rows.find(r => r.month === '2026-10')!;
    expect(eki.carryInEUR).toBeCloseTo(600, 6);
    expect(eki.carryOutEUR).toBeCloseTo(-400, 6);
    expect(eki.salaryEUR).toBe(0);
  });
});

describe('çekim hakkı tek taban + çekim muhasebesi', () => {
  it('entitlementEUR: havuzun %85i, aylık tavanla sınırlı, eksi havuzda 0', () => {
    expect(entitlementEUR(-500)).toBe(0);
    expect(entitlementEUR(105.31)).toBeCloseTo(89.51, 2);
    expect(entitlementEUR(2_000)).toBe(1_000);          // 0,85×2.000 = 1.700 → tavan
    expect(entitlementEUR(1_176.47)).toBeCloseTo(1_000, 2);
  });
  it('summarizeEur: taban KAPANMIŞ ay (bitmemiş ayın kârı hak sayılmaz)', () => {
    const rates = ['2026-08-31', '2026-09-30'].map(d => ({ recorded_at: d, rate: 50 }));
    const model = buildEurModel({
      snapshots: [
        { snapshot_date: '2026-08-31', total_value: 100_000 * 50, total_investment: 100_000 * 50 },
        { snapshot_date: '2026-09-30', total_value: 101_000 * 50, total_investment: 100_000 * 50 },
      ],
      eurRates: rates, usdRates: rates, transactions: [], cashSells: [], holdings: [],
      usdNow: 45, reliableFrom: '2026-08-31', annualInflation: 0,
    });
    const s = summarizeEur(model, '2026-09');
    expect(s.mtd?.gainEUR).toBeCloseTo(1_000, 6);      // Eylül kârı var
    expect(s.poolEUR).toBe(0);                          // ama kapanmış ay (Ağustos) havuzu 0
    expect(s.entitlementEUR).toBe(0);                   // → şu an çekilebilir 0
    expect(s.mtd?.salaryEUR).toBeCloseTo(850, 6);       // ay kapanınca 0,85×1.000
  });
  it('çekim havuzdan BİR kez düşer (UI ayrıca düşmemeli)', () => {
    const daily = [
      { date: '2026-09-30', gainEUR: 0, wealthEUR: 100_000 },
      { date: '2026-10-31', gainEUR: 1_000, wealthEUR: 101_000 },
    ];
    const rows = monthlyRows(daily, 0, { carryResetFrom: null, withdrawnByMonth: new Map([['2026-10', 400]]) });
    const eki = rows.find(r => r.month === '2026-10')!;
    expect(eki.salaryEUR).toBeCloseTo(850, 6);          // hak: çekim ÖNCESİ bakiyeden
    expect(eki.carryOutEUR).toBeCloseTo(600, 6);        // havuz: 1.000 − 400
    // Kalan hak = hak − o ay çekilen = 850 − 400 = 450 (çift düşüm yok)
    expect(eki.salaryEUR - (eki.withdrawnEUR ?? 0)).toBeCloseTo(450, 6);
  });
});

import { liveEurGain, type EurModel } from './eurPnl';
describe('canlı (gün içi) kâr — son snapshot’tan şu ana, aynı formül', () => {
  const rates = ['2026-09-18', '2026-09-19'].map(d => ({ recorded_at: d, rate: 50 }));
  const base: EurModel = buildEurModel({
    snapshots: [
      { snapshot_date: '2026-09-18', total_value: 2_000 * 50, total_investment: 2_000 * 50 },
      { snapshot_date: '2026-09-19', total_value: 2_000 * 50, total_investment: 2_000 * 50 },   // €2.000 EUR nakit
    ],
    eurRates: rates, usdRates: rates.map(r => ({ ...r, rate: 45 })), transactions: [], cashSells: [],
    holdings: [{ id: 1, currency: 'EUR', quantity: 2000, purchase_price: 1, created_at: '2026-08-01' }],
    usdNow: 45, reliableFrom: '2026-09-18', annualInflation: 0,
  });
  const eurHold = { currency: 'EUR', quantity: 2000, current_price: 1, purchase_price: 1 };
  it('fiyat değişmedi, kur değişti → kâr 0 (kur farkı kâr değil)', () => {
    const g = liveEurGain(base, { holdings: [eurHold], usdNow: 46, eurNow: 52 })!;
    expect(g.gainEUR).toBeCloseTo(0, 6);
    expect(g.wealthEUR).toBeCloseTo(2000, 6);
  });
  it('bir TL hissesi %5 yükseldi → kâr = artışın euro karşılığı', () => {
    const stock = { currency: 'TRY', quantity: 100, current_price: 105, purchase_price: 100 };   // dün 100 idi
    const m: EurModel = { ...base, lastSnapshot: { date: '2026-09-19', totalValue: 2_000 * 50 + 100 * 100, totalInvestment: 2_000 * 50 + 100 * 100 } };
    const g = liveEurGain(m, { holdings: [eurHold, stock], usdNow: 45, eurNow: 50 })!;
    expect(g.gainEUR).toBeCloseTo(500 / 50, 6);   // +500 TL = €10
  });
  it('bugün yeni alım (dış para) kâr değil', () => {
    const bought = { currency: 'TRY', quantity: 10, current_price: 1000, purchase_price: 1000 };   // bugün 10.000 TL alındı
    const g = liveEurGain(base, { holdings: [eurHold, bought], usdNow: 45, eurNow: 50 })!;
    expect(g.gainEUR).toBeCloseTo(0, 6);
  });
  it('bugün satış: realize geri eklenir, kâr değişmez', () => {
    // dünkü 100 adet × 100 TL hisse bugün 110'dan satıldı (adet 0), hasılat TL nakit olarak portföyde (currency TRY pozisyonu)
    const cash = { currency: 'TRY', quantity: 11_000, current_price: 1, purchase_price: 1 };
    const m: EurModel = { ...base, lastSnapshot: { date: '2026-09-19', totalValue: 2_000 * 50 + 100 * 100, totalInvestment: 2_000 * 50 + 100 * 100 } };
    const g = liveEurGain(m, { holdings: [eurHold, cash], usdNow: 45, eurNow: 50, realizedTodayTRY: 1_000 })!;
    expect(g.gainEUR).toBeCloseTo(1000 / 50, 6);   // +1.000 TL realize = €20
  });
});

// ---------------------------------------------------------------------------------
// GÜNLÜK KIRILIM (2026-09-24): "sabah +€200, akşam eksi" şikâyeti — hareketi neyin
// yaptığı ekranda görünsün. Kırılımın TOPLAMI her zaman gainEUR'a eşit olmalı.
// ---------------------------------------------------------------------------------
describe('liveEurGain — kırılım (fiyat payı + kur payı + kalan)', () => {
  const model = (closeTRY: number, closeInv: number, eurRate: number): any => ({
    daily: [{ date: '2026-09-22', wealthEUR: closeTRY / eurRate, gainEUR: 0, totalValueTRY: closeTRY, eurRate, usdRate: 48 }],
    months: [], health: { ok: true, lastEurRateDay: '2026-09-22', lastSnapDay: '2026-09-22' },
    lastSnapshot: { date: '2026-09-22', totalValue: closeTRY, totalInvestment: closeInv, createdAt: '2026-09-22T18:00:00Z' },
    foreignCostsAtLast: [],
  });

  it('fiyat düşüşü ve kur yükselişi ayrı ayrı görünür, toplamı gainEUR eder', () => {
    // Kapanış: 100.000 TL, kur 50 → €2.000. Şimdi: altın fiyatı %10 düştü (10 adet 5.000→4.500 = −5.000 TL),
    // kalan 50.000 TL sabit; kur 50 → 49 (TL güçlendi, EUR değeri artar).
    const holdings = [
      { symbol: 'ALTIN', asset_type: 'commodity', currency: 'TRY', quantity: 10, current_price: 4500, purchase_price: 3000 },
      { symbol: 'TUPRS', asset_type: 'stock', currency: 'TRY', quantity: 100, current_price: 500, purchase_price: 400 },
    ];
    const close = new Map([['ALTIN', 5000], ['TUPRS', 500]]);
    const g = liveEurGain(model(100_000, 70_000, 50), { holdings, usdNow: 48, eurNow: 49, realizedTodayTRY: 0, closePrices: close })!;
    expect(g.parts!.map(p => p.symbol)).toEqual(['ALTIN']);            // TUPRS değişmedi → listede yok
    expect(g.parts![0].eurDelta).toBeCloseTo(-5_000 / 49, 6);
    expect(g.parts![0].pricePct).toBeCloseTo(-10, 6);
    expect(g.fxEUR).toBeCloseTo(100_000 * (1 / 49 - 1 / 50), 6);       // kur payı: kapanış portföyüne
    const toplam = g.fxEUR! + g.parts!.reduce((t, p) => t + p.eurDelta, 0) + g.otherEUR!;
    expect(toplam).toBeCloseTo(g.gainEUR, 6);                           // KIRILIM = TOPLAM
  });

  it('ALTIN kur payı yalnız EUR/USD; TL hisse EUR/TRY kalır; gainEUR değişmez', () => {
    const e0 = 55.173694, e1 = 55.5068, u0 = 51.0047, u1 = 51.0411;
    const p0 = 6152.1, p1 = 6185.62, q = 150, stock = 1000;
    const closeTRY = q * p0 + stock;
    const holdings = [
      { symbol: 'ALTIN', asset_type: 'commodity', currency: 'TRY', quantity: q, current_price: p1, purchase_price: p0 },
      { symbol: 'TUPRS', asset_type: 'stock', currency: 'TRY', quantity: 1, current_price: stock, purchase_price: stock },
    ];
    const m: any = {
      daily: [{ date: '2026-12-07', wealthEUR: closeTRY / e0, gainEUR: 0, totalValueTRY: closeTRY, eurRate: e0, usdRate: u0 }],
      months: [], health: { ok: true },
      lastSnapshot: { date: '2026-12-07', totalValue: closeTRY, totalInvestment: closeTRY },
      foreignCostsAtLast: [],
    };
    const g = liveEurGain(m, { holdings, usdNow: u1, eurNow: e1, closePrices: new Map([['ALTIN', p0], ['TUPRS', stock]]) })!;
    const fxUsd = q * (p0 / u0) * (u1 / e1 - u0 / e0);
    const fxTry = q * p0 * (1 / e1 - 1 / e0);
    const priceUsd = q * (p1 / u1 - p0 / u0) * (u1 / e1);
    expect(g.parts!.find(p => p.symbol === 'ALTIN')!.eurDelta).toBeCloseTo(priceUsd, 4);
    expect(g.fxEUR).toBeCloseTo(stock * (1 / e1 - 1 / e0) + fxUsd, 4);
    expect(g.fxEUR).not.toBeCloseTo(closeTRY * (1 / e1 - 1 / e0), 0);
    expect(Math.abs(fxUsd - fxTry)).toBeGreaterThan(10);
    const toplam = g.fxEUR! + g.parts!.reduce((t, p) => t + p.eurDelta, 0) + g.otherEUR!;
    expect(toplam).toBeCloseTo(g.gainEUR, 4);
    expect(g.gainEUR).toBeCloseTo((q * p1 + stock) / e1 - closeTRY / e0, 4);
    expect(g.wealthEUR).toBeCloseTo((q * p1 + stock) / e1, 4);
    const mover = g.movers!.find(x => x.symbol === 'ALTIN')!;
    expect(mover.showFxSplit).toBe(false);
    expect(mover.eurDelta).toBeCloseTo(q * (p1 / e1 - p0 / e0), 4);
    expect(mover.fxEUR).toBeCloseTo(fxUsd, 4);
  });

  it('NAKİT DÖVİZ: EURO nakdi kırılımda görünmez (katkısı tanım gereği 0), USD nakdi parite kârını verir', () => {
    // Kapanış: EURO 1.000 € (kur 50 → 50.000 TL) + USD 1.000 $ (kur 40 → 40.000 TL) = 90.000 TL
    // Şimdi: EUR/TRY 50 → 49 (TL güçlendi), USD/TRY 40 → 40 (dolar TL'ye göre sabit → euroya karşı ZAYIF)
    const holdings = [
      { symbol: 'EURO', asset_type: 'currency', currency: 'TRY', quantity: 1000, current_price: 49, purchase_price: 49 },
      { symbol: 'USD', asset_type: 'currency', currency: 'TRY', quantity: 1000, current_price: 40, purchase_price: 40 },
    ];
    const close = new Map([['EURO', 50], ['USD', 40]]);
    const g = liveEurGain(model(90_000, 90_000, 50), { holdings, usdNow: 40, eurNow: 49, closePrices: close })!;
    // 1.000 € her zaman 1.000 € → EURO listede YOK
    expect(g.parts!.find(p => p.symbol === 'EURO')).toBeUndefined();
    // 1.000 $ : kapanışta 1000×40/50 = €800, şimdi 1000×40/49 = €816,3 → +€16,3 (parite)
    const usd = g.parts!.find(p => p.symbol === 'USD')!;
    expect(usd.eurDelta).toBeCloseTo(1000 * 40 / 49 - 1000 * 40 / 50, 6);
    // Nakit dışı kapanış değeri 0 olduğundan kur payı da 0 — sahte ±kalem yok
    expect(g.fxEUR).toBeCloseTo(0, 6);
    const toplam = g.fxEUR! + g.parts!.reduce((t, p) => t + p.eurDelta, 0) + g.otherEUR!;
    expect(toplam).toBeCloseTo(g.gainEUR, 6);
  });

  it('nakit + hisse birlikte: kur payı yalnız NAKİT DIŞI kapanış değeri üzerinden', () => {
    const holdings = [
      { symbol: 'EURO', asset_type: 'currency', currency: 'TRY', quantity: 1000, current_price: 49, purchase_price: 49 },
      { symbol: 'TUPRS', asset_type: 'stock', currency: 'TRY', quantity: 100, current_price: 400, purchase_price: 300 },
    ];
    const close = new Map([['EURO', 50], ['TUPRS', 400]]);       // hisse fiyatı sabit, sadece kur oynadı
    const g = liveEurGain(model(50_000 + 40_000, 90_000, 50), { holdings, usdNow: 48, eurNow: 49, closePrices: close })!;
    expect(g.fxEUR).toBeCloseTo(40_000 * (1 / 49 - 1 / 50), 6);   // yalnız hissenin 40.000 TL'si
    expect(g.parts!.length).toBe(0);                               // hiçbir fiyat değişmedi
    const toplam = g.fxEUR! + g.otherEUR!;
    expect(toplam).toBeCloseTo(g.gainEUR, 6);
  });

  it('kapanış fiyatı yoksa kırılım üretilmez (rakam yine doğru)', () => {
    const holdings = [{ symbol: 'X', currency: 'TRY', quantity: 1, current_price: 100, purchase_price: 90 }];
    const g = liveEurGain(model(100, 90, 50), { holdings, usdNow: 48, eurNow: 50 })!;
    expect(g.parts).toBeUndefined();
    expect(g.fxEUR).toBeUndefined();
    expect(g.gainEUR).toBeCloseTo(0, 6);
  });

  it('fiyatı bilinmeyen pozisyon kırılımda değil ama "kalan"da sayılır', () => {
    const holdings = [
      { symbol: 'BILINEN', currency: 'TRY', quantity: 10, current_price: 110, purchase_price: 100 },
      { symbol: 'BILINMEYEN', currency: 'TRY', quantity: 10, current_price: 300, purchase_price: 200 },
    ];
    const close = new Map([['BILINEN', 100]]);   // BILINMEYEN'in kapanış fiyatı yok
    const g = liveEurGain(model(1000 + 2000, 1000 + 2000, 50), { holdings, usdNow: 48, eurNow: 50, closePrices: close })!;
    expect(g.parts!.length).toBe(1);
    const toplam = g.fxEUR! + g.parts!.reduce((t, p) => t + p.eurDelta, 0) + g.otherEUR!;
    expect(toplam).toBeCloseTo(g.gainEUR, 6);
  });
});

describe('kasa dahil kapanış — iç hareket sahte kâr değildir', () => {
  it('TRY/EUR kasa VWCE olunca gün kârı ~0 kalır; yatırma kâr sayılmaz', () => {
    const eur = 55;
    const cashTRY = 115598 + 213.87 * eur;
    const holdings = 10000 * eur;
    const model = buildEurModel({
      snapshots: [
        { snapshot_date: '2026-12-27', total_value: holdings + cashTRY, total_investment: holdings + cashTRY, created_at: '2026-12-27T18:00:00Z' },
        { snapshot_date: '2026-12-28', total_value: holdings + cashTRY, total_investment: holdings + cashTRY, created_at: '2026-12-28T18:00:00Z' },
      ],
      eurRates: [{ recorded_at: '2026-12-27', rate: eur }, { recorded_at: '2026-12-28', rate: eur }],
      usdRates: [{ recorded_at: '2026-12-27', rate: 51 }, { recorded_at: '2026-12-28', rate: 51 }],
      transactions: [], cashSells: [], holdings: [],
      usdNow: 51, reliableFrom: '2026-04-06', annualInflation: 0,
      cashBalances: [{ currency: 'TRY', balance: 0 }, { currency: 'EUR', balance: 0 }],
      cashTransactions: [
        { created_at: '2026-12-28T10:00:00Z', currency: 'TRY', transaction_type: 'transfer', amount: -115598 },
        { created_at: '2026-12-28T10:05:00Z', currency: 'EUR', transaction_type: 'buy', amount: 213.87 },
      ],
    });
    expect(model.daily[1].gainEUR).toBeCloseTo(0, 6);

    const deposited = buildEurModel({
      snapshots: [
        { snapshot_date: '2026-12-27', total_value: holdings + cashTRY, total_investment: holdings + cashTRY, created_at: '2026-12-27T18:00:00Z' },
        { snapshot_date: '2026-12-28', total_value: holdings + cashTRY + 55000, total_investment: holdings + cashTRY + 55000, created_at: '2026-12-28T18:00:00Z' },
      ],
      eurRates: [{ recorded_at: '2026-12-27', rate: eur }, { recorded_at: '2026-12-28', rate: eur }],
      usdRates: [{ recorded_at: '2026-12-27', rate: 51 }, { recorded_at: '2026-12-28', rate: 51 }],
      transactions: [], cashSells: [], holdings: [],
      usdNow: 51, reliableFrom: '2026-04-06', annualInflation: 0,
      cashBalances: [{ currency: 'TRY', balance: 55000 }],
      cashTransactions: [{ created_at: '2026-12-28T09:00:00Z', currency: 'TRY', transaction_type: 'deposit', amount: 55000 }],
    });
    expect(deposited.daily[1].gainEUR).toBeCloseTo(0, 6);
    expect(deposited.daily[1].wealthEUR).toBeCloseTo((holdings + cashTRY + 55000) / eur, 6);
  });

  it('canlı kâr kasa dahil kapanışla holdings+kasa karşılaştırır', () => {
    const eur = 55;
    const cashTRY = 115598 + 213.87 * eur;
    const model = buildEurModel({
      snapshots: [{ snapshot_date: '2026-12-27', total_value: 550000 + cashTRY, total_investment: 550000 + cashTRY, created_at: '2026-12-27T18:00:00Z' }],
      eurRates: [{ recorded_at: '2026-12-27', rate: eur }],
      usdRates: [{ recorded_at: '2026-12-27', rate: 51 }],
      transactions: [], cashSells: [],
      holdings: [{ id: 'v', currency: 'EUR', quantity: 10000 / 55, purchase_price: 55, created_at: '2026-01-01' }],
      usdNow: 51, reliableFrom: '2026-04-06', annualInflation: 0,
      cashBalances: [{ currency: 'TRY', balance: 0 }],
      cashTransactions: [],
    });
    const live = liveEurGain(model, {
      holdings: [{ symbol: 'VWCE', currency: 'EUR', quantity: (550000 + cashTRY) / eur, current_price: 1, purchase_price: 1 }],
      usdNow: 51, eurNow: eur, cashTRY: 0, externalFlowTRY: 0,
    })!;
    expect(live.gainEUR).toBeCloseTo(0, 6);
    const stillCash = liveEurGain(model, {
      holdings: [{ symbol: 'VWCE', currency: 'EUR', quantity: 550000 / eur, current_price: 1, purchase_price: 1 }],
      usdNow: 51, eurNow: eur, cashTRY, externalFlowTRY: 0,
    })!;
    expect(stillCash.gainEUR).toBeCloseTo(0, 6);
  });
});
