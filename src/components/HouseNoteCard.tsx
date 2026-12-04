import { HOUSE_NOTE } from '../config/portfolioPolicy';

const tl = (n: number) => `${n.toLocaleString('tr-TR')} TL`;

export function HouseNoteCard() {
  return <section aria-label="Türkiye evi" className="rounded-xl border border-slate-200 dark:border-gray-700 bg-slate-50 dark:bg-gray-800/50 p-4">
    <h2 className="text-sm font-semibold text-slate-800 dark:text-gray-100">Türkiye evi</h2>
    <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-2 text-sm text-slate-700 dark:text-gray-200">
      <div><dt className="text-xs text-slate-500 dark:text-gray-400">Maliyet</dt><dd>{tl(HOUSE_NOTE.costTRY)}</dd></div>
      <div><dt className="text-xs text-slate-500 dark:text-gray-400">Değer (sahibinin beyanı)</dt><dd>{tl(HOUSE_NOTE.valueTRY)}</dd></div>
      <div><dt className="text-xs text-slate-500 dark:text-gray-400">Ödeme tarihi</dt><dd>{new Date(`${HOUSE_NOTE.paidOn}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}</dd></div>
    </dl>
    <p className="mt-2 text-xs text-slate-600 dark:text-gray-300">Portföy dışı. Toplama, kâra, maaşa ve dağılıma dahil değil.</p>
  </section>;
}
