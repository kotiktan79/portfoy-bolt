import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import type { Holding } from '../../lib/supabase';
import { computeHoldingMetrics } from '../../lib/portfolioMetrics';
import { getFxRatesFromHoldings } from '../../lib/fx';
import { nativeUnrealized, displayCurrency } from '../../lib/holdingPnl';
import { assetName } from '../../lib/assetNames';
import { getLiveEurGain } from '../../services/eurPnlService';
import { useSilentRefresh } from '../../hooks/useSilentRefresh';
import { Card, CardHeader, CardTitle } from './ui/card';
import { Button } from './ui/button';
import { homeEUR } from './HomeBalance';

const pct = (n: number | null | undefined) => n == null ? '—' : `${n >= 0 ? '+' : '−'}${Math.abs(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
const tone = (n: number | null | undefined) => n == null || n === 0 ? 'text-slate-500 dark:text-slate-400' : n > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400';

export function HomeHoldingsPreview({ holdings }: { holdings: Holding[] }) {
  const live = useSilentRefresh(() => getLiveEurGain(holdings));
  const eurRate = getFxRatesFromHoldings(holdings).eur;
  const top = computeHoldingMetrics(holdings).sort((a, b) => b.valueTRY - a.valueTRY).slice(0, 8);
  return <Card>
    <CardHeader className="flex-row items-center justify-between space-y-0 p-5 sm:p-6">
      <CardTitle className="text-base">Varlıklar</CardTitle>
      <Button asChild variant="ghost" size="sm" className="-mr-3 text-slate-500"><Link to="/holdings#holdings">Tümünü gör <ArrowUpRight aria-hidden="true" /></Link></Button>
    </CardHeader>
    <div className="px-4 pb-2 sm:px-6">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 border-b border-slate-100 pb-3 text-[11px] text-slate-500 dark:border-slate-800 dark:text-slate-400 sm:grid-cols-[minmax(0,1fr)_7rem_6rem_7rem]">
        <span>En büyük 8 pozisyon</span><span className="hidden text-right sm:block">Değer</span><span className="hidden text-right sm:block">Günlük</span><span className="text-right">Maliyete göre</span>
      </div>
      {!top.length && <p className="py-8 text-center text-sm text-slate-500">Henüz açık pozisyon yok. <Link className="underline" to="/holdings?add=1">Varlık ekle</Link></p>}
      {top.map(({ holding, valueTRY }) => {
        const dailyPct = live.data?.movers?.find(m => m.symbol === holding.symbol)?.pricePct;
        const costPct = nativeUnrealized({ ...holding, currency: displayCurrency(holding) }).pnlPercent;
        return <Link key={holding.id} to="/holdings#holdings" aria-label={`${holding.symbol} ayrıntıları`} className="grid min-h-20 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-slate-100 py-4 last:border-b-0 hover:bg-slate-50 dark:border-slate-800 dark:hover:bg-slate-800/50 sm:min-h-16 sm:grid-cols-[minmax(0,1fr)_7rem_6rem_7rem]">
          <div className="min-w-0"><p className="truncate text-sm font-medium">{holding.symbol}</p><p className="mt-1 truncate text-xs text-slate-500 dark:text-slate-400">{assetName(holding.symbol, holding.price_notes)}</p></div>
          <p aria-label={`${holding.symbol} euro değeri`} className="text-right text-sm font-medium tabular-nums">{eurRate > 0 ? homeEUR(valueTRY / eurRate) : '—'}</p>
          <p aria-label={`${holding.symbol} günlük yüzde`} className={`text-xs tabular-nums sm:text-right ${tone(dailyPct)}`}><span className="mr-1 text-slate-400 sm:hidden">Günlük</span>{pct(dailyPct)}</p>
          <p aria-label={`${holding.symbol} maliyete göre yüzde`} className={`text-right text-xs tabular-nums ${tone(costPct)}`}><span className="mr-1 text-slate-400 sm:hidden">Maliyete göre</span>{pct(costPct)}</p>
        </Link>;
      })}
    </div>
    <p className="px-5 pb-5 pt-2 text-[11px] text-slate-500 dark:text-slate-400 sm:px-6">Günlük yüzde: canlı fiyat değişimi (Tahmini). Kapanış fiyatı yoksa “—”.</p>
  </Card>;
}
