import { Outlet, useNavigate, useLocation } from 'react-router-dom';
import MobileBottomNav from './MobileBottomNav';
import DesktopSidebar from './DesktopSidebar';
import { PATH_TO_NAV_ID, navIdForPath } from '../lib/appNav';

const pageMap: Record<string, string> = {
  home: '/',
  holdings: '/holdings',
  ai: '/ai-advisor',
  allocation: '/allocation',
  performance: '/performance',
  report: '/daily-report',
  research: '/research',
  projection: '/projection',
  olcu: '/olcu',
  ev: '/romanya-ev',
  live: '/live',
  plan: '/holdings',
};

export default function Layout() {
  const navigate = useNavigate();
  const location = useLocation();
  const currentPage = PATH_TO_NAV_ID[location.pathname] ? navIdForPath(location.pathname) : 'home';

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-950 dark:bg-black dark:text-zinc-50">
      <DesktopSidebar />
      <div key={location.pathname} className="animate-page-enter md:pl-60">
        <Outlet />
      </div>
      <MobileBottomNav
        currentPage={currentPage}
        onNavigate={(page) => navigate(pageMap[page] || '/')}
      />
      <div className="h-24 safe-area-inset-bottom md:hidden" />
    </div>
  );
}
