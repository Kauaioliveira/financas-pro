import { describe, expect, it } from 'vitest';
import type { CardInvoice, CardPurchase, ExpenseBreakdownItem } from '../types';
import { adjustmentEntries, createExpenseBreakdown, purchaseEntries } from './breakdown';
import { buildBudgetReport } from './budget';
import { buildCategoryHistory, defaultMonth, mergeCategoryItems } from './projection';

const purchase = (category: string, amount: number, refund?: true) =>
  ({ category, amount, description: `${category} ${amount}`, refund }) as CardPurchase;

describe('createExpenseBreakdown', () => {
  it('desconta o estorno e fecha com o total oficial da fatura', () => {
    const invoice = { adjustment: 12.5 } as CardInvoice;
    const result = createExpenseBreakdown([
      ...purchaseEntries([purchase('Mercado', 100), purchase('Mercado', -40, true)], 'Cartão'),
      ...adjustmentEntries([invoice, {} as CardInvoice], 'Cartão'),
    ]);
    expect(result.total).toBe(72.5);
    expect(result.byCategory).toMatchObject([
      { label: 'Mercado', amount: 60 },
      { label: 'Ajustes da fatura', amount: 12.5 },
    ]);
    expect(result.topMerchants.map(item => item.label)).toEqual(['Mercado 100']);
  });

  it('categoria negativa não quebra as partes', () => {
    const result = createExpenseBreakdown(
      purchaseEntries([purchase('Mercado', 100), purchase('Viagem', -300, true)], 'Cartão'),
    );
    expect(result.total).toBe(-200);
    expect(result.byCategory.map(item => item.share)).toEqual([1, 0]);
    const onlyRefund = createExpenseBreakdown(purchaseEntries([purchase('Viagem', -300, true)], 'Cartão'));
    expect(onlyRefund).toMatchObject({ largestCategory: null, topMerchants: [], byCategory: [{ share: 0 }] });
  });
});

describe('telas com categoria negativa', () => {
  const items = [
    { label: 'Mercado', amount: 80, count: 1, share: 1 },
    { label: 'Viagem', amount: -30, count: 1, share: 0 },
  ] satisfies ExpenseBreakdownItem[];

  it('gráfico por mês e soma de origens ficam entre 0 e 100%', () => {
    const history = buildCategoryHistory(['2026-11', '2026-12'], month =>
      month === '2026-12' ? items : [{ label: 'Viagem', amount: 200, count: 1, share: 1 }],
    );
    expect(history.rows[1]).toMatchObject({ Mercado: 80, Viagem: 0 });
    expect(mergeCategoryItems([items, items]).map(item => item.share)).toEqual([1, 0]);
  });

  it('orçamento não usa menos que zero do teto', () => {
    const report = buildBudgetReport([{ id: 'budget:viagem', category: 'Viagem', limit: 100 }], items);
    expect(report.rows[0]).toMatchObject({ spent: -30, ratio: 0, status: 'ok' });
  });
});

describe('defaultMonth', () => {
  const today = new Date(2026, 11, 15);
  it('não abre em um mês distante por causa de parcelas futuras', () => {
    expect(defaultMonth(['2027-06', '2027-01', '2026-12'], today)).toBe('2027-01');
    expect(defaultMonth(['2027-06'], today)).toBe('2027-06');
    expect(defaultMonth([], today)).toBe('');
  });
});
