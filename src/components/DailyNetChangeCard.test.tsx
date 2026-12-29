import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { DailyNetChangeCard } from './DailyNetAndSchedule';
import { dailyBreakdown } from '../lib/dailyBreakdown';
import { salaryHoldings } from '../test/helpers/salaryFixture';
import type { Holding } from '../lib/supabase';

vi.mock('../services/eurPnlService', () => ({ getDailyBreakdownFlowEUR: vi.fn().mockResolvedValue(0) }));
import { getDailyBreakdownFlowEUR } from '../services/eurPnlService';

vi.mock('../services/dailyNetChangeService', () => ({ loadDailyChangeBasis: vi.fn(), loadDailyKasaBasis: vi.fn().mockResolvedValue(null) }));
import { loadDailyChangeBasis, loadDailyKasaBasis } from '../services/dailyNetChangeService';
const basis = { report: { report_date: '2026-11-09', pnl_eur_day: -372.87, wealth_eur: 10000 },
  snap: { v: 500000, d: '2026-11-08', at: '2026-11-08T18:00:00Z', eurRate: 50 }, prevPrices: [] };
afterEach(() => { cleanup(); vi.useRealTimers(); vi.mocked(loadDailyKasaBasis).mockReset().mockResolvedValue(null); vi.mocked(getDailyBreakdownFlowEUR).mockReset().mockResolvedValue(0); });
describe('günlük net değişim kaynağı', () => {
  it('kapanmış günde fiyat/kur farkı yerine resmi -372,87 gösterir', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-09T19:00:00Z'));
    vi.mocked(loadDailyChangeBasis).mockResolvedValue(basis);
    render(<DailyNetChangeCard holdings={salaryHoldings.map(h => h.symbol === 'EURO' ? { ...h, current_price: 53 } : h)} />);
    expect(await screen.findByText('−€372,87')).toBeInTheDocument();
    expect(screen.getByText(/resmi kapanış/)).toBeInTheDocument();
    expect(screen.queryByText(/Tahmini/)).toBeNull();
  });
  it('açık günde kendi günlerinin kuru kullanılır ve tahmini etiketi vardır', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-10T10:00:00Z'));
    vi.mocked(loadDailyChangeBasis).mockResolvedValue({ ...basis, report: null });
    const holdings = [{ ...salaryHoldings[0], quantity: 10000, current_price: 53 }];
    render(<DailyNetChangeCard holdings={holdings} />);
    expect(await screen.findByText('+€0,00')).toBeInTheDocument();
    expect(screen.getByText(/Tahmini/)).toBeInTheDocument();
  });
  it.each([1000, -1000, 1, -1, 0.99, -0.99, 0])('akış satırı yalnız |flowEUR| ≥ 1 ise görünür: %s', async flow => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-10T10:00:00Z'));
    vi.mocked(loadDailyChangeBasis).mockResolvedValue({ ...basis, report: null });
    vi.mocked(getDailyBreakdownFlowEUR).mockResolvedValueOnce(flow);
    render(<DailyNetChangeCard holdings={salaryHoldings} />);
    await screen.findByText('Nereden geldi? (canlı)');
    const label = screen.queryByText('Yeni alım / kasadan aktarım (kâr değil)');
    if (Math.abs(flow) >= 1) {
      expect(label).toBeInTheDocument();
      expect(label?.parentElement?.textContent).toContain(`${flow >= 0 ? '+' : '−'}€${Math.abs(flow).toLocaleString('tr-TR')}`);
    } else expect(label).toBeNull();
    expect(screen.queryByText(/defter uyuşmuyor/i)).toBeNull();
  });
  it.each(['null', 'error'] as const)('akış %s olduğunda döküm ve eski fark korunur', async outcome => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-10T10:00:00Z'));
    vi.mocked(loadDailyChangeBasis).mockResolvedValue({ ...basis, report: null });
    if (outcome === 'null') vi.mocked(getDailyBreakdownFlowEUR).mockResolvedValueOnce(null);
    else vi.mocked(getDailyBreakdownFlowEUR).mockRejectedValueOnce(new Error('offline'));
    render(<DailyNetChangeCard holdings={salaryHoldings} />);
    expect(await screen.findByText('Nereden geldi? (canlı)')).toBeInTheDocument();
    expect(screen.queryByText('Yeni alım / kasadan aktarım (kâr değil)')).toBeNull();
    const old = dailyBreakdown(salaryHoldings, {}, basis.snap.v, basis.snap.eurRate)!;
    const formatted = (value: number) => `${value >= 0 ? '+' : '−'}€${Math.round(Math.abs(value)).toLocaleString('tr-TR')}`;
    expect(screen.getByText('Fark (kayıt/fiyat zamanı)').parentElement?.textContent).toContain(formatted(old.gapEUR));
    expect(screen.getByText('Toplam').parentElement?.textContent).toContain(formatted(old.totalEUR));
  });
  it('resmi kapanışta canlı döküm ve sahte düzeltme göstermez; resmi gün rakamı kalır', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-11-09T19:00:00Z'));
    vi.mocked(loadDailyChangeBasis).mockResolvedValue(basis);
    render(<DailyNetChangeCard holdings={salaryHoldings} />);
    expect(await screen.findByText('−€372,87')).toBeInTheDocument();
    expect(screen.getByText(/resmi kapanış/)).toBeInTheDocument();
    expect(screen.queryByText('Nereden geldi? (canlı)')).toBeNull();
    expect(screen.queryByText(/Veri düzeltmesi/)).toBeNull();
    expect(getDailyBreakdownFlowEUR).not.toHaveBeenCalled();
  });

  it('holdings boşken resmi kapanış + eksi servet düzeltmesi göstermez', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-29T10:00:00Z'));
    vi.mocked(loadDailyChangeBasis).mockResolvedValue({
      report: { report_date: '2026-12-28', pnl_eur_day: 20.62, wealth_eur: 142190.91 },
      snap: { v: 142190.91 * 55, d: '2026-12-28', at: '2026-12-28T18:00:00Z', eurRate: 55 },
      prevPrices: [],
    });
    render(<DailyNetChangeCard holdings={[]} variant="home" />);
    expect(await screen.findByText('hesaplanıyor…')).toBeInTheDocument();
    expect(screen.getByText('Kapanış verisi bekleniyor')).toBeInTheDocument();
    expect(screen.queryByText(/142\.191/)).toBeNull();
    expect(screen.queryByText(/\+€20,62/)).toBeNull();
    expect(screen.queryByText(/resmi kapanış/)).toBeNull();
    expect(screen.queryByLabelText('Piyasa kâr/zararı tutarı')).toBeNull();
  });

  it('holdings yüklenince tahmini kipe geçer, resmi yedek karışmaz', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-29T10:00:00Z'));
    const eur = 55;
    const holdings = [
      { id: 'e', symbol: 'EURO', asset_type: 'currency', currency: 'TRY', quantity: 1000, current_price: eur, purchase_price: eur, created_at: '2026-01-01', updated_at: '2026-12-29' },
      { id: 'v', symbol: 'VWCE', asset_type: 'stock', currency: 'EUR', quantity: 10, current_price: 170, purchase_price: 170, created_at: '2026-01-01', updated_at: '2026-12-29' },
    ] as Holding[];
    const prevTRY = 1000 * eur + 10 * 170 * eur;
    vi.mocked(loadDailyChangeBasis).mockResolvedValue({
      report: { report_date: '2026-12-28', pnl_eur_day: 20.62, wealth_eur: 142190.91 },
      snap: { v: prevTRY, d: '2026-12-28', at: '2026-12-28T18:00:00Z', eurRate: eur },
      prevPrices: [
        { holding_id: 'e', symbol: 'EURO', price: eur, recorded_at: '2026-12-28T18:00:00Z' },
        { holding_id: 'v', symbol: 'VWCE', price: 170, recorded_at: '2026-12-28T18:00:00Z' },
      ],
    });
    vi.mocked(loadDailyKasaBasis).mockResolvedValue({ nowTRY: 0, prevTRY: 0, flowTRY: 0, fxEUR: 0, prev: [], now: [], missing: [] });
    const { rerender } = render(<DailyNetChangeCard holdings={[]} variant="home" />);
    expect(screen.getByText('hesaplanıyor…')).toBeInTheDocument();
    rerender(<DailyNetChangeCard holdings={holdings} variant="home" />);
    expect(await screen.findByText(/Tahmini/)).toBeInTheDocument();
    expect(screen.queryByText(/142\.191/)).toBeNull();
    expect(screen.queryByText(/resmi kapanış/)).toBeNull();
  });
  it('altın satırı 8 Aralık kapanışında tek net euro gösterir', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-09T10:00:00Z'));
    const e0 = 55.173694, e1 = 55.5068, u0 = 51.0047, u1 = 51.0411, p0 = 6152.1, p1 = 6185.62, q = 150;
    const stamp = { created_at: '2026-01-01', updated_at: '2026-12-09' };
    const holdings = [
      { id: 'e', symbol: 'EURO', asset_type: 'currency', currency: 'TRY', quantity: 1, current_price: e1, purchase_price: e0, ...stamp },
      { id: 'u', symbol: 'USD', asset_type: 'currency', currency: 'TRY', quantity: 1, current_price: u1, purchase_price: u0, ...stamp },
      { id: 'a', symbol: 'ALTIN', asset_type: 'commodity', currency: 'TRY', quantity: q, current_price: p1, purchase_price: p0, ...stamp },
    ] as Holding[];
    const at = '2026-12-08T18:01:15Z';
    const prevTRY = e0 + u0 + q * p0;
    vi.mocked(loadDailyChangeBasis).mockResolvedValue({
      report: null,
      snap: { v: prevTRY, d: '2026-12-08', at, eurRate: e0 },
      prevPrices: [
        { holding_id: 'e', symbol: 'EURO', price: e0, recorded_at: at },
        { holding_id: 'u', symbol: 'USD', price: u0, recorded_at: at },
        { holding_id: 'a', symbol: 'ALTIN', price: p0, recorded_at: at },
      ],
    });
    vi.mocked(loadDailyKasaBasis).mockResolvedValue({ nowTRY: 0, prevTRY: 0, flowTRY: 0, fxEUR: 0, prev: [], now: [], missing: [] });
    render(<DailyNetChangeCard holdings={holdings} />);
    const gold = await screen.findByText('ALTIN');
    const line = gold.parentElement?.textContent || '';
    expect(line).toContain('−€10');
    expect(line).not.toMatch(/€9[01]/);
    const kur = screen.getByText('Kur etkisi (euro bazında)').parentElement?.textContent || '';
    expect(kur).not.toMatch(/€100/);
    const b = dailyBreakdown(holdings, { e: e0, u: u0, a: p0 }, prevTRY, e0)!;
    expect(b.totalEUR).toBeCloseTo((e1 + u1 + q * p1) / e1 - prevTRY / e0, 6);
    expect(b.rows.find(r => r.symbol === 'ALTIN')!.eur).toBeCloseTo(q * (p1 / e1 - p0 / e0), 4);
    expect(Math.abs(b.fxEUR)).toBeLessThan(1);
  });
  it('piyasa ve para çıkışını iki başlıkta gösterir; toplam aynı kalır', async () => {
    vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2026-12-05T10:00:00Z'));
    const holdings = [{ ...salaryHoldings[0], quantity: 86749, current_price: 50 }];
    vi.mocked(loadDailyChangeBasis).mockResolvedValue({ ...basis, report: null, snap: { ...basis.snap, v: 5000000 } });
    vi.mocked(getDailyBreakdownFlowEUR).mockResolvedValueOnce(-12502);
    render(<DailyNetChangeCard holdings={holdings} />);
    expect(await screen.findByLabelText('Piyasa kâr/zararı tutarı')).toHaveTextContent('−€749');
    expect(screen.getByLabelText('Para giriş/çıkışı tutarı')).toHaveTextContent('−€12.502');
    expect(screen.getByText('−€13.251,00')).toBeInTheDocument();
    expect(screen.getByText(/Tahmini/)).toBeInTheDocument();
  });
  it('dakikalık yenileme beklerken veya hata verince önceki tutar ve DOM korunur', async () => {
    vi.useFakeTimers(); vi.setSystemTime(new Date('2026-11-09T19:00:00Z'));
    let resolve!: (value: typeof basis) => void;
    const pending = new Promise<typeof basis>(r => { resolve = r; });
    vi.mocked(loadDailyChangeBasis).mockReset().mockResolvedValueOnce(basis).mockReturnValueOnce(pending).mockRejectedValueOnce(new Error('offline'));
    const { rerender } = render(<DailyNetChangeCard holdings={salaryHoldings} />);
    await act(async () => {});
    const amount = screen.getByText('−€372,87');
    rerender(<DailyNetChangeCard holdings={salaryHoldings.map(h => ({ ...h, current_price: h.current_price + 1 }))} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(59_999); });
    expect(loadDailyChangeBasis).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(screen.getByText('−€372,87')).toBe(amount);
    expect(screen.queryByText('hesaplanıyor…')).toBeNull();
    await act(async () => { resolve(structuredClone(basis)); });
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(screen.getByText('−€372,87')).toBe(amount);
    expect(screen.queryByText('Günlük değişim okunamadı.')).toBeNull();
  });

  it('kasa dahil kapanışta TRY/EUR kasa VWCE olunca sahte günlük kazanç göstermez', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-28T10:00:00Z'));
    const eur = 55;
    const cashTRY = 115598 + 213.87 * eur;
    const holdingsClose = 10000 * eur;
    const holdings = [{ id: 'e', symbol: 'EURO', asset_type: 'currency', currency: 'TRY', quantity: 1, current_price: eur, purchase_price: eur, created_at: '2026-01-01', updated_at: '2026-12-28' },
      { id: 'v', symbol: 'VWCE', asset_type: 'stock', currency: 'EUR', quantity: 10000 / 170 + cashTRY / (170 * eur), current_price: 170, purchase_price: 170, created_at: '2026-01-01', updated_at: '2026-12-28' }] as Holding[];
    vi.mocked(loadDailyChangeBasis).mockResolvedValue({
      report: null,
      snap: { v: holdingsClose + cashTRY + eur, d: '2026-12-27', at: '2026-12-27T18:00:00Z', eurRate: eur },
      prevPrices: [
        { holding_id: 'e', symbol: 'EURO', price: eur, recorded_at: '2026-12-27T18:00:00Z' },
        { holding_id: 'v', symbol: 'VWCE', price: 170, recorded_at: '2026-12-27T18:00:00Z' },
      ],
    });
    vi.mocked(loadDailyKasaBasis).mockResolvedValueOnce({ nowTRY: 0, prevTRY: cashTRY, flowTRY: 0, fxEUR: 0, prev: [], now: [], missing: [] });
    render(<DailyNetChangeCard holdings={holdings} />);
    expect(await screen.findByText('+€0,00')).toBeInTheDocument();
    expect(screen.getByText(/Şimdi/)).toHaveTextContent('önceki kapanış');
  });

  it('kasa dahil kapanışta kasa okunamazsa holdings-only sahte kazanç yazılmaz', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-28T10:00:00Z'));
    vi.mocked(loadDailyChangeBasis).mockResolvedValue({
      report: null,
      snap: { v: 500000 + 115598, d: '2026-12-27', at: '2026-12-27T18:00:00Z', eurRate: 50 },
      prevPrices: [],
    });
    vi.mocked(loadDailyKasaBasis).mockRejectedValueOnce(new Error('offline'));
    render(<DailyNetChangeCard holdings={salaryHoldings} />);
    expect(await screen.findByText('Günlük değişim okunamadı.')).toBeInTheDocument();
    expect(screen.queryByText(/\+€2/)).toBeNull();
  });

});
