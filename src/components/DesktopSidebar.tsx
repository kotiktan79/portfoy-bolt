import { NavLink } from 'react-router-dom';
import { LogOut } from 'lucide-react';
import { DESKTOP_NAV } from '../lib/appNav';
import { signOut } from './AuthGate';

export default function DesktopSidebar() {
  return (
    <aside className="fixed inset-y-0 left-0 z-40 hidden w-60 flex-col border-r border-zinc-200 bg-white px-4 py-6 dark:border-zinc-800 dark:bg-zinc-950 md:flex">
      <NavLink to="/" className="mb-8 flex items-center gap-3 px-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-zinc-950 text-sm font-semibold text-white dark:bg-white dark:text-zinc-950">T</span>
        <span className="text-base font-semibold tracking-tight text-zinc-950 dark:text-white">Tandor</span>
      </NavLink>
      <nav aria-label="Ana menü" className="flex flex-1 flex-col gap-1">
        {DESKTOP_NAV.map((item) => (
          <NavLink
            key={item.id}
            to={item.path}
            end={item.path === '/'}
            className={({ isActive }) =>
              `rounded-2xl px-3 py-2.5 text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-zinc-950 text-white dark:bg-white dark:text-zinc-950'
                  : 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-900'
              }`
            }
          >
            {item.label}
          </NavLink>
        ))}
      </nav>
      <button
        type="button"
        onClick={() => signOut()}
        className="mt-4 flex items-center gap-2 rounded-2xl px-3 py-2.5 text-sm font-medium text-zinc-500 hover:bg-zinc-100 dark:text-zinc-400 dark:hover:bg-zinc-900"
      >
        <LogOut size={16} aria-hidden="true" />
        Çıkış yap
      </button>
    </aside>
  );
}
