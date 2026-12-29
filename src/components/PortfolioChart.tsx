import { useEffect, useMemo, useState } from 'react';
import { LineChart, Line, AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend, Brush } from 'recharts';
import { format } from 'date-fns';
import { PortfolioSnapshot } from '../services/analyticsService';
import { Activity, TrendingUp, BarChart3 } from 'lucide-react';
import { useDarkMode } from '../hooks/useDarkMode';
import { chartChrome, fmtAxisTRY, fmtTRY0, fmtAxisEUR, fmtEUR0, paddedDomain, downsampleChartPoints, niceTicks, fmtNiceAxis } from '../lib/chartTheme';

const NARROW_CHART_PX = 640;
const NARROW_BAR_POINTS = 8;

function useNarrowChart() {
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && window.innerWidth < NARROW_CHART_PX);
  useEffect(() => {
    const onResize = () => setNarrow(window.innerWidth < NARROW_CHART_PX);
    onResize();
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return narrow;
}

interface PortfolioChartProps {
  data: PortfolioSnapshot[];
  type?: 'line' | 'area' | 'bar';
  showControls?: boolean;
  /** 'EUR': değer = motorun euro serveti, 'yatırım' = servet − birikmiş kâr (yatırılan para); TL kur şişmesi yok */
  unit?: 'TRY' | 'EUR';
}

export function PortfolioChart({ data, type: initialType = 'area', showControls = true, unit = 'TRY' }: PortfolioChartProps) {
  const fmt0 = unit === 'EUR' ? fmtEUR0 : fmtTRY0;
  const fmtAxis = unit === 'EUR' ? fmtAxisEUR : fmtAxisTRY;
  const valueLabel = unit === 'EUR' ? 'Servet (€)' : 'Portföy Değeri';
  const investLabel = unit === 'EUR' ? 'Yatırılan para (€)' : 'Yatırım';
  const [chartType, setChartType] = useState<'line' | 'area' | 'bar'>(initialType);
  // Kapalı başlar: K/Z serisi (≈₺1,3M) değer serisiyle (≈₺7M+) aynı eksende
  // trendi eziyor; isteyen aç/kapa yapabilir.
  const [showPnL, setShowPnL] = useState(false);
  const { isDark } = useDarkMode();
  const chrome = chartChrome(isDark);
  const narrow = useNarrowChart();
  const axisTick = { fontSize: 12, fill: chrome.axis };
  const brushProps = {
    dataKey: 'date', height: 22, stroke: chrome.neutralLine,
    fill: 'transparent', travellerWidth: 8,
    tickFormatter: () => '',
  } as const;

  const chartData = data
    .filter((snapshot) => snapshot.date && snapshot.total_value != null && Number.isFinite(Number(snapshot.total_value)))
    .map((snapshot) => {
      try {
        return {
          date: format(new Date(snapshot.date), 'dd MMM'),
          value: Number(snapshot.total_value) || 0,
          investment: Number(snapshot.total_investment) || 0,
          pnl: Number(snapshot.total_pnl) || 0,
        };
      } catch (error) {
        console.error('Error formatting date:', snapshot.date, error);
        return null;
      }
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const barData = useMemo(
    () => (narrow ? downsampleChartPoints(chartData, NARROW_BAR_POINTS) : chartData),
    [chartData, narrow],
  );
  const pnlTicks = useMemo(() => {
    const values = (chartType === 'bar' ? barData : chartData).map((d) => d.pnl);
    if (!values.length) return [0];
    return niceTicks(Math.min(0, ...values), Math.max(0, ...values), narrow ? 4 : 5);
  }, [barData, chartData, chartType, narrow]);
  const pnlTickFormatter = (n: number) => fmtNiceAxis(n, unit, pnlTicks);
  const pnlDomain: [number, number] = [pnlTicks[0] ?? 0, pnlTicks[pnlTicks.length - 1] ?? 0];

  interface TooltipItem { dataKey?: string | number; value?: number; payload: { date: string; pnl?: number } }
  const CustomTooltip = ({ active, payload }: { active?: boolean; payload?: TooltipItem[] }) => {
    if (active && payload && payload.length) {
      const valueData = payload.find((p) => p.dataKey === 'value');
      const investmentData = payload.find((p) => p.dataKey === 'investment');

      if (!valueData || !investmentData) return null;

      // Snapshot'ın total_pnl'ini DOĞRUDAN kullan (kâr-bazlı tek kaynak).
      // value − investment ile recompute snapshot'taki resmi total_pnl ile uyuşmayabilir
      // (örn. total_investment NULL veya geçici 0 ise tüm değer fake kâr gibi görünür).
      const pnl = Number(payload[0].payload.pnl) || 0;

      return (
        <div className="bg-white dark:bg-gray-800 p-4 rounded-lg shadow-lg border border-slate-200 dark:border-gray-700">
          <p className="text-sm font-semibold text-slate-700 dark:text-gray-200 mb-2">{payload[0].payload.date}</p>
          <div className="space-y-1">
            <p className="text-sm text-slate-600 dark:text-gray-400">
              {valueLabel}: <span className="font-bold tabular-nums text-slate-900 dark:text-gray-100">{fmt0(valueData.value ?? 0)}</span>
            </p>
            <p className="text-sm text-slate-600 dark:text-gray-400">
              {investLabel}: <span className="font-bold tabular-nums text-slate-900 dark:text-gray-100">{fmt0(investmentData.value ?? 0)}</span>
            </p>
            <p className="text-sm text-slate-600 dark:text-gray-400">
              K/Z: <span className={`font-bold tabular-nums ${pnl >= 0 ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
                {pnl >= 0 ? '+' : ''}{fmt0(pnl)}
              </span>
            </p>
          </div>
        </div>
      );
    }
    return null;
  };

  const renderChart = () => {
    if (chartType === 'bar') {
      return (
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={barData}
            barGap={narrow ? 1 : 2}
            barCategoryGap={narrow ? '12%' : '10%'}
            maxBarSize={narrow ? 18 : undefined}
          >
            <CartesianGrid vertical={false} stroke={chrome.grid} />
            <XAxis dataKey="date" tick={axisTick} axisLine={false} tickLine={false} interval="preserveStartEnd" minTickGap={narrow ? 28 : 24} />
            <YAxis yAxisId="value" tick={axisTick} axisLine={false} tickLine={false} tickFormatter={fmtAxis} width={narrow ? 52 : 64} domain={paddedDomain} />
            {showPnL && (
              <YAxis
                yAxisId="pnl"
                orientation="right"
                tick={axisTick}
                axisLine={false}
                tickLine={false}
                tickFormatter={pnlTickFormatter}
                ticks={pnlTicks}
                domain={pnlDomain}
                width={narrow ? 52 : 64}
              />
            )}
            <Tooltip content={<CustomTooltip />} />
            <Legend verticalAlign="top" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
            <Bar yAxisId="value" dataKey="value" fill="#6366f1" name={valueLabel} radius={[4, 4, 0, 0]} />
            <Bar yAxisId="value" dataKey="investment" fill={chrome.neutralLine} name={investLabel} radius={[4, 4, 0, 0]} />
            {showPnL && (
              <Bar
                yAxisId="pnl"
                dataKey="pnl"
                fill={chrome.positive}
                fillOpacity={1}
                stroke={chrome.positive}
                strokeWidth={narrow ? 1 : 0}
                name="Kar/Zarar"
                radius={[4, 4, 0, 0]}
                maxBarSize={narrow ? 18 : undefined}
              />
            )}
            <Brush {...brushProps} />
          </BarChart>
        </ResponsiveContainer>
      );
    }

    if (chartType === 'area') {
    return (
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={chartData}>
          <defs>
            <linearGradient id="colorValue" x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor="#6366f1" stopOpacity={0.25}/>
              <stop offset="95%" stopColor="#6366f1" stopOpacity={0}/>
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={chrome.grid} />
          <XAxis dataKey="date" tick={axisTick} axisLine={false} tickLine={false} />
          <YAxis tick={axisTick} axisLine={false} tickLine={false} tickFormatter={fmtAxis} width={64} domain={showPnL ? undefined : paddedDomain} />
          <Tooltip content={<CustomTooltip />} />
          <Legend verticalAlign="top" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
          <Area
            type="monotone"
            dataKey="value"
            stroke="#6366f1"
            strokeWidth={2}
            fillOpacity={1}
            fill="url(#colorValue)"
            name={valueLabel}
            dot={false}
            activeDot={{ r: 5, strokeWidth: 2 }}
          />
          <Area
            type="monotone"
            dataKey="investment"
            stroke={chrome.neutralLine}
            strokeWidth={1.5}
            strokeDasharray="5 4"
            fill="none"
            name={investLabel}
            dot={false}
            activeDot={{ r: 4 }}
          />
          {showPnL && (
            <Area
              type="monotone"
              dataKey="pnl"
              stroke={chrome.positive}
              strokeWidth={2}
              fill="none"
              name="Kar/Zarar"
              dot={false}
              activeDot={{ r: 4 }}
            />
          )}
          <Brush {...brushProps} />
        </AreaChart>
      </ResponsiveContainer>
    );
    }

    return (
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={chartData}>
          <CartesianGrid vertical={false} stroke={chrome.grid} />
          <XAxis dataKey="date" tick={axisTick} axisLine={false} tickLine={false} />
          <YAxis tick={axisTick} axisLine={false} tickLine={false} tickFormatter={fmtAxis} width={64} domain={showPnL ? undefined : paddedDomain} />
          <Tooltip content={<CustomTooltip />} />
          <Legend verticalAlign="top" wrapperStyle={{ fontSize: 12, paddingBottom: 8 }} />
          <Line
            type="monotone"
            dataKey="value"
            stroke="#6366f1"
            strokeWidth={2}
            dot={false}
            activeDot={{ r: 5, stroke: '#6366f1', strokeWidth: 2 }}
            name={valueLabel}
          />
          <Line
            type="monotone"
            dataKey="investment"
            stroke={chrome.neutralLine}
            strokeWidth={1.5}
            dot={false}
            activeDot={{ r: 4 }}
            name={investLabel}
            strokeDasharray="5 4"
          />
          {showPnL && (
            <Line
              type="monotone"
              dataKey="pnl"
              stroke={chrome.positive}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 4 }}
              name="Kar/Zarar"
            />
          )}
          <Brush {...brushProps} />
        </LineChart>
      </ResponsiveContainer>
    );
  };

  return (
    <div className="h-full flex flex-col gap-3 min-h-0">
      {showControls && (
        <div className="flex items-center justify-between flex-wrap gap-3 flex-shrink-0">
          <div className="inline-flex gap-0.5 bg-slate-100 dark:bg-gray-800 rounded-lg p-1">
            {([
              { key: 'area', label: 'Alan', Icon: Activity },
              { key: 'line', label: 'Çizgi', Icon: TrendingUp },
              { key: 'bar', label: 'Çubuk', Icon: BarChart3 },
            ] as const).map(({ key, label, Icon }) => (
              <button
                key={key}
                onClick={() => setChartType(key)}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                  chartType === key
                    ? 'bg-white dark:bg-gray-600 text-gray-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-gray-400 hover:text-slate-800 dark:hover:text-gray-200'
                }`}
              >
                <Icon size={15} />
                <span className="hidden sm:inline">{label}</span>
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showPnL}
              onChange={(e) => setShowPnL(e.target.checked)}
              className="w-4 h-4 text-brand-600 rounded focus:ring-2 focus:ring-brand-500"
            />
            <span className="text-sm font-medium text-slate-700 dark:text-gray-300">
              Kar/Zarar Göster
            </span>
          </label>
        </div>
      )}
      <div className="flex-1 min-h-0">
        {renderChart()}
      </div>
    </div>
  );
}
