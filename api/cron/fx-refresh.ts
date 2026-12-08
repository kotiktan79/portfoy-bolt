import type { VercelRequest, VercelResponse } from '@vercel/node';
import { requireCronAuth } from '../lib/auth.js';
import { getServiceSupabase } from '../lib/serviceSupabase.js';
import { refreshFxRates } from '../lib/fxRefresh.js';

// Gün içi kur tazeleme (EURO/USD kur satırları + exchange_rates). Ayrıntı: api/lib/fxRefresh.ts.
export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (requireCronAuth(req, res)) return;
  const log: string[] = [];
  try {
    const results = await refreshFxRates(getServiceSupabase(), log);
    return res.status(200).json({ success: true, results, log });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return res.status(500).json({ success: false, error: msg, log });
  }
}
