// Gün içi kur tazeleme — 2026-12-08
//
// Sorun: EURO/USD kur satırları (holdings, asset_type='currency') yalnız 18:00 UTC
// snapshot'ında ve uygulama açıkken tarayıcıdan yazılıyordu. open.er-api günde bir kez
// (≈00:00 UTC) yenilendiği ve kur koruması gün içi yedeği reddettiği için 7 Aralık
// kapanışı bir önceki günün kuruyla (55.1737) yazıldı; euro hareketi 8 Aralık'ta
// −€556 "Kur etkisi" olarak göründü.
//
// Bu modül yalnız kur satırlarını tazeler: holdings'teki EURO/USD current_price ve
// exchange_rates'e EUR/USD→TRY satırı. Snapshot, price_history, daily_reports, maaş
// ve kâr tanımına dokunmaz. Karar mevcut resolveTryRate / fxStaleGuard'dan gelir.

import type { SupabaseClient } from '@supabase/supabase-js';
import { resolveTryRate } from './fxQuote.js';
import { priceWriteGuard } from '../../src/lib/priceGuard.js';
import type { FxSample } from './fxStaleGuard.js';

export const FX_REFRESH_CCYS = ['EUR', 'USD'] as const;
export type FxRefreshCcy = typeof FX_REFRESH_CCYS[number];

const HOLDING_SYMBOLS: Record<FxRefreshCcy, string[]> = {
  EUR: ['EURO', 'EUR'],
  USD: ['USD'],
};

export interface FxHoldingRow { id: string | number; symbol: string; current_price: number | string | null }

export interface FxWritePlan {
  write: boolean;
  reason: string;
}

/** SAF: kur satırına yazılır mı? Kur > 1 (EUR/USD koruması) ve %5 sapma bandı (priceGuard). */
export function planFxHoldingWrite(oldPrice: number, newRate: number | null): FxWritePlan {
  if (newRate == null || !Number.isFinite(newRate) || !(newRate > 1)) {
    return { write: false, reason: 'kur yok veya ≤ 1' };
  }
  const guard = priceWriteGuard('currency', oldPrice, newRate);
  if (guard.blocked) {
    return { write: false, reason: `bant dışı %${(100 * (guard.deviation ?? 0)).toFixed(1)} (bant %${(100 * (guard.band ?? 0)).toFixed(0)})` };
  }
  if (oldPrice > 0 && Math.abs(newRate - oldPrice) < 0.0000005) {
    return { write: false, reason: 'aynı kur' };
  }
  return { write: true, reason: 'ok' };
}

async function loadRecentTry(supabase: SupabaseClient, currency: string): Promise<FxSample[]> {
  try {
    const { data, error } = await supabase
      .from('exchange_rates')
      .select('rate, recorded_at')
      .eq('from_currency', currency)
      .eq('to_currency', 'TRY')
      .order('recorded_at', { ascending: false })
      .limit(12);
    if (error || !data) return [];
    return data.map(r => ({ rate: Number(r.rate), recordedAt: String(r.recorded_at) }));
  } catch {
    return [];
  }
}

export interface FxRefreshResult {
  currency: FxRefreshCcy;
  rate: number | null;
  decision: string | null;
  holdings: Array<{ symbol: string; from: number; to: number | null; written: boolean; reason: string }>;
  exchangeRateWritten: boolean;
}

export async function refreshFxRates(supabase: SupabaseClient, log: string[]): Promise<FxRefreshResult[]> {
  const out: FxRefreshResult[] = [];
  for (const ccy of FX_REFRESH_CCYS) {
    const decision = await resolveTryRate(ccy, await loadRecentTry(supabase, ccy));
    const rate = decision.rate != null && Number.isFinite(decision.rate) && decision.rate > 1 ? decision.rate : null;
    const res: FxRefreshResult = {
      currency: ccy,
      rate,
      decision: decision.log,
      holdings: [],
      exchangeRateWritten: false,
    };
    if (decision.log) log.push(decision.log);
    if (rate == null) {
      log.push(`${ccy}/TRY: kur alınamadı — eski fiyat korundu`);
      out.push(res);
      continue;
    }

    const { data: rows, error } = await supabase
      .from('holdings')
      .select('id, symbol, current_price')
      .eq('asset_type', 'currency')
      .in('symbol', HOLDING_SYMBOLS[ccy]);
    if (error) log.push(`${ccy}: kur satırları okunamadı: ${error.message}`);

    for (const h of (rows ?? []) as FxHoldingRow[]) {
      const old = Number(h.current_price) || 0;
      const plan = planFxHoldingWrite(old, rate);
      let written = false;
      if (plan.write) {
        const { error: upErr } = await supabase
          .from('holdings')
          .update({ current_price: rate, updated_at: new Date().toISOString() })
          .eq('id', h.id);
        written = !upErr;
        if (upErr) log.push(`${h.symbol}: yazılamadı: ${upErr.message}`);
      }
      res.holdings.push({ symbol: h.symbol, from: old, to: rate, written, reason: written ? 'yazıldı' : plan.reason });
      log.push(`${h.symbol}: ${old.toFixed(4)} → ${rate.toFixed(4)} (${written ? 'yazıldı' : plan.reason})`);
    }

    // Kur serisi: snapshot ile aynı biçim, source 'api' (euro motoru api/ecb okur).
    const { error: insErr } = await supabase.from('exchange_rates').insert([{
      from_currency: ccy,
      to_currency: 'TRY',
      rate,
      recorded_at: new Date().toISOString(),
      source: 'api',
    }]);
    res.exchangeRateWritten = !insErr;
    if (insErr) log.push(`${ccy}: exchange_rates yazılamadı: ${insErr.message}`);
    out.push(res);
  }
  return out;
}
