import { useMemo } from 'react';
import { Cell, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Holding } from '../../lib/supabase';
import { policySnapshot } from '../../lib/policyAllocation';
import { allocationClassVisible } from '../../config/portfolioPolicy';
import { assetColor } from '../../lib/chartTheme';
import { getLiveEurGain } from '../../services/eurPnlService';
import { useSilentRefresh } from '../../hooks/useSilentRefresh';
import { homeEUR, homeDate } from './HomeBalance';
import type { HomeWealthPoint } from './useHomeReports';
import { dayInTZ } from '../../lib/eurPnl';

export function HomeWealthLine({ history, loading }: { history: HomeWealthPoint[]; loading?: boolean }) {
  const today = dayInTZ(new Date());
  const start = new Date(`${today}T12:00:00Z`);
  start.setUTCDate(start.getUTCDate() - 90);
  const from = start.toISOString().slice(0, 10);
  const points = history.filter(p => p.report_date >= from && p.report_date <= today && p.wealth_eur != null && Number.isFinite(Number(p.wealth_eur)));
  return (
    <section aria-label="Portföy değeri grafiği" className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-slate-800">Portföy değeri</h2>
        <p className="text-xs text-slate-500">Euro · resmi kapanışlar · 3A</p>
      </div>
      <div className="h-52 sm:h-64">
        {!points.length ? (
          <p className="flex h-full items-center justify-center text-sm text-slate-500">{loading ? 'Grafik yükleniyor…' : 'Bu dönemde resmi kapanış yok.'}</p>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={points} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <XAxis dataKey="report_date" axisLine={false} tickLine={false} minTickGap={36} tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={day => new Date(`${day}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} />
              <YAxis domain={['auto', 'auto']} axisLine={false} tickLine={false} width={58} tick={{ fontSize: 11, fill: '#64748b' }} tickFormatter={value => homeEUR(Number(value))} />
              <Tooltip formatter={(value: number) => [homeEUR(Number(value)), 'Portföy değeri']} labelFormatter={day => homeDate(String(day))} contentStyle={{ background: '#fff', border: '1px solid #e2e8f0', borderRadius: 12, fontSize: 12 }} />
              <Line dataKey="wealth_eur" type="linear" stroke="#2563eb" strokeWidth={2} dot={points.length === 1} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

export function HomeAllocationDonut({ holdings }: { holdings: Holding[] }) {
  const snap = useMemo(() => policySnapshot(holdings), [holdings]);
  const rows = snap.rows.filter(r => allocationClassVisible(r.targetPct, r.valueEUR));
  return (
    <section aria-label="Dağılım ve hedefler" className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-slate-800">Dağılım ve hedefler</h2>
      <div className="mt-2 grid items-center gap-3 sm:grid-cols-[11rem_1fr]">
        <div className="mx-auto h-40 w-40">
          {rows.length ? (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={rows} dataKey="currentPct" nameKey="label" innerRadius={42} outerRadius={68} paddingAngle={2} isAnimationActive={false}>
                  {rows.map(row => <Cell key={row.key} fill={assetColor(row.key, false)} />)}
                </Pie>
                <Tooltip formatter={(value: number) => [`%${Number(value).toFixed(1).replace('.', ',')}`, 'Pay']} />
              </PieChart>
            </ResponsiveContainer>
          ) : <p className="flex h-full items-center justify-center text-sm text-slate-500">Dağılım yok</p>}
        </div>
        <ul className="space-y-2 text-sm">
          {rows.map(row => (
            <li key={row.key} className="flex items-center justify-between gap-3">
              <span className="flex items-center gap-2 text-slate-700">
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: assetColor(row.key, false) }} />
                {row.label}
              </span>
              <span className="whitespace-nowrap tabular-nums text-slate-600">
                %{row.currentPct.toFixed(1).replace('.', ',')} <span className="text-slate-400">/ hedef %{row.targetPct}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function HomeMoversTable({ holdings }: { holdings: Holding[] }) {
  const live = useSilentRefresh(() => getLiveEurGain(holdings), holdings.length > 0);
  const movers = [...(live.data?.movers || [])]
    .filter(m => m.eurDelta != null)
    .sort((a, b) => Math.abs(b.eurDelta || 0) - Math.abs(a.eurDelta || 0))
    .slice(0, 6);
  return (
    <section aria-label="Günün hareketleri" className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <h2 className="text-sm font-semibold text-slate-800">Günün hareketleri</h2>
      {!movers.length ? (
        <p className="mt-4 text-sm text-slate-500">{live.loading ? 'Hareketler yükleniyor…' : 'Bugün gösterilecek hareket yok.'}</p>
      ) : (
        <table className="mt-3 w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              <th className="pb-2 font-medium">Varlık</th>
              <th className="pb-2 text-right font-medium">Fiyat</th>
              <th className="pb-2 text-right font-medium">Euro</th>
            </tr>
          </thead>
          <tbody>
            {movers.map(m => (
              <tr key={m.symbol} className="border-t border-slate-100">
                <td className="py-2.5 font-medium text-slate-800">{m.symbol}</td>
                <td className={`py-2.5 text-right tabular-nums ${(m.pricePct ?? 0) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                  {m.pricePct == null ? '—' : `${m.pricePct >= 0 ? '+' : '−'}%${Math.abs(m.pricePct).toFixed(2).replace('.', ',')}`}
                </td>
                <td className={`py-2.5 text-right tabular-nums ${(m.eurDelta ?? 0) >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
                  {m.eurDelta == null ? '—' : `${m.eurDelta >= 0 ? '+' : '−'}€${Math.abs(m.eurDelta).toLocaleString('tr-TR', { maximumFractionDigits: 0 })}`}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
