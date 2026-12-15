import { lazy, Suspense } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Moon, Plus, RefreshCw, Sun, Wallet } from 'lucide-react';
import { usePortfolio } from '../contexts/PortfolioContext';
import { useDarkMode } from '../hooks/useDarkMode';
import { HomeBalance } from '../components/home/HomeBalance';
import { HomeOfficialMonth } from '../components/home/HomeOfficialMonth';
import { HomeHoldingsPreview } from '../components/home/HomeHoldingsPreview';
import { useHomeReports } from '../components/home/useHomeReports';
import { DailyNetChangeCard } from '../components/DailyNetAndSchedule';
import { HouseNoteCard } from '../components/HouseNoteCard';
import { StalePriceSummary } from '../components/StalePriceSummary';
import { ManualPriceSummary } from '../components/ManualPriceWarning';
import { BuAyMaasCard } from '../components/BuAyMaasCard';
import KarCuzdani from '../components/KarCuzdani';
import { Card, CardHeader, CardTitle, CardContent } from '../components/home/ui/card';
import { Button } from '../components/home/ui/button';
import '../components/home/home.css';

const HomeWealthChart = lazy(() => import('../components/home/HomeWealthChart').then(m => ({ default: m.HomeWealthChart })));

function WealthChartFallback() {
  return (
    <div role="status" aria-label="Grafik yükleniyor" className="h-72 rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
      <p className="px-5 py-6 text-sm text-slate-500">Grafik yükleniyor…</p>
    </div>
  );
}

export default function HomePage() {
  const { holdings, totalCashValue, loading, refreshing, handleRefresh } = usePortfolio();
  const { isDark, toggle } = useDarkMode();
  const reports = useHomeReports();
  const latest = reports.data?.latest;
  return <div data-home-redesign className="min-h-screen bg-slate-50/60 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
    <div className="mx-auto max-w-5xl px-4 pb-10 pt-5 sm:px-7 sm:pt-8">
      <header className="flex min-h-11 items-center justify-between gap-3 pr-9 sm:pr-7">
        <Link to="/" aria-label="Tandor ana sayfa" className="flex items-center gap-2 text-sm font-semibold tracking-tight"><span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"><Wallet size={16} aria-hidden="true" /></span>Tandor</Link>
        <div className="flex items-center gap-1">
          <Button asChild size="sm" variant="ghost" className="hidden sm:inline-flex"><Link to="/holdings">Araçlar <ArrowUpRight aria-hidden="true" /></Link></Button>
          <Button type="button" size="icon" variant="ghost" aria-label="Verileri yenile" onClick={handleRefresh} disabled={refreshing}><RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" /></Button>
          <Button type="button" size="icon" variant="ghost" aria-label={isDark ? 'Açık temaya geç' : 'Koyu temaya geç'} onClick={toggle}>{isDark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}</Button>
        </div>
      </header>
      <main className="mt-4 space-y-6 sm:mt-7 sm:space-y-7">
        <div>
          <HomeBalance holdings={holdings} totalCashValue={totalCashValue} report={latest} loading={loading} />
          <DailyNetChangeCard holdings={holdings} variant="home" />
          <HomeOfficialMonth report={latest} />
        </div>
        <Suspense fallback={<WealthChartFallback />}>
          <HomeWealthChart isDark={isDark} history={reports.data?.history ?? []} loading={reports.loading} error={reports.error} />
        </Suspense>
        <HomeHoldingsPreview holdings={holdings} />
        <div className="flex flex-wrap gap-3">
          <Button asChild><Link to="/holdings?add=1"><Plus size={16} aria-hidden="true" />Varlık ekle</Link></Button>
          <Button asChild variant="outline"><Link to="/daily-report">Günlük rapor <ArrowUpRight size={16} aria-hidden="true" /></Link></Button>
        </div>
        <section aria-labelledby="home-notes-title" className="space-y-4">
          <h2 id="home-notes-title" className="text-xs font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400">Notlar ve maaş</h2>
          <StalePriceSummary holdings={holdings} />
          <ManualPriceSummary holdings={holdings} />
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <HouseNoteCard />
            <Card className="home-income">
              <CardHeader className="p-5 pb-0"><CardTitle className="text-sm">Maaş ve kâr cüzdanı</CardTitle></CardHeader>
              <CardContent className="p-5">
                {holdings.length > 0 ? <BuAyMaasCard holdings={holdings} /> : <p className="text-sm text-slate-500">Portföy verisi bekleniyor.</p>}
                <details className="mt-3 border-t border-slate-100 pt-1 text-sm dark:border-slate-800">
                  <summary className="min-h-11 cursor-pointer py-3 text-slate-600 dark:text-slate-300">Kâr cüzdanını aç</summary>
                  {holdings.length > 0 && <KarCuzdani holdings={holdings} />}
                </details>
              </CardContent>
            </Card>
          </div>
        </section>
        <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4 dark:border-slate-800">
          <p className="text-xs text-slate-500 dark:text-slate-400">Ayrıntılar ve tüm işlemler tek yerde.</p>
          <Button asChild variant="ghost"><Link to="/holdings">Portföy araçları <ArrowUpRight aria-hidden="true" /></Link></Button>
        </footer>
      </main>
    </div>
  </div>;
}
