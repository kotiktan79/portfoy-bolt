import { Link } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import type { Holding } from '../../lib/supabase';
import type { DailyReport } from '../../services/reportService';
import { HomeBalance } from './HomeBalance';
import { HomeOfficialMonth } from './HomeOfficialMonth';
import { HomeTodayChange } from './HomeTodayChange';
import { HomeAdvice } from './HomeAdvice';
import { HomeWarnings } from './HomeWarnings';
import { HomeAllocationDonut, HomeMoversTable, HomeWealthLine } from './HomeDashboardPanels';
import type { HomeWealthPoint } from './useHomeReports';
import type { HomeStyle } from '../../lib/homeStyle';

type Props = {
  style: HomeStyle;
  holdings: Holding[];
  totalCashValue: number;
  loading: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  report?: DailyReport | null;
  reportsLoading: boolean;
  history: HomeWealthPoint[];
};

function Header({ refreshing, onRefresh, title }: { refreshing: boolean; onRefresh: () => void; title: string }) {
  return (
    <header className="flex min-h-11 items-center justify-between gap-3">
      <Link to="/" aria-label="Tandor ana sayfa" className="flex items-center gap-2 text-sm font-semibold tracking-tight md:hidden">
        <span className="flex h-8 w-8 items-center justify-center rounded-2xl bg-slate-900 text-white">T</span>
        Tandor
      </Link>
      <p className="hidden text-sm font-medium text-slate-500 md:block">{title}</p>
      <button type="button" aria-label="Verileri yenile" onClick={onRefresh} disabled={refreshing} className="flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:bg-white">
        <RefreshCw size={17} className={refreshing ? 'animate-spin' : ''} aria-hidden="true" />
      </button>
    </header>
  );
}

export function HomeStyleViews(props: Props) {
  if (props.style === 'a2') return <StyleA2 {...props} />;
  if (props.style === 'c') return <StyleC {...props} />;
  return <StyleB {...props} />;
}

function StyleA2({ holdings, totalCashValue, loading, refreshing, onRefresh, report, reportsLoading }: Props) {
  return (
    <div data-home-style="a2" className="min-h-screen bg-[#f4f7fb] text-slate-900">
      <div className="mx-auto max-w-lg px-5 pb-36 pt-5 sm:max-w-2xl sm:px-7 md:pb-10">
        <Header refreshing={refreshing} onRefresh={onRefresh} title="Ana sayfa" />
        <main className="mt-4 space-y-3">
          <div className="rounded-[28px] bg-gradient-to-br from-sky-500 to-blue-600 px-5 py-5 text-white shadow-lg shadow-sky-200">
            <HomeBalance holdings={holdings} totalCashValue={totalCashValue} report={report} loading={loading} tone="onColor" />
          </div>
          <HomeWarnings holdings={holdings} />
          <div className="grid gap-3 md:grid-cols-2">
            <div className="rounded-3xl bg-emerald-50 px-5 py-4 ring-1 ring-emerald-100 md:min-h-[9.5rem]">
              <HomeTodayChange holdings={holdings} loading={loading} />
            </div>
            <div className="rounded-3xl bg-amber-50 px-5 py-4 ring-1 ring-amber-100 md:min-h-[9.5rem]">
              <HomeOfficialMonth report={report} loading={loading || reportsLoading} />
            </div>
          </div>
          <div className="rounded-3xl bg-white px-5 py-4 shadow-sm ring-1 ring-sky-100">
            <HomeAdvice holdings={holdings} loading={loading} />
          </div>
        </main>
      </div>
    </div>
  );
}

function StyleB({ holdings, totalCashValue, loading, refreshing, onRefresh, report, reportsLoading }: Props) {
  return (
    <div data-home-style="b" className="min-h-screen bg-white text-slate-950">
      <div className="mx-auto max-w-md px-6 pb-36 pt-8 sm:max-w-xl md:pb-12">
        <Header refreshing={refreshing} onRefresh={onRefresh} title="Ana sayfa" />
        <main className="mt-6 space-y-6">
          <HomeBalance holdings={holdings} totalCashValue={totalCashValue} report={report} loading={loading} tone="airy" />
          <HomeWarnings holdings={holdings} />
          <HomeTodayChange holdings={holdings} loading={loading} />
          <HomeOfficialMonth report={report} loading={loading || reportsLoading} tone="airy" />
          <HomeAdvice holdings={holdings} loading={loading} tone="airy" />
        </main>
      </div>
    </div>
  );
}

function StyleC({ holdings, totalCashValue, loading, refreshing, onRefresh, report, reportsLoading, history }: Props) {
  return (
    <div data-home-style="c" className="min-h-screen bg-slate-50 text-slate-900">
      <div className="mx-auto max-w-6xl px-4 pb-36 pt-5 sm:px-6 md:pb-10">
        <Header refreshing={refreshing} onRefresh={onRefresh} title="Ana sayfa" />
        <main className="mt-5 space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <HomeBalance holdings={holdings} totalCashValue={totalCashValue} report={report} loading={loading} tone="kpi" />
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <HomeTodayChange holdings={holdings} loading={loading} />
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
              <HomeOfficialMonth report={report} loading={loading || reportsLoading} />
            </div>
          </div>
          <HomeWarnings holdings={holdings} />
          <div className="grid gap-4 lg:grid-cols-5">
            <div className="lg:col-span-3"><HomeWealthLine history={history} loading={reportsLoading} /></div>
            <div className="lg:col-span-2"><HomeAllocationDonut holdings={holdings} /></div>
          </div>
          <div className="grid gap-4 lg:grid-cols-5">
            <div className="lg:col-span-3"><HomeMoversTable holdings={holdings} /></div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 lg:col-span-2">
              <HomeAdvice holdings={holdings} loading={loading} />
            </div>
          </div>
        </main>
      </div>
    </div>
  );
}
