import type { CardInvoice, CardPurchase, ExpenseBreakdown, ExpenseBreakdownItem } from '../types';
import { purchaseValue } from './credit';
import { withShares } from './projection';

/** Categoria da diferença entre o total oficial da fatura e as compras que estão no app. */
export const INVOICE_ADJUSTMENT_CATEGORY = 'Ajustes da fatura';

export interface BreakdownEntry {
  category: string;
  type: string;
  description: string;
  /** Quanto pesa no gasto: positivo gasta, negativo (estorno) devolve. */
  amount: number;
}

function buildBreakdownItems(
  entries: Array<{ label: string; amount: number }>
): { items: ExpenseBreakdownItem[]; total: number } {
  const totals = new Map<string, { amount: number; count: number }>();

  for (const entry of entries) {
    const label = (entry.label || 'Outros').trim() || 'Outros';
    const current = totals.get(label) || { amount: 0, count: 0 };
    current.amount += entry.amount;
    current.count += 1;
    totals.set(label, current);
  }

  const total = Array.from(totals.values()).reduce((sum, item) => sum + item.amount, 0);
  const items = withShares(
    Array.from(totals.entries()).map(([label, item]) => ({ label, amount: item.amount, count: item.count }))
  ).sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));

  return { items, total };
}

export function createExpenseBreakdown(entries: BreakdownEntry[]): ExpenseBreakdown {
  const byCategoryResult = buildBreakdownItems(
    entries.map(entry => ({ label: entry.category || 'Outros', amount: entry.amount }))
  );
  const byTypeResult = buildBreakdownItems(
    entries.map(entry => ({ label: entry.type || 'Outros', amount: entry.amount }))
  );
  const merchantResult = buildBreakdownItems(
    entries
      .filter(entry => entry.category !== INVOICE_ADJUSTMENT_CATEGORY)
      .map(entry => ({ label: entry.description || 'Sem descrição', amount: entry.amount }))
  );
  const largest = byCategoryResult.items[0];

  return {
    byCategory: byCategoryResult.items,
    byType: byTypeResult.items,
    topMerchants: merchantResult.items.filter(item => item.amount >= 0).slice(0, 3),
    largestCategory: largest && largest.amount >= 0 ? largest : null,
    total: byCategoryResult.total,
  };
}

export function purchaseEntries(purchases: CardPurchase[], type: string): BreakdownEntry[] {
  return purchases.map(purchase => ({
    category: purchase.category,
    description: purchase.description,
    amount: purchaseValue(purchase),
    type,
  }));
}

/** O que falta para as compras chegarem ao total oficial, para categorias e fatura baterem. */
export function adjustmentEntries(invoices: CardInvoice[], type: string): BreakdownEntry[] {
  return invoices
    .filter(invoice => invoice.adjustment)
    .map(invoice => ({
      category: INVOICE_ADJUSTMENT_CATEGORY,
      description: INVOICE_ADJUSTMENT_CATEGORY,
      amount: invoice.adjustment!,
      type,
    }));
}

export function sumEntries(entries: BreakdownEntry[]): number {
  return entries.reduce((sum, entry) => sum + entry.amount, 0);
}
