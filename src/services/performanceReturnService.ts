// Dönem ve kuruluştan bugüne getiri — para ağırlıklı, EUR motorunun dış akışıyla.
// Snapshot total_deposits okunmaz. Maaş cetvelinin kâr rakamına dokunmaz.
import { getEurDaily } from './eurPnlService';
import {
  externalFlowsFromEurDaily,
  modifiedDietz,
  type ExternalFlow,
  type MwrResult,
} from '../lib/moneyWeightedReturn';
import { RELIABLE_FROM } from '../lib/eurPnl';

export type { ExternalFlow, MwrResult };

let cache: { ts: number; flows: ExternalFlow[]; unpriced: number } | null = null;
const TTL = 5 * 60 * 1000;

export async function getExternalFlows(): Promise<{ flows: ExternalFlow[]; unpriced: number }> {
  if (cache && Date.now() - cache.ts < TTL) return { flows: cache.flows, unpriced: cache.unpriced };
  const daily = await getEurDaily();
  const flows = externalFlowsFromEurDaily(daily);
  cache = { ts: Date.now(), flows, unpriced: 0 };
  return { flows, unpriced: 0 };
}

export function invalidateExternalFlowCache() { cache = null; }

export interface PerformanceReturns {
  period: MwrResult | null;
  inception: MwrResult | null;
  unpriced: number;
}

/** Seçilen pencere ve kuruluştan (güvenilir serinin ilk günü) bugüne Modified Dietz. */
export async function getPerformanceReturns(periodStart: string | null, periodEnd: string | null): Promise<PerformanceReturns> {
  const [{ flows, unpriced }, daily] = await Promise.all([getExternalFlows(), getEurDaily()]);
  if (daily.length < 2) return { period: null, inception: null, unpriced };
  const first = daily[0];
  const last = daily[daily.length - 1];
  const inception = modifiedDietz({
    beginDate: first.date,
    endDate: last.date,
    beginValueEUR: first.wealthEUR,
    endValueEUR: last.wealthEUR,
    flows,
  });
  const start = periodStart && periodStart >= (first.date || RELIABLE_FROM) ? periodStart : first.date;
  const begin = daily.find(d => d.date >= start) || first;
  const end = periodEnd ? [...daily].reverse().find(d => d.date <= periodEnd) || last : last;
  const period = begin.date === end.date ? null : modifiedDietz({
    beginDate: begin.date,
    endDate: end.date,
    beginValueEUR: begin.wealthEUR,
    endValueEUR: end.wealthEUR,
    flows,
  });
  return { period, inception, unpriced };
}
