import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { useHomeReports } from './useHomeReports';
const state = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));
vi.mock('../../lib/supabase', async () => {
  const { fakeReadClient } = await import('../../test/helpers/salaryFixture');
  return { supabase: { from: (table: string) => { const q = fakeReadClient({ daily_reports: state.rows }).from(table); q.single = q.maybeSingle; return q; } } };
});
afterEach(() => { cleanup(); vi.useRealTimers(); });
it('daily_reports grafiği 1000 satırda kesilmez; son resmi rapor ve aylık değer aynı kaynaktan gelir; yazma yok', async () => {
  vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date('2028-01-11T10:00:00Z'));
  state.rows = Array.from({ length: 1201 }, (_, i) => ({ report_date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10), wealth_eur: i, pnl_eur_mtd: 1234.56, ai_model: 'off' }));
  state.rows.push({ report_date: '2028-01-10', wealth_eur: 100000, pnl_eur_mtd: 321.45, ai_model: 'off' });
  state.rows.push({ report_date: '2028-01-11', wealth_eur: null, pnl_eur_mtd: null, ai_model: null });
  function Harness() { const r = useHomeReports(); return <output>{r.data ? `${r.data.history.length}|${r.data.latest?.report_date}|${r.data.latest?.pnl_eur_mtd}` : r.error || 'yükleniyor'}</output>; }
  render(<Harness />);
  expect(await screen.findByText('1202|2028-01-10|321.45')).toBeInTheDocument();
});
