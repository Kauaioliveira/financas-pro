/**
 * Mudar o fechamento ou o vencimento de um cartão leva as compras gravadas para as faturas
 * certas. Faturas pagas ficam como estão (compras, valor e datas), a não ser que a pessoa
 * peça. Fatura informada pelo banco mantém total e datas, e a marca de paga a acompanha.
 */
import { differenceInCalendarMonths, parse } from 'date-fns';
import type { BankBill, CardAccount, CardInvoice, CardPurchase } from '../types';
import {
  addCycleMonths,
  getCardCycleMonth,
  getCycleMonthForDueDate,
  getInvoicePaymentMonth,
  placeOnOfficialBills,
  recalculateInvoices,
} from './credit';
import { parseInstallment } from './installments';

export interface ReallocationData {
  cards: CardAccount[];
  purchases: CardPurchase[];
  invoices: CardInvoice[];
  bills: BankBill[];
}

export interface InvoiceSide {
  dueDate: string;
  total: number;
}

export interface InvoiceChange {
  id: string;
  paid: boolean;
  /** null: a fatura não existia. */
  before: InvoiceSide | null;
  /** null: a fatura ficou sem nada e some. */
  after: InvoiceSide | null;
}

export interface Reallocation {
  purchases: CardPurchase[];
  invoices: CardInvoice[];
  /** Compras que mudam de fatura. */
  moved: number;
  /** Compras que mudariam, mas ficam por causa de uma fatura paga. */
  held: number;
  changes: InvoiceChange[];
}

const monthsBetween = (later: string, earlier: string) =>
  differenceInCalendarMonths(
    parse(`${later}-01`, 'yyyy-MM-dd', new Date()),
    parse(`${earlier}-01`, 'yyyy-MM-dd', new Date()),
  );

export function changesDays(before: CardAccount, after: CardAccount): boolean {
  return before.closingDay !== after.closingDay || before.dueDay !== after.dueDay;
}

export function reallocateCard(
  data: ReallocationData,
  card: CardAccount,
  { includePaid = false }: { includePaid?: boolean } = {},
): Reallocation {
  const previous = data.cards.find(item => item.id === card.id);
  if (!previous) return { purchases: data.purchases, invoices: data.invoices, moved: 0, held: 0, changes: [] };

  const cards = data.cards.map(item => (item.id === card.id ? card : item));
  const current = recalculateInvoices(
    data.cards,
    placeOnOfficialBills(data.purchases, data.cards, data.bills),
    data.invoices,
    data.bills,
  ).filter(invoice => invoice.cardId === card.id);

  // Ciclo de cada fatura do banco antes e depois: a marca de paga e as compras acompanham.
  const bills = new Map(data.bills.filter(bill => bill.cardId === card.id).map(bill => [bill.id, bill]));
  const official = new Map(
    [...bills.values()].map(bill => [
      getCycleMonthForDueDate(bill.dueDate, previous),
      getCycleMonthForDueDate(bill.dueDate, card),
    ]),
  );
  const invoiceId = (cycle: string) => `${card.id}:${cycle}`;
  const newId = new Map([...official].map(([from, to]) => [invoiceId(from), invoiceId(to)]));
  const renamed = (id: string) => newId.get(id) ?? id;

  const own = data.invoices.filter(invoice => invoice.cardId === card.id);
  const paid = new Set(own.filter(invoice => invoice.paid).map(invoice => renamed(invoice.id)));

  let moved = 0;
  let held = 0;
  const purchases = data.purchases.map(purchase => {
    if (purchase.cardId !== card.id) return purchase;
    const bill = purchase.billId ? bills.get(purchase.billId) : undefined;
    const source = bill
      ? getCycleMonthForDueDate(bill.dueDate, card)
      : (official.get(purchase.cycleMonth) ?? purchase.cycleMonth);
    const ownCycle = getCardCycleMonth(purchase.date, card.closingDay);
    // Parcela com a data original: o número dela diz quantas faturas depois da compra ela cai.
    const installment = purchase.installmentShift ? parseInstallment(purchase.description) : null;
    const shift = installment ? installment.number - 1 : (purchase.installmentShift ?? 0);
    let cycle = bill ? source : addCycleMonths(ownCycle, shift);

    let stays = false;
    if (!bill && cycle !== source && !includePaid && (paid.has(invoiceId(source)) || paid.has(invoiceId(cycle)))) {
      cycle = source;
      stays = true;
      held += 1;
    }
    if (cycle !== source) moved += 1;

    const next: CardPurchase = {
      ...purchase,
      cycleMonth: cycle,
      paymentMonth: bill ? bill.dueDate.slice(0, 7) : getInvoicePaymentMonth(cycle, card.closingDay, card.dueDay),
    };
    if (!stays && !bill && purchase.installmentShift) {
      const applied = monthsBetween(cycle, ownCycle);
      if (applied > 0) next.installmentShift = applied;
    }
    return next;
  });

  const officialIds = new Set([...official.values()].map(invoiceId));
  const usedIds = new Set(purchases.filter(item => item.cardId === card.id).map(item => invoiceId(item.cycleMonth)));
  const kept = own.flatMap(stored => {
    const id = renamed(stored.id);
    const next: CardInvoice = { ...stored, id, cycleMonth: id.slice(card.id.length + 1) };
    delete next.keptDates;
    if (!stored.paid || officialIds.has(id)) return [next];
    // Reorganizando as pagas, uma fatura que esvaziou não deixa a marca para a próxima compra.
    if (includePaid) return usedIds.has(id) ? [next] : [];
    const shown = current.find(invoice => invoice.id === stored.id);
    return [shown ? { ...next, keptDates: { closeDate: shown.closeDate, dueDate: shown.dueDate } } : next];
  });
  // A marca de uma fatura do banco pode cair sobre outra já gravada: fica a paga, uma por id.
  const byId = new Map(
    [...kept].sort((a, b) => Number(a.paid) - Number(b.paid)).map(invoice => [invoice.id, invoice]),
  );
  const invoices = [...data.invoices.filter(invoice => invoice.cardId !== card.id), ...byId.values()];

  const after = recalculateInvoices(cards, placeOnOfficialBills(purchases, cards, data.bills), invoices, data.bills)
    .filter(invoice => invoice.cardId === card.id);
  const before = new Map(current.map(invoice => [renamed(invoice.id), invoice]));
  const later = new Map(after.map(invoice => [invoice.id, invoice]));
  const side = (invoice?: CardInvoice) =>
    invoice ? { dueDate: invoice.dueDate, total: Math.round(invoice.total * 100) / 100 } : null;
  const changes = [...new Set([...before.keys(), ...later.keys()])]
    .map(id => ({
      id,
      paid: Boolean(before.get(id)?.paid || later.get(id)?.paid),
      before: side(before.get(id)),
      after: side(later.get(id)),
    }))
    .filter(change => JSON.stringify(change.before) !== JSON.stringify(change.after))
    .sort((a, b) => (a.after ?? a.before)!.dueDate.localeCompare((b.after ?? b.before)!.dueDate));

  return { purchases, invoices, moved, held, changes };
}
