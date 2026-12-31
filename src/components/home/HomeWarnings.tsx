import { StalePriceSummary } from '../StalePriceSummary';
import { ManualPriceSummary } from '../ManualPriceWarning';
import type { Holding } from '../../lib/supabase';

/** Uyarı yoksa hiçbir şey çizilmez. */
export function HomeWarnings({ holdings }: { holdings: Holding[] }) {
  return (
    <div className="[&>p]:mx-0 [&>div]:m-0">
      <StalePriceSummary holdings={holdings} />
      <ManualPriceSummary holdings={holdings} />
    </div>
  );
}
