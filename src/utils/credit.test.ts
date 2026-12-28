import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyPurchaseStatuses,
  buildCardPurchase,
  getCardCycleMonth,
  getInvoiceCloseDate,
  getInvoiceDueDate,
  getInvoicePaymentMonth,
  getCycleMonthForDueDate,
  getInvoiceStatus,
  purchaseValue,
  recalculateInvoices,
} from './credit';
import type { BankBill, CardAccount, CardInvoice, CardPurchase } from '../types';

const CARD: CardAccount = {
  id: 'card-1',
  name: 'Cartao Teste',
  bankId: 'nubank',
  bankName: 'Nubank',
  supportedFormats: ['csv', 'pdf'],
  closingDay: 10,
  dueDay: 17,
  active: true,
  color: '#000',
  letter: 'C',
};

describe('getCardCycleMonth', () => {
  it('assigns a purchase on/before the closing day to the current month cycle', () => {
    expect(getCardCycleMonth('2026-07-10', 10)).toBe('2026-07');
    expect(getCardCycleMonth('2026-07-01', 10)).toBe('2026-07');
  });

  it('assigns a purchase after the closing day to the next month cycle', () => {
    expect(getCardCycleMonth('2026-07-11', 10)).toBe('2026-08');
  });

  it('rolls over the year when the cycle crosses December to January', () => {
    expect(getCardCycleMonth('2026-12-15', 10)).toBe('2027-01');
  });
});

describe('getInvoiceCloseDate', () => {
  it('clamps the closing day to the last day of a short month (February, non-leap year)', () => {
    // 2026 is not a leap year: Feb has 28 days.
    expect(getInvoiceCloseDate('2026-02', 31)).toBe('2026-02-28');
  });

  it('clamps the closing day to the last day of February in a leap year', () => {
    expect(getInvoiceCloseDate('2024-02', 31)).toBe('2024-02-29');
  });

  it('uses the closing day as-is when it fits in the month', () => {
    expect(getInvoiceCloseDate('2026-07', 10)).toBe('2026-07-10');
  });

  it('clamps a day below 1 up to 1', () => {
    expect(getInvoiceCloseDate('2026-07', 0)).toBe('2026-07-01');
  });
});

describe('getInvoiceDueDate', () => {
  it('uses the same month when the due day is after the closing day', () => {
    expect(getInvoiceDueDate('2026-07', 10, 17)).toBe('2026-07-17');
  });

  it('rolls over to the next month when the due day is on/before the closing day', () => {
    expect(getInvoiceDueDate('2026-07', 10, 5)).toBe('2026-08-05');
    expect(getInvoiceDueDate('2026-07', 10, 10)).toBe('2026-08-10');
  });

  it('rolls the year over when the next month crosses into January', () => {
    expect(getInvoiceDueDate('2026-12', 25, 5)).toBe('2027-01-05');
  });

  it('clamps the due day for short months after rollover', () => {
    // cycle Jan 2026, closingDay 5, dueDay 31 (> closingDay) -> due base stays January (31 days, no clamp needed)
    expect(getInvoiceDueDate('2026-01', 5, 31)).toBe('2026-01-31');
    // cycle Feb 2026, closingDay 5, dueDay 31 (> closingDay) -> due base stays February, clamps to 28
    expect(getInvoiceDueDate('2026-02', 5, 31)).toBe('2026-02-28');
  });
});

describe('getInvoicePaymentMonth', () => {
  it('returns the yyyy-MM slice of the due date', () => {
    expect(getInvoicePaymentMonth('2026-07', 10, 17)).toBe('2026-07');
    expect(getInvoicePaymentMonth('2026-07', 10, 5)).toBe('2026-08');
    expect(getInvoicePaymentMonth('2026-12', 25, 5)).toBe('2027-01');
  });
});

describe('getInvoiceStatus', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('returns "paga" whenever paid is true, regardless of dates', () => {
    vi.setSystemTime(new Date('2020-01-01T00:00:00'));
    expect(getInvoiceStatus({ paid: true, closeDate: '2099-12-31' })).toBe('paga');
  });

  it('returns "aberta" on the close date itself (not strictly after)', () => {
    vi.setSystemTime(new Date('2026-07-14T00:00:00'));
    expect(getInvoiceStatus({ paid: false, closeDate: '2026-07-14' })).toBe('aberta');
  });

  it('returns "aberta" before the close date', () => {
    vi.setSystemTime(new Date('2026-07-10T00:00:00'));
    expect(getInvoiceStatus({ paid: false, closeDate: '2026-07-14' })).toBe('aberta');
  });

  it('returns "fechada" after the close date', () => {
    vi.setSystemTime(new Date('2026-07-15T00:00:00'));
    expect(getInvoiceStatus({ paid: false, closeDate: '2026-07-14' })).toBe('fechada');
  });
});

describe('buildCardPurchase', () => {
  const rawPurchase: Omit<CardPurchase, 'cycleMonth' | 'paymentMonth' | 'status'> = {
    id: 'p1',
    cardId: CARD.id,
    cardName: CARD.name,
    bankName: CARD.bankName,
    date: '2026-07-15',
    description: 'Loja Teste',
    amount: 100,
    category: 'Outros',
    sourceFormat: 'csv',
    sourceName: 'extrato.csv',
  };

  it('computes cycleMonth and paymentMonth from the card cycle rules', () => {
    const purchase = buildCardPurchase(rawPurchase, CARD);
    expect(purchase.cycleMonth).toBe('2026-08'); // day 15 > closingDay 10 -> next cycle
    expect(purchase.paymentMonth).toBe('2026-08'); // dueDay 17 > closingDay 10 -> same month as cycle
  });

  it('always defaults status to "aberta" regardless of dates', () => {
    const purchase = buildCardPurchase(rawPurchase, CARD);
    expect(purchase.status).toBe('aberta');

    const oldPurchase = buildCardPurchase({ ...rawPurchase, date: '2000-01-01' }, CARD);
    expect(oldPurchase.status).toBe('aberta');
  });

  it('preserves all raw purchase fields', () => {
    const purchase = buildCardPurchase(rawPurchase, CARD);
    expect(purchase.id).toBe('p1');
    expect(purchase.description).toBe('Loja Teste');
    expect(purchase.amount).toBe(100);
  });
});


/**
 * O que foi observado no app: depois de marcar faturas como pagas, o card
 * "Compras em aberto" (CreditCardView) continuaria somando tudo, enquanto
 * "Faturas pendentes" cairia certo.
 *
 * As duas contas saem da mesma dupla de funcoes: recalculateInvoices monta as
 * faturas (e o status de cada uma) e applyPurchaseStatuses leva esse status
 * para cada compra, pela chave `cartao:ciclo`.
 */
describe('recalculateInvoices + applyPurchaseStatuses', () => {
  const NEON: CardAccount = { ...CARD, id: 'card-neon', name: 'Neon Mais', closingDay: 28, dueDay: 8 };

  function purchase(id: string, date: string, cycleMonth: string, amount: number): CardPurchase {
    return {
      id,
      cardId: NEON.id,
      cardName: NEON.name,
      bankName: NEON.bankName,
      date,
      description: `COMPRA ${id}`,
      amount,
      category: 'Outros',
      cycleMonth,
      // Recalculado a partir da fatura; aqui vale como veio do import.
      paymentMonth: '2026-01',
      status: 'aberta',
      sourceFormat: 'csv',
      sourceName: 'fatura.csv',
    };
  }

  /** Marca como paga a fatura do ciclo, como faz markInvoicePaid. */
  function paga(cycleMonth: string): CardInvoice {
    return { id: `${NEON.id}:${cycleMonth}`, paid: true } as CardInvoice;
  }

  /** Mesma conta do card "Compras em aberto" em CreditCardView. */
  function totalOpen(purchases: CardPurchase[]): number {
    return purchases.filter(item => item.status !== 'paga').reduce((sum, item) => sum + item.amount, 0);
  }

  /** Mesma conta do card "Faturas pendentes" em CreditCardView. */
  function totalPendingInvoices(invoices: CardInvoice[]): number {
    return invoices.filter(invoice => !invoice.paid).reduce((sum, invoice) => sum + invoice.total, 0);
  }

  const PURCHASES = [
    purchase('jun', '2026-06-15', '2026-06', 100),
    purchase('jul', '2026-07-15', '2026-07', 200),
    purchase('ago', '2026-08-15', '2026-08', 400),
    purchase('set', '2026-09-15', '2026-09', 800),
  ];

  beforeEach(() => {
    vi.useFakeTimers();
    // Mesma data do roteiro de capturas: os ciclos de junho a agosto ja
    // fecharam e o de setembro ainda esta aberto.
    vi.setSystemTime(new Date('2026-09-18T12:00:00-03:00'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('counts every purchase while no invoice is paid', () => {
    const invoices = recalculateInvoices([NEON], PURCHASES, []);
    const purchases = applyPurchaseStatuses(PURCHASES, invoices);

    expect(invoices).toHaveLength(4);
    expect(totalOpen(purchases)).toBe(1500);
    expect(totalPendingInvoices(invoices)).toBe(1500);
  });

  it('drops the purchases of paid invoices, in step with the pending invoices', () => {
    const invoices = recalculateInvoices([NEON], PURCHASES, [paga('2026-06'), paga('2026-07'), paga('2026-08')]);
    const purchases = applyPurchaseStatuses(PURCHASES, invoices);

    expect(invoices.filter(invoice => invoice.paid)).toHaveLength(3);
    // Sobra so a compra do ciclo de setembro, que ninguem pagou.
    expect(totalOpen(purchases)).toBe(800);
    expect(totalPendingInvoices(invoices)).toBe(800);
  });

  it('marks the purchases of the paid invoice, and only those', () => {
    const invoices = recalculateInvoices([NEON], PURCHASES, [paga('2026-07')]);
    const statuses = Object.fromEntries(
      applyPurchaseStatuses(PURCHASES, invoices).map(item => [item.id, item.status])
    );

    expect(statuses).toEqual({ jun: 'fechada', jul: 'paga', ago: 'fechada', set: 'aberta' });
  });

  it('keeps a purchase open when its card is gone: there is no invoice to take the status from', () => {
    // Unico caminho conhecido para o sintoma relatado — e nele as faturas
    // tambem somem, entao "Faturas pendentes" zera junto.
    const invoices = recalculateInvoices([], PURCHASES, []);
    const purchases = applyPurchaseStatuses(PURCHASES, invoices);

    expect(invoices).toHaveLength(0);
    expect(totalOpen(purchases)).toBe(1500);
    expect(totalPendingInvoices(invoices)).toBe(0);
  });
});

describe('purchaseValue', () => {
  it('counts a purchase without the refund mark as before, whatever its sign', () => {
    expect(purchaseValue({ amount: 10 })).toBe(10);
    expect(purchaseValue({ amount: -10 })).toBe(10);
  });

  it('counts a refund as negative', () => {
    expect(purchaseValue({ amount: 10, refund: true })).toBe(-10);
    expect(purchaseValue({ amount: -10, refund: true })).toBe(-10);
  });
});

describe('official bills', () => {
  const bill = (extra: Partial<BankBill>): BankBill => ({
    id: 'b1',
    cardId: CARD.id,
    dueDate: '2026-07-17',
    total: 150,
    payments: [],
    ...extra,
  });

  it.each([
    ['2026-07-17', '2026-07'],
    ['2026-07-20', '2026-07'],
    ['2026-07-14', '2026-07'],
    ['2027-01-18', '2027-01'],
  ])('a bill due on %s is the cycle %s', (dueDate, cycle) => {
    expect(getCycleMonthForDueDate(dueDate, CARD)).toBe(cycle);
  });

  it('follows the cycle when the due day comes in the month after the closing', () => {
    expect(getCycleMonthForDueDate('2026-08-05', { closingDay: 28, dueDay: 5 })).toBe('2026-07');
    expect(getCycleMonthForDueDate('2026-07-31', { closingDay: 25, dueDay: 1 })).toBe('2026-07');
  });

  it('keeps one invoice per cycle, with the same id, so "paid" still holds', () => {
    const paid = { id: 'card-1:2026-07', paid: true } as CardInvoice;
    const invoices = recalculateInvoices([CARD], [], [paid], [
      bill({ id: 'b1', total: 100 }),
      bill({ id: 'b2', total: 150, dueDate: '2026-07-18' }),
    ]);
    expect(invoices).toMatchObject([{ id: 'card-1:2026-07', total: 150, dueDate: '2026-07-18', paid: true, status: 'paga' }]);
  });

  it('never makes a negative invoice out of a credit balance', () => {
    expect(recalculateInvoices([CARD], [], [], [bill({ total: -20 })])[0].total).toBe(0);
  });

  it('gives the same invoices as before when there are no bills', () => {
    expect(recalculateInvoices([CARD], [], [], [])).toEqual(recalculateInvoices([CARD], [], []));
  });
});
