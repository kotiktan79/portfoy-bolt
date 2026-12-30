import { useState } from 'react';
import {
  Home, Wallet, TrendingUp, PieChart, MoreHorizontal,
  FileText, Target, Scale, Hammer, Brain, Activity, Radio,
} from 'lucide-react';
import { MORE_NAV, MOBILE_PRIMARY_NAV, isMorePath } from '../lib/appNav';
import { signOut } from './AuthGate';
import { LogOut } from 'lucide-react';

interface MobileBottomNavProps {
  onNavigate: (page: string) => void;
  currentPage?: string;
}

const ICONS: Record<string, typeof Home> = {
  home: Home,
  holdings: Wallet,
  performance: TrendingUp,
  allocation: PieChart,
  plan: FileText,
  report: FileText,
  projection: Target,
  olcu: Scale,
  ev: Hammer,
  research: Brain,
  ai: Activity,
  live: Radio,
};

export default function MobileBottomNav({ onNavigate, currentPage = 'home' }: MobileBottomNavProps) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = isMorePath(
    currentPage === 'home' ? '/' :
    currentPage === 'holdings' ? '/holdings' :
    currentPage === 'performance' ? '/performance' :
    currentPage === 'allocation' ? '/allocation' :
    currentPage === 'report' ? '/daily-report' :
    currentPage === 'projection' ? '/projection' :
    currentPage === 'olcu' ? '/olcu' :
    currentPage === 'ev' ? '/romanya-ev' :
    currentPage === 'research' ? '/research' :
    currentPage === 'ai' ? '/ai-advisor' :
    currentPage === 'live' ? '/live' : '/',
  );

  const go = (id: string) => {
    setMoreOpen(false);
    onNavigate(id);
  };

  return (
    <>
      {moreOpen && (
        <div className="md:hidden fixed inset-0 z-50">
          <button type="button" aria-label="Menüyü kapat" className="absolute inset-0 bg-black/40" onClick={() => setMoreOpen(false)} />
          <div role="dialog" aria-label="Daha fazla" className="absolute inset-x-0 bottom-0 rounded-t-3xl bg-white px-4 pb-8 pt-3 shadow-2xl dark:bg-zinc-950">
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-zinc-300 dark:bg-zinc-700" />
            <p className="mb-3 px-1 text-sm font-medium text-zinc-500">Daha fazla</p>
            <div className="grid grid-cols-2 gap-2">
              {MORE_NAV.map((item) => {
                const Icon = ICONS[item.id] || MoreHorizontal;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => go(item.id)}
                    className="flex min-h-14 items-center gap-3 rounded-2xl bg-zinc-50 px-4 text-left text-sm font-medium text-zinc-800 dark:bg-zinc-900 dark:text-zinc-100"
                  >
                    <Icon size={18} aria-hidden="true" />
                    {item.label}
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => signOut()}
              className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl text-sm font-medium text-zinc-500"
            >
              <LogOut size={16} aria-hidden="true" />
              Çıkış yap
            </button>
          </div>
        </div>
      )}
      <nav aria-label="Alt menü" className="md:hidden fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg dark:border-zinc-800 dark:bg-zinc-950/95">
        <div className="grid grid-cols-5 px-1 pt-1.5 pb-1">
          {MOBILE_PRIMARY_NAV.map((item) => {
            const Icon = ICONS[item.id] || Home;
            const isActive = currentPage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => go(item.id)}
                className={`flex min-h-[52px] flex-col items-center justify-center rounded-2xl px-1 ${
                  isActive ? 'text-zinc-950 dark:text-white' : 'text-zinc-400 dark:text-zinc-500'
                }`}
              >
                <Icon className="mb-0.5 h-5 w-5" strokeWidth={isActive ? 2.4 : 2} />
                <span className={`text-[10px] leading-tight ${isActive ? 'font-semibold' : 'font-medium'}`}>{item.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-label="Daha fazla"
            className={`flex min-h-[52px] flex-col items-center justify-center rounded-2xl px-1 ${
              moreActive || moreOpen ? 'text-zinc-950 dark:text-white' : 'text-zinc-400 dark:text-zinc-500'
            }`}
          >
            <MoreHorizontal className="mb-0.5 h-5 w-5" strokeWidth={moreActive || moreOpen ? 2.4 : 2} />
            <span className={`text-[10px] leading-tight ${moreActive || moreOpen ? 'font-semibold' : 'font-medium'}`}>Daha fazla</span>
          </button>
        </div>
      </nav>
    </>
  );
}
