import { describe, expect, it } from 'vitest';
import { planFxHoldingWrite } from '../../../api/lib/fxRefresh';

describe('planFxHoldingWrite', () => {
  it('gün içi kur, küçük fark → yazılır', () => {
    expect(planFxHoldingWrite(55.173694, 55.4345).write).toBe(true);
  });
  it('kur yok → yazılmaz', () => {
    expect(planFxHoldingWrite(55.17, null).write).toBe(false);
  });
  it('kur ≤ 1 (bozuk) → yazılmaz', () => {
    expect(planFxHoldingWrite(55.17, 0.018).write).toBe(false);
  });
  it('%5 bant dışı → yazılmaz', () => {
    const p = planFxHoldingWrite(55.17, 60);
    expect(p.write).toBe(false);
    expect(p.reason).toMatch(/bant dışı/);
  });
  it('aynı kur → gereksiz yazma yok', () => {
    expect(planFxHoldingWrite(55.459319, 55.459319).write).toBe(false);
  });
});
