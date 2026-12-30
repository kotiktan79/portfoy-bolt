import { Link } from 'react-router-dom';
import { Moon, RefreshCw, Sun } from 'lucide-react';
import { usePortfolio } from '../contexts/PortfolioContext';
import { useDarkMode } from '../hooks/useDarkMode';
import { HomeBalance } from '../components/home/HomeBalance';
import { HomeOfficialMonth } from '../components/home/HomeOfficialMonth';
import { HomeTodayChange } from '../components/home/HomeTodayChange';
import { HomeAdvice } from '../components/home/HomeAdvice';
import { useHomeReports } from '../components/home/useHomeReports';
import '../components/home/home.css';

export default function HomePage() {
  const { holdings, totalCashValue, loading, refreshing, handleRefresh } = usePortfolio();
  const { isDark, toggle } = useDarkMode();
  const reports = useHomeReports();
  const latest = reports.data?.latest;
  return <div data-home-redesign className="min-h-screen bg-zinc-50 text-zinc-950 dark:bg-black dark:text-zinc-50">
    <div className="mx-auto max-w-lg px-5 pb-28 pt-5 sm:max-w-xl sm:px-7 sm:pt-8 md:pb-10">
      <header className="flex min-h-11 items-center justify-between gap-3">
        <Link to="/" aria-label="Tandor ana sayfa" className="flex items-center gap-2 text-sm font-semibold tracking-tight md:hidden">
          <span className="flex h-8 w-8 items-center justify-center rounded-2xl bg-zinc-950 text-white dark:bg-white dark:text-zinc-950">T</span>
          Tandor
        </Link>
        <p className="hidden text-sm font-medium text-zinc-500 md:block">Ana sayfa</p>
        <div className="flex items-center gap-1">
          <button type="button" aria-label="Verileri yenile" onClick={handleRefresh} disabled={refreshing} className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900">
            <RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
          </button>
          <button type="button" aria-label={isDark ? 'Açık temaya geç' : 'Koyu temaya geç'} onClick={toggle} className="flex h-10 w-10 items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-900">
            {isDark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
          </button>
        </div>
      </header>
      <main className="mt-5 space-y-3">
        <HomeBalance holdings={holdings} totalCashValue={totalCashValue} report={latest} loading={loading} />
        <HomeTodayChange holdings={holdings} loading={loading} />
        <HomeOfficialMonth report={latest} loading={loading || reports.loading} />
        <HomeAdvice holdings={holdings} loading={loading} />
      </main>
    </div>
  </div>;
}
