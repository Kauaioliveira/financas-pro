import { addMonths, endOfMonth, format, getDate, isAfter, parse } from 'date-fns';
import type { CardAccount, CardInvoice, CardPurchase, CardPurchaseStatus } from '../types';

function clampDay(yearMonth: string, day: number): string {
  const base = parse(`${yearMonth}-01`, 'yyyy-MM-dd', new Date());
  const lastDay = getDate(endOfMonth(base));
  const finalDay = Math.min(Math.max(day, 1), lastDay);
  return `${yearMonth}-${String(finalDay).padStart(2, '0')}`;
}

export function getCardCycleMonth(date: string, closingDay: number): string {
  const parsed = parse(date, 'yyyy-MM-dd', new Date());
  const cycleBase = getDate(parsed) <= closingDay ? parsed : addMonths(parsed, 1);
  return format(cycleBase, 'yyyy-MM');
}

export function getInvoiceCloseDate(cycleMonth: string, closingDay: number): string {
  return clampDay(cycleMonth, closingDay);
}

export function getInvoiceDueDate(
  cycleMonth: string,
  closingDay: number,
  dueDay: number
): string {
  const dueBase = dueDay > closingDay
    ? parse(`${cycleMonth}-01`, 'yyyy-MM-dd', new Date())
    : addMonths(parse(`${cycleMonth}-01`, 'yyyy-MM-dd', new Date()), 1);
  return clampDay(format(dueBase, 'yyyy-MM'), dueDay);
}

export function getInvoicePaymentMonth(
  cycleMonth: string,
  closingDay: number,
  dueDay: number
): string {
  return getInvoiceDueDate(cycleMonth, closingDay, dueDay).slice(0, 7);
}

export function getInvoiceStatus(invoice: Pick<CardInvoice, 'paid' | 'closeDate'>): CardPurchaseStatus {
  if (invoice.paid) return 'paga';
  const today = new Date();
  const closeDate = parse(invoice.closeDate, 'yyyy-MM-dd', new Date());
  return isAfter(today, closeDate) ? 'fechada' : 'aberta';
}

export function buildCardPurchase(
  raw: Omit<CardPurchase, 'cycleMonth' | 'paymentMonth' | 'status'>,
  card: CardAccount
): CardPurchase {
  const cycleMonth = getCardCycleMonth(raw.date, card.closingDay);
  const paymentMonth = getInvoicePaymentMonth(cycleMonth, card.closingDay, card.dueDay);
  return {
    ...raw,
    cycleMonth,
    paymentMonth,
    status: 'aberta',
  };
}

/**
 * Monta uma fatura por `cartao:ciclo` a partir das compras, preservando o
 * `paid` das faturas já guardadas. Compra de cartão que não existe mais fica
 * de fora.
 */
export function recalculateInvoices(
  cards: CardAccount[],
  purchases: CardPurchase[],
  existingInvoices: CardInvoice[]
): CardInvoice[] {
  const cardMap = new Map(cards.map(card => [card.id, card]));
  const paidStatus = new Map(existingInvoices.map(invoice => [invoice.id, invoice.paid]));
  const invoiceMap = new Map<string, CardPurchase[]>();

  for (const purchase of purchases) {
    const key = `${purchase.cardId}:${purchase.cycleMonth}`;
    const current = invoiceMap.get(key) || [];
    current.push(purchase);
    invoiceMap.set(key, current);
  }

  return Array.from(invoiceMap.entries())
    .map(([key, invoicePurchases]) => {
      const [cardId, cycleMonth] = key.split(':');
      const card = cardMap.get(cardId);
      if (!card) return null;

      const closeDate = getInvoiceCloseDate(cycleMonth, card.closingDay);
      const dueDate = getInvoiceDueDate(cycleMonth, card.closingDay, card.dueDay);
      const invoiceId = `${card.id}:${cycleMonth}`;
      const paid = paidStatus.get(invoiceId) || false;

      const invoice: CardInvoice = {
        id: invoiceId,
        cardId: card.id,
        cardName: card.name,
        bankName: card.bankName,
        cycleMonth,
        paymentMonth: dueDate.slice(0, 7),
        closeDate,
        dueDate,
        purchases: invoicePurchases
          .slice()
          .sort((a, b) => b.date.localeCompare(a.date) || a.description.localeCompare(b.description)),
        total: invoicePurchases.reduce((sum, purchase) => sum + Math.abs(purchase.amount), 0),
        paid,
        status: 'aberta',
      };

      invoice.status = getInvoiceStatus(invoice);
      return invoice;
    })
    .filter((invoice): invoice is CardInvoice => Boolean(invoice))
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate));
}

/**
 * Leva o status da fatura para cada compra dela, pela chave `cartao:ciclo`.
 * É o que faz "Compras em aberto" parar de contar o que já foi pago: compra
 * sem fatura correspondente (cartão que não existe mais) continua aberta.
 */
export function applyPurchaseStatuses(
  purchases: CardPurchase[],
  invoices: CardInvoice[]
): CardPurchase[] {
  const statusMap = new Map(invoices.map(invoice => [invoice.id, invoice.status]));
  return purchases.map(purchase => ({
    ...purchase,
    status: statusMap.get(`${purchase.cardId}:${purchase.cycleMonth}`) || 'aberta',
  }));
}
