import { useState } from 'react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { dayInTZ } from '../../lib/eurPnl';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Button } from './ui/button';
import { homeEUR, homeDate } from './HomeBalance';
import type { HomeWealthPoint } from './useHomeReports';

const ranges = ['1A', '3A', '1Y', 'Tümü'] as const;
export function HomeWealthChart({ history, loading, error, isDark = false }: { history: HomeWealthPoint[]; loading?: boolean; error?: string | null; isDark?: boolean }) {
  const [range, setRange] = useState<typeof ranges[number]>('3A');
  const today = dayInTZ(new Date());
  const start = new Date(`${today}T12:00:00Z`);
  if (range !== 'Tümü') start.setUTCDate(start.getUTCDate() - ({ '1A': 30, '3A': 90, '1Y': 365 }[range]));
  const from = range === 'Tümü' ? '' : start.toISOString().slice(0, 10);
  const points = history.filter(p => p.report_date >= from && p.report_date <= today && p.wealth_eur != null && Number.isFinite(Number(p.wealth_eur)));
  return <Card>
    <CardHeader className="gap-4 p-5 sm:flex-row sm:items-start sm:justify-between sm:space-y-0 sm:p-6">
      <div><CardTitle className="text-base">Portföy değeri</CardTitle><CardDescription className="mt-1 text-xs">Euro · resmi kapanışlar · kasa hariç</CardDescription></div>
      <div role="group" aria-label="Grafik dönemi" className="flex rounded-lg bg-slate-100 p-1 dark:bg-slate-800">
        {ranges.map(item => <Button key={item} type="button" size="sm" variant="ghost" aria-pressed={range === item} onClick={() => setRange(item)} className={`min-w-12 rounded-md ${range === item ? 'bg-white shadow-sm dark:bg-slate-700' : 'text-slate-500 dark:text-slate-400'}`}>{item}</Button>)}
      </div>
    </CardHeader>
    <CardContent className="px-2 pb-5 sm:px-5">
      <div role="img" aria-label={`Portföy değeri euro grafiği, ${range}, ${points.length} resmi kapanış`} className="h-60 sm:h-72">
        {!points.length ? <div className="flex h-full items-center justify-center px-5 text-center text-sm text-slate-500">{loading ? 'Grafik yükleniyor…' : error ? 'Grafik okunamadı.' : 'Bu dönemde resmi kapanış yok.'}</div> : <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={isDark ? '#1e293b' : '#f1f5f9'} />
            <XAxis dataKey="report_date" axisLine={false} tickLine={false} minTickGap={45} tick={{ fontSize: 11, fill: isDark ? '#94a3b8' : '#64748b' }} tickFormatter={day => new Date(`${day}T12:00:00Z`).toLocaleDateString('tr-TR', { day: 'numeric', month: 'short' })} />
            <YAxis domain={['auto', 'auto']} axisLine={false} tickLine={false} width={62} tick={{ fontSize: 11, fill: isDark ? '#94a3b8' : '#64748b' }} tickFormatter={value => homeEUR(Number(value))} />
            <Tooltip formatter={(value: number) => [homeEUR(Number(value)), 'Portföy değeri']} labelFormatter={day => homeDate(String(day))} contentStyle={{ background: isDark ? '#0f172a' : '#fff', border: `1px solid ${isDark ? '#334155' : '#e2e8f0'}`, borderRadius: 12, fontSize: 12, color: isDark ? '#f8fafc' : '#0f172a' }} />
            <Line dataKey="wealth_eur" name="Portföy değeri" type="linear" stroke={isDark ? '#34d399' : '#059669'} strokeWidth={2} dot={points.length === 1} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>}
      </div>
      <p className="px-3 pt-3 text-[11px] text-slate-500 dark:text-slate-400">Para giriş ve çıkışları değeri değiştirir. Bu grafik kârı göstermez.</p>
    </CardContent>
  </Card>;
}
