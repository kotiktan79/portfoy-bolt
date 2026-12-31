import { useSilentRefresh } from '../hooks/useSilentRefresh';
import { useEffect, useState } from 'react';
import { supabase, Holding } from '../lib/supabase';
import { computePortfolioMetrics } from '../lib/portfolioMetrics';
import { getDailyBreakdownFlowEUR } from '../services/eurPnlService';
import { dayInTZ } from '../lib/eurPnl';
import { loadDailyChangeBasis, loadDailyKasaBasis } from '../services/dailyNetChangeService';
import { dailyNetChange, officialDailyChange, dailyChangeDisplay, currentWealthReady } from '../lib/dailyNetChange';
import { dailyBreakdown, topWithOthers, closePricesAt, holdingsAtCloseTRY } from '../lib/dailyBreakdown';
import { snapshotIncludesCash } from '../lib/kasaDailyWealth';
import { investmentSchedule, ScheduleBuy } from '../lib/investmentSchedule';
import { INVESTMENT_SCHEDULE } from '../config';

const eur = (n: number) => `€${Math.round(Math.abs(n)).toLocaleString('tr-TR')}`;
const trDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
const card = 'rounded-2xl border border-gold-200/60 dark:border-gold-900/40 bg-white/70 dark:bg-ink-900/60 p-4';

export function DailyNetChangeCard({ holdings, variant = 'default' }: { holdings: Holding[]; variant?: 'default' | 'home' | 'simple' | 'market' }) {
  const [open, setOpen] = useState(false);
  const metrics = computePortfolioMetrics(holdings);
  const wealthReady = currentWealthReady(holdings, metrics.totalValueTRY, metrics.fxRates.eur);
  const resource = useSilentRefresh(async () => {
    const today = dayInTZ(new Date());
    const basis = await loadDailyChangeBasis(today);
    const m = computePortfolioMetrics(holdings);
    if (!currentWealthReady(holdings, m.totalValueTRY, m.fxRates.eur)) {
      throw new Error('Portföy değeri bekleniyor.');
    }
    const { snap, report } = basis;
    const official = officialDailyChange(report);
    // Bugünün resmi raporu varsa canlı döküm ve tahmini delta karışmaz.
    if (report?.report_date === today) {
      if (!official) throw new Error('Günlük değişim okunamadı.');
      return { r: official, official, b: null, report, today };
    }
    const cashInClose = snapshotIncludesCash(snap?.d);
    let kasa: Awaited<ReturnType<typeof loadDailyKasaBasis>> = null;
    if (snap?.eurRate) {
      try {
        kasa = await loadDailyKasaBasis(holdings, { ...snap, eurRate: snap.eurRate }, basis.prevPrices);
      } catch {
        if (cashInClose) throw new Error('Kasa bakiyesi okunamadı.');
      }
      if (cashInClose && !kasa) throw new Error('Kasa bakiyesi okunamadı.');
    }
    const nowTRY = m.totalValueTRY + (kasa?.nowTRY || 0);
    // Kapanış kasayı içeriyorsa dünkü toplama kasa ikinci kez eklenmez.
    const prevTRY = snap ? (cashInClose ? snap.v : snap.v + (kasa?.prevTRY || 0)) : 0;
    const estimated = snap?.eurRate ? dailyNetChange(nowTRY, prevTRY, m.fxRates.eur, snap.d, snap.eurRate) : null;
    // Eksik canlı servet resmi kapanış + boş döküm (−servet düzeltmesi) üretmesin.
    if (!estimated) {
      if (!(nowTRY > 0)) throw new Error('Portföy değeri bekleniyor.');
      if (!official) throw new Error('Günlük değişim okunamadı.');
      return { r: official, official, b: null, report, today };
    }
    const closePx = snap && basis.prevPrices ? closePricesAt(basis.prevPrices, snap.at) : {};
    const holdingsClose = snap?.eurRate ? holdingsAtCloseTRY(holdings, closePx, snap.eurRate) : null;
    const flowEUR = kasa ? kasa.flowTRY / m.fxRates.eur : (snap ? await getDailyBreakdownFlowEUR(holdings, snap.at).catch(() => null) : null);
    const b = snap?.eurRate && basis.prevPrices ? dailyBreakdown(holdings, closePx, snap.v, snap.eurRate, flowEUR ?? 0, kasa && holdingsClose != null ? { nowTRY: kasa.nowTRY, prevTRY: kasa.prevTRY, fxEUR: kasa.fxEUR } : null, cashInClose) : null;
    return { r: estimated, official, b, report, today };
  }, wealthReady);
  const { r, official, b, report, today } = resource.data ?? {};
  const waiting = !wealthReady || resource.loading;
  const error = waiting ? null : resource.error;
  const display = r ? dailyChangeDisplay(r, r.estimated ? b : null) : null;
  const pos = (r?.changeEUR ?? 0) >= 0;
  const showBreakdown = !!(r?.estimated && b);
  if (variant === 'market') {
    const market = display?.marketEUR ?? null;
    const marketPct = market != null && r?.prevEUR ? (market / r.prevEUR) * 100 : null;
    const flow = display?.flowEUR;
    const correction = display?.correctionEUR;
    const showFlow = flow != null && Math.abs(flow) >= 1;
    const showCorrection = correction != null && Math.abs(correction) >= 1;
    return <section aria-label="Bugünkü değişim">
      <p className="text-sm font-medium text-zinc-500">Bugünkü değişim</p>
      {waiting ? <p className="mt-2 text-3xl font-semibold tabular-nums text-zinc-400">—</p> : r ? <>
        <p aria-label="Bugünkü değişim tutarı" className={`mt-2 whitespace-nowrap text-3xl font-semibold tracking-tight tabular-nums ${market == null ? 'text-zinc-400' : market >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
          {market == null ? '—' : `${market >= 0 ? '+' : '−'}€${Math.abs(market).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`}
          {market != null && marketPct != null && <span className="ml-2 text-xl">{marketPct >= 0 ? '+' : '−'}%{Math.abs(marketPct).toFixed(2).replace('.', ',')}</span>}
        </p>
        <p className="mt-2 text-xs leading-snug text-zinc-400">{r.estimated ? `Piyasa · tahmini · ${trDate(r.prevDate)} kapanışına göre` : `${trDate(r.prevDate)} · resmi kapanış`}</p>
        {showFlow && <p className="mt-1 text-xs text-zinc-500">Para giriş/çıkışı (kâr değil): {flow! >= 0 ? '+' : '−'}€{Math.abs(flow!).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>}
        {showCorrection && <p className="mt-1 text-xs text-zinc-500">Veri düzeltmesi (kâr/zarar değil): {correction! >= 0 ? '+' : '−'}€{Math.abs(correction!).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>}
      </> : <p className="mt-2 text-sm text-zinc-500">{error ? 'Günlük veri okunamadı.' : 'Kapanış verisi bekleniyor'}</p>}
    </section>;
  }
  if (variant === 'simple') return <section aria-label="Bugünkü değişim" className="rounded-3xl bg-white px-5 py-4 dark:bg-zinc-900">
    <p className="text-sm font-medium text-zinc-500 dark:text-zinc-400">Bugünkü değişim</p>
    {waiting ? <p className="mt-2 text-3xl font-semibold tabular-nums text-zinc-400">—</p> : r ? <>
      <p aria-label="Bugünkü değişim tutarı" className={`mt-2 whitespace-nowrap text-3xl font-semibold tracking-tight tabular-nums ${r.changeEUR >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
        {r.changeEUR >= 0 ? '+' : '−'}€{Math.abs(r.changeEUR).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
        {r.changePct != null && <span className="ml-2 text-xl">{r.changeEUR >= 0 ? '+' : '−'}%{Math.abs(r.changePct).toFixed(2).replace('.', ',')}</span>}
      </p>
      <p className="mt-2 text-xs text-zinc-400 dark:text-zinc-500">{r.estimated ? `Tahmini · ${trDate(r.prevDate)} kapanışına göre` : `${trDate(r.prevDate)} · resmi kapanış`}</p>
    </> : <p className="mt-2 text-sm text-zinc-500">{error ? 'Günlük veri okunamadı.' : 'Kapanış verisi bekleniyor'}</p>}
  </section>;
  if (variant === 'home') return <section aria-label="Günlük değişim">
    <div className="mb-3 text-xs text-slate-500 dark:text-slate-400">{waiting ? 'Kapanış verisi bekleniyor' : r?.estimated ? `Tahmini · ${trDate(r.prevDate)} kapanışına göre` : r ? `${trDate(r.prevDate)} · resmi kapanış` : error ? 'Günlük veri okunamadı.' : 'Kapanış verisi bekleniyor'}</div>
    {waiting ? <p className="text-sm text-slate-500 dark:text-slate-400">hesaplanıyor…</p> : <>
    <div className="grid grid-cols-2 gap-3 sm:gap-4">
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <p className="min-h-10 text-xs text-slate-500 dark:text-slate-400 sm:min-h-0">Piyasa kâr/zararı</p>
        <p aria-label="Piyasa kâr/zararı tutarı" className={`mt-2 text-2xl font-semibold tracking-tight tabular-nums sm:text-3xl ${display?.marketEUR == null ? 'text-slate-400' : display.marketEUR >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>{display?.marketEUR == null ? '—' : sgn(display.marketEUR)}</p>
      </div>
      <div className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900 sm:p-5">
        <p className="min-h-10 text-xs text-slate-500 dark:text-slate-400 sm:min-h-0">Para giriş/çıkışı <span className="whitespace-nowrap">(kâr değil)</span></p>
        <p aria-label="Para giriş/çıkışı tutarı" className="mt-2 text-2xl font-semibold tracking-tight text-slate-800 tabular-nums dark:text-slate-100 sm:text-3xl">{display?.flowEUR == null ? '—' : sgn(display.flowEUR)}</p>
      </div>
    </div>
    {display?.correctionEUR != null && Math.abs(display.correctionEUR) >= 1 && (
      <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Veri düzeltmesi (kâr/zarar değil): {sgn(display.correctionEUR)}</p>
    )}
    {r && <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">Toplam değişim: {r.changeEUR >= 0 ? '+' : '−'}€{Math.abs(r.changeEUR).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{display?.flowEUR == null ? ' · Para akışı ayrıntısı yok.' : ''}</p>}
    {showBreakdown && <details className="mt-2 text-xs text-slate-500 dark:text-slate-400"><summary className="min-h-11 cursor-pointer py-3">Günlük döküm</summary><Breakdown b={b!} open={open} setOpen={setOpen} /></details>}
    </>}
  </section>;
  return (
    <div className={card}>
      <div className="text-sm font-semibold text-ink-700 dark:text-gold-100">Günlük net değişim</div>
      <div className="text-xs text-ink-500 dark:text-gold-200/60">{waiting ? 'Kapanış verisi bekleniyor' : r?.estimated ? `Tahmini · ${today} · ${trDate(r.prevDate)} kapanışına göre` : r ? `${trDate(r.prevDate)} · resmi kapanış` : 'Kapanış verisi bekleniyor'}</div>
      {!waiting && r && display ? (<>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mt-3">
          <div className="rounded-xl bg-slate-50 dark:bg-ink-800/60 p-3">
            <div className="text-xs font-medium text-ink-600 dark:text-gold-100">Piyasa kâr/zararı</div>
            <div aria-label="Piyasa kâr/zararı tutarı" className={`mt-1 text-2xl font-bold tabular-nums ${display.marketEUR == null ? 'text-ink-500' : display.marketEUR >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{display.marketEUR == null ? '—' : sgn(display.marketEUR)}</div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-ink-800/60 p-3">
            <div className="text-xs font-medium text-ink-600 dark:text-gold-100">Para giriş/çıkışı (kâr değil)</div>
            <div aria-label="Para giriş/çıkışı tutarı" className="mt-1 text-2xl font-bold tabular-nums text-ink-700 dark:text-gold-100">{display.flowEUR == null ? '—' : sgn(display.flowEUR)}</div>
          </div>
        </div>
        {display.flowEUR == null && <p className="mt-1 text-xs text-ink-500 dark:text-gold-200/60">Para akışı ayrıntısı yok.</p>}
        {display.correctionEUR != null && Math.abs(display.correctionEUR) >= 1 && (
          <p className="mt-1 text-xs text-ink-500 dark:text-gold-200/60">Veri düzeltmesi (kâr/zarar değil): {sgn(display.correctionEUR)}</p>
        )}
        <div className="mt-2 text-xs text-ink-500 dark:text-gold-200/60">
          Toplam değişim: <span className="tabular-nums">{pos ? '+' : '−'}€{Math.abs(r.changeEUR).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> {r.changePct != null && <span>({pos ? '+' : '−'}%{Math.abs(r.changePct).toFixed(2).replace('.', ',')})</span>}
        </div>
      </>) : <div className="mt-2 text-sm text-ink-500">{error ? 'Günlük değişim okunamadı.' : 'hesaplanıyor…'}</div>}
      {r?.estimated && r.nowEUR != null && r.prevEUR != null && <div className="text-xs text-ink-500 dark:text-gold-200/60 mt-1">Şimdi {eur(r.nowEUR)} · önceki kapanış {eur(r.prevEUR)} (kendi günlerinin kuruyla)</div>}
      {official && r?.estimated && <p className="mt-1 text-xs">Son resmi kapanış ({report?.report_date}): {official.changeEUR < 0 ? '−' : '+'}€{Math.abs(official.changeEUR).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>}
      {showBreakdown && <Breakdown b={b!} open={open} setOpen={setOpen} />}
    </div>
  );
}

export function InvestmentScheduleCard({ holdings }: { holdings: Holding[] }) {
  const [buys, setBuys] = useState<ScheduleBuy[] | null>(null);
  const ids = holdings.filter(h => (INVESTMENT_SCHEDULE.SYMBOLS as readonly string[]).includes(h.symbol)).map(h => String(h.id));
  const idsKey = ids.sort().join(',');
  const euroQty = Number(holdings.find(h => h.symbol === 'EURO')?.quantity) || 0;
  const usdQty = Number(holdings.find(h => h.symbol === 'USD')?.quantity) || 0;
  useEffect(() => {
    if (!ids.length) { setBuys([]); return; }
    let c = false;
    void (async () => {
      const { data } = await supabase.from('transactions').select('transaction_date,total_amount').in('holding_id', ids).eq('transaction_type', 'buy').gte('transaction_date', INVESTMENT_SCHEDULE.START_DATE);
      if (!c) setBuys((data || []).map(t => ({ date: String(t.transaction_date), amountEUR: Number(t.total_amount) })));
    })();
    return () => { c = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [idsKey]);
  const s = buys ? investmentSchedule(euroQty, buys, new Date().toISOString().slice(0, 10)) : null;
  return (
    <div className={card}>
      <div className="text-sm font-semibold text-ink-700 dark:text-gold-100">Yatırım takvimi</div>
      <div className="text-xs text-ink-500 dark:text-gold-200/60">Haftada {eur(INVESTMENT_SCHEDULE.WEEKLY_EUR)} (VWCE, V3YL, XEON) · {eur(INVESTMENT_SCHEDULE.RESERVE_EUR)} euro yedekte kalır</div>
      {s ? (<>
        <div className="mt-3 h-3 w-full rounded-full bg-slate-200 dark:bg-ink-800 overflow-hidden">
          <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, s.pct)}%` }} />
        </div>
        <div className="mt-2 flex flex-wrap justify-between gap-1 text-sm">
          <span>Yatırıldı: <b>{eur(s.deployedEUR)}</b> ({s.buys} alım haftası)</span>
          <span>Kalan: <b>{eur(s.remainingEUR)}</b></span>
        </div>
        <div className="text-xs text-ink-500 dark:text-gold-200/60 mt-1">
          %{s.pct.toFixed(0)} tamam · {s.finishDate ? `bu hızla bitiş: ${trDate(s.finishDate)} (${s.weeksLeft} hafta)` : 'plan tamamlandı'}
        </div>
      </>) : <div className="mt-2 text-sm text-ink-500">hesaplanıyor…</div>}
      {usdQty > 0 && <div className="mt-3 text-xs rounded-lg bg-amber-50 dark:bg-amber-900/20 px-2 py-1">Dolar ${Math.round(usdQty).toLocaleString('tr-TR')}: karar bekliyor (plana dahil değil)</div>}
    </div>
  );
}

const sgn = (n: number) => `${n >= 0 ? '+' : '−'}${eur(n)}`;
function Line({ label, v, muted }: { label: string; v: number; muted?: boolean }) {
  return (
    <div className={`flex justify-between gap-2 py-0.5 ${muted ? 'text-ink-500 dark:text-gold-200/60' : ''}`}>
      <span className="truncate">{label}</span>
      <span className={`tabular-nums shrink-0 ${Math.round(v) === 0 ? 'text-ink-500' : v > 0 ? 'text-emerald-600' : 'text-rose-600'}`}>{sgn(v)}</span>
    </div>
  );
}
function Breakdown({ b, open, setOpen }: { b: ReturnType<typeof dailyBreakdown> & object; open: boolean; setOpen: (v: boolean) => void }) {
  const { top, othersEUR, othersCount } = topWithOthers(b.rows, 5);
  const list = open ? b.rows : top;
  return (
    <div className="mt-3 border-t border-gold-200/60 dark:border-gold-900/40 pt-2 text-sm">
      <div className="text-xs font-semibold text-ink-600 dark:text-gold-100 mb-1">Nereden geldi? (canlı)</div>
      {list.map(x => <Line key={x.id} label={x.noPrev ? `${x.symbol} (kapanış fiyatı yok)` : x.symbol} v={x.eur} />)}
      {!open && othersCount > 0 && <Line label={`Diğerleri (${othersCount})`} v={othersEUR} muted />}
      {b.rows.length > 5 && (
        <button type="button" onClick={() => setOpen(!open)} className="text-xs text-gold-700 dark:text-gold-300 underline py-1">
          {open ? 'Daha az göster' : 'Tümünü göster'}
        </button>
      )}
      <Line label="Kur etkisi (euro bazında)" v={b.fxEUR} muted />
      {Math.abs(b.flowEUR) >= 1 && <Line label="Yeni alım / kasadan aktarım (kâr değil)" v={b.flowEUR} muted />}
      {Math.abs(b.correctionEUR) >= 0.5 && <Line label="Veri düzeltmesi (kâr/zarar değil)" v={b.correctionEUR} muted />}
      <Line label="Fark (kayıt/fiyat zamanı)" v={b.gapEUR} muted />
      <div className="flex justify-between font-semibold border-t border-gold-200/60 dark:border-gold-900/40 mt-1 pt-1">
        <span>Toplam</span><span className="tabular-nums">{sgn(b.totalEUR)}</span>
      </div>
    </div>
  );
}
