export function StaleBadge({ kind, priceDay }: { kind: 'price' | 'research'; priceDay?: string | null }) {
  const date = priceDay ? `${priceDay.slice(8, 10)}.${priceDay.slice(5, 7)}` : '';
  const text = kind === 'price' ? `Fiyat eski${date ? `: ${date}` : ''}` : 'Araştırma eski';
  return (
    <span className={`inline-flex items-center rounded px-1.5 py-0.5 ${kind === 'price' ? 'text-[11px] font-semibold whitespace-nowrap border border-amber-300 dark:border-amber-700' : 'text-[9px] font-bold uppercase tracking-wide'} bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300`}>
      {text}
    </span>
  );
}
