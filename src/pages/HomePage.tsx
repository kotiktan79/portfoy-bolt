import { usePortfolio } from '../contexts/PortfolioContext';
import { useHomeReports } from '../components/home/useHomeReports';
import { HomeStyleViews } from '../components/home/HomeStyleViews';
import { readHomeStyle } from '../lib/homeStyle';
import '../components/home/home.css';

export default function HomePage() {
  const { holdings, totalCashValue, loading, refreshing, handleRefresh } = usePortfolio();
  const reports = useHomeReports();
  return (
    <HomeStyleViews
      style={readHomeStyle()}
      holdings={holdings}
      totalCashValue={totalCashValue}
      loading={loading}
      refreshing={refreshing}
      onRefresh={handleRefresh}
      report={reports.data?.latest}
      reportsLoading={reports.loading}
      history={reports.data?.history ?? []}
    />
  );
}
