export type HomeStyle = 'a2' | 'b' | 'c';

export function readHomeStyle(search = typeof window === 'undefined' ? '' : window.location.search): HomeStyle {
  const fromQuery = new URLSearchParams(search).get('stil');
  if (fromQuery === 'a2' || fromQuery === 'b' || fromQuery === 'c') return fromQuery;
  const fromEnv = import.meta.env.VITE_HOME_STYLE;
  if (fromEnv === 'a2' || fromEnv === 'b' || fromEnv === 'c') return fromEnv;
  return 'c'; // light airy
}
