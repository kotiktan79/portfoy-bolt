export type AppNavItem = {
  id: string;
  path: string;
  label: string;
};

/** Mobil alt çubuk: en fazla 5 sekme. Sonuncusu Daha fazla. */
export const MOBILE_PRIMARY_NAV: AppNavItem[] = [
  { id: 'home', path: '/', label: 'Ana' },
  { id: 'holdings', path: '/holdings', label: 'Pozisyonlar' },
  { id: 'performance', path: '/performance', label: 'Performans' },
  { id: 'allocation', path: '/allocation', label: 'Dağılım' },
];

export const MORE_NAV: AppNavItem[] = [
  { id: 'plan', path: '/holdings', label: 'Plan' },
  { id: 'report', path: '/daily-report', label: 'Rapor' },
  { id: 'projection', path: '/projection', label: 'Hedef' },
  { id: 'olcu', path: '/olcu', label: 'Ölçü' },
  { id: 'ev', path: '/romanya-ev', label: 'Ev' },
  { id: 'research', path: '/research', label: 'Araştırma' },
  { id: 'ai', path: '/ai-advisor', label: 'AI Danışman' },
  { id: 'live', path: '/live', label: 'Canlı' },
];

export const DESKTOP_NAV: AppNavItem[] = [
  ...MOBILE_PRIMARY_NAV,
  { id: 'report', path: '/daily-report', label: 'Rapor' },
  { id: 'projection', path: '/projection', label: 'Hedef' },
  { id: 'olcu', path: '/olcu', label: 'Ölçü' },
  { id: 'ev', path: '/romanya-ev', label: 'Ev' },
  { id: 'research', path: '/research', label: 'Araştırma' },
  { id: 'ai', path: '/ai-advisor', label: 'AI Danışman' },
  { id: 'live', path: '/live', label: 'Canlı' },
];

export const PATH_TO_NAV_ID: Record<string, string> = {
  '/': 'home',
  '/holdings': 'holdings',
  '/performance': 'performance',
  '/allocation': 'allocation',
  '/daily-report': 'report',
  '/projection': 'projection',
  '/olcu': 'olcu',
  '/romanya-ev': 'ev',
  '/research': 'research',
  '/ai-advisor': 'ai',
  '/live': 'live',
};

export function navIdForPath(pathname: string): string {
  return PATH_TO_NAV_ID[pathname] || 'home';
}

export function isMorePath(pathname: string): boolean {
  const id = navIdForPath(pathname);
  return MORE_NAV.some((item) => item.id === id && item.id !== 'plan');
}
