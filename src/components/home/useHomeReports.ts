import { useSilentRefresh } from '../../hooks/useSilentRefresh';
import { getLatestReport, type DailyReport } from '../../services/reportService';
import { fetchAll } from '../../services/eurPnlService';
import { supabase } from '../../lib/supabase';
import { dayInTZ } from '../../lib/eurPnl';

export type HomeWealthPoint = Pick<DailyReport, 'report_date' | 'wealth_eur'>;

/** Ana sayfa görünümü için salt okuma; resmi değerler yeniden hesaplanmaz. */
export function useHomeReports() {
  return useSilentRefresh(async () => {
    const [latest, history] = await Promise.all([
      getLatestReport(),
      fetchAll<HomeWealthPoint>('home-reports', () => supabase.from('daily_reports')
        .select('report_date,wealth_eur').not('ai_model', 'is', null).not('wealth_eur', 'is', null)
        .lte('report_date', dayInTZ(new Date())).order('report_date', { ascending: true })),
    ]);
    return { latest, history };
  });
}
