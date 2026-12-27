import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeVaults } from '../lib/cloud/mergeVault';
import type { BankBill, CardAccount, CardInvoice, CardPurchase } from '../types';
import { applyPurchaseStatuses, buildCardPurchase, placeOnOfficialBills, recalculateInvoices } from './credit';
import { reallocateCard } from './reallocate';
import type { ReallocationData } from './reallocate';

const CARD: CardAccount = {
  id: 'card-1',
  name: 'Cartão',
  bankId: 'nubank',
  bankName: 'Nubank',
  supportedFormats: ['csv', 'pdf'],
  closingDay: 3,
  dueDay: 10,
  active: true,
  color: '#000',
  letter: 'C',
};

const purchase = (id: string, date: string, amount: number, extra: Partial<CardPurchase> = {}): CardPurchase =>
  buildCardPurchase(
    {
      id,
      cardId: CARD.id,
      cardName: CARD.name,
      bankName: CARD.bankName,
      date,
      description: `LOJA ${id}`,
      amount,
      category: 'Outros',
      sourceFormat: 'csv',
      sourceName: 'fatura.csv',
      ...extra,
    },
    CARD,
  );

const data = (extra: Partial<ReallocationData> = {}): ReallocationData => ({
  cards: [CARD],
  // Fecha dia 3: a de 02/08 vence em agosto; as de 05/08 e 15/08, em setembro.
  purchases: [purchase('a', '2026-08-02', 10), purchase('b', '2026-08-05', 20), purchase('c', '2026-08-15', 40)],
  invoices: [],
  bills: [],
  ...extra,
});

/** O que a tela mostra: faturas e compras com os dados gravados depois da mudança. */
function shown(card: CardAccount, state: Pick<ReallocationData, 'purchases' | 'invoices'>, bills: BankBill[] = []) {
  const placed = placeOnOfficialBills(state.purchases, [card], bills);
  const invoices = recalculateInvoices([card], placed, state.invoices, bills);
  return {
    invoices: invoices.map(item => [item.dueDate, item.total, item.paid]),
    months: Object.fromEntries(applyPurchaseStatuses(placed, invoices).map(item => [item.id, item.paymentMonth])),
  };
}

const paid = (cycle: string): CardInvoice => ({ id: `card-1:${cycle}`, cardId: CARD.id, paid: true }) as CardInvoice;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-05T12:00:00'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('mudar o fechamento ou o vencimento', () => {
  it('leva as compras gravadas para as faturas dos dias novos', () => {
    const card = { ...CARD, closingDay: 10, dueDay: 17 };
    const result = reallocateCard(data(), card);
    expect(result).toMatchObject({ moved: 1, held: 0 });
    expect(shown(card, result)).toEqual({
      invoices: [['2026-08-17', 30, false], ['2026-09-17', 40, false]],
      months: { a: '2026-08', b: '2026-08', c: '2026-09' },
    });
  });

  it('só o vencimento: a fatura muda de mês e as compras vão com ela', () => {
    const card = { ...CARD, dueDay: 1 };
    const result = reallocateCard(data(), card);
    expect(result.moved).toBe(0);
    expect(shown(card, result).months).toEqual({ a: '2026-09', b: '2026-10', c: '2026-10' });
    expect(result.changes.map(change => [change.before?.dueDate ?? null, change.after?.dueDate ?? null])).toEqual([
      ['2026-08-10', '2026-09-01'],
      ['2026-09-10', '2026-10-01'],
    ]);
  });

  it('fatura paga fica como estava: compras, valor e datas', () => {
    const card = { ...CARD, closingDay: 10, dueDay: 17 };
    const result = reallocateCard(data({ invoices: [paid('2026-08')] }), card);
    // 'b' iria para a fatura paga de agosto: fica em setembro, e isso é dito.
    expect(result).toMatchObject({ moved: 0, held: 1 });
    expect(shown(card, result)).toEqual({
      invoices: [['2026-08-10', 10, true], ['2026-09-17', 60, false]],
      months: { a: '2026-08', b: '2026-09', c: '2026-09' },
    });
    expect(result.changes.filter(change => change.paid)).toEqual([]);
  });

  it('a pedido, reorganiza também as pagas e mostra o que muda nelas', () => {
    const card = { ...CARD, closingDay: 10, dueDay: 17 };
    const result = reallocateCard(data({ invoices: [paid('2026-08')] }), card, { includePaid: true });
    expect(shown(card, result).invoices).toEqual([['2026-08-17', 30, true], ['2026-09-17', 40, false]]);
    expect(result.changes.find(change => change.paid)).toMatchObject({
      before: { dueDate: '2026-08-10', total: 10 },
      after: { dueDate: '2026-08-17', total: 30 },
    });
  });

  it('desmarcada depois, a fatura guardada volta a seguir os dias do cartão', () => {
    const card = { ...CARD, closingDay: 10, dueDay: 17 };
    const edited = reallocateCard(data({ invoices: [paid('2026-08')] }), card);
    const unpaid = edited.invoices.map(invoice => ({ ...invoice, paid: false }));
    const result = reallocateCard({ cards: [card], purchases: edited.purchases, invoices: unpaid, bills: [] }, card);
    expect(shown(card, result).invoices).toEqual([['2026-08-17', 30, false], ['2026-09-17', 40, false]]);
  });

  it('parcela com a data original continua contando as parcelas já passadas', () => {
    const parcel = purchase('p', '2026-06-05', 5, { description: 'LOJA PARC 03/10', installmentShift: 2 });
    expect(parcel.cycleMonth).toBe('2026-09');
    const card = { ...CARD, closingDay: 10, dueDay: 17 };
    const result = reallocateCard(data({ purchases: [parcel] }), card);
    expect(result.purchases[0]).toMatchObject({ cycleMonth: '2026-08', installmentShift: 2 });
  });

  it('não mexe nas compras de outro cartão nem falha com cartão desconhecido', () => {
    const other = { ...purchase('o', '2026-08-05', 1), cardId: 'card-2' };
    const card = { ...CARD, closingDay: 10, dueDay: 17 };
    expect(reallocateCard(data({ purchases: [other] }), card).purchases[0]).toBe(other);
    expect(reallocateCard(data(), { ...card, id: 'nenhum' })).toMatchObject({ moved: 0, changes: [] });
  });

  it('fatura do banco mantém total e datas, e a marca de paga acompanha', () => {
    const bill: BankBill = { id: 'f1', cardId: CARD.id, dueDate: '2026-09-10', total: 500, payments: [] };
    const state = data({
      purchases: [purchase('bank', '2026-08-15', 40, { billId: 'f1', sourceFormat: 'bank' })],
      invoices: [paid('2026-09')],
      bills: [bill],
    });
    // Vencimento no dia 25 faz o mesmo boleto do banco cair em outro ciclo calculado.
    const card = { ...CARD, closingDay: 20, dueDay: 1 };
    const result = reallocateCard(state, card);
    expect(shown(card, result, [bill]).invoices).toEqual([['2026-09-10', 500, true]]);
    expect(result.changes).toEqual([]);
  });

  it('a fusão entre aparelhos leva as datas guardadas da fatura paga', () => {
    const stored = [paid('2026-08')];
    const card = { ...CARD, closingDay: 10, dueDay: 17 };
    const edited = reallocateCard(data({ invoices: stored }), card);
    const base = { cards: [CARD], card_purchases: data().purchases, invoices: stored };
    const remote = { cards: [card], card_purchases: edited.purchases, invoices: edited.invoices };
    const merged = mergeVaults(base, base, remote)!.data;
    expect(merged.invoices).toMatchObject([{ keptDates: { closeDate: '2026-08-03', dueDate: '2026-08-10' } }]);
  });
});
