import { addMonths, differenceInCalendarDays, endOfMonth, format, getDate, isAfter, parse } from 'date-fns';
import type { BankBill, CardAccount, CardInvoice, CardPurchase, CardPurchaseStatus } from '../types';

/** Quanto a compra pesa na fatura: estorno diminui. Toda soma de compras passa por aqui. */
export function purchaseValue(purchase: Pick<CardPurchase, 'amount' | 'refund'>): number {
  const value = Math.abs(purchase.amount);
  return purchase.refund ? -value : value;
}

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

export function addCycleMonths(cycleMonth: string, months: number): string {
  return format(addMonths(parse(`${cycleMonth}-01`, 'yyyy-MM-dd', new Date()), months), 'yyyy-MM');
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
  const cycleMonth = addCycleMonths(getCardCycleMonth(raw.date, card.closingDay), raw.installmentShift ?? 0);
  const paymentMonth = getInvoicePaymentMonth(cycleMonth, card.closingDay, card.dueDay);
  return {
    ...raw,
    cycleMonth,
    paymentMonth,
    status: 'aberta',
  };
}

/** Distância em dias entre duas datas `yyyy-MM-dd`, sem sinal. */
export function daysApart(a: string, b: string): number {
  const today = new Date();
  return Math.abs(differenceInCalendarDays(parse(a, 'yyyy-MM-dd', today), parse(b, 'yyyy-MM-dd', today)));
}

/**
 * Ciclo de uma fatura oficial: aquele cujo vencimento calculado fica mais perto do
 * vencimento do banco, que pode andar alguns dias (fim de semana, virada de mês).
 */
export function getCycleMonthForDueDate(
  dueDate: string,
  card: Pick<CardAccount, 'closingDay' | 'dueDay'>
): string {
  const dueMonth = parse(`${dueDate.slice(0, 7)}-01`, 'yyyy-MM-dd', new Date());
  const candidates = [-2, -1, 0, 1].map(offset => format(addMonths(dueMonth, offset), 'yyyy-MM'));
  const distance = (cycle: string) => daysApart(getInvoiceDueDate(cycle, card.closingDay, card.dueDay), dueDate);
  return candidates.reduce((best, cycle) => (distance(cycle) < distance(best) ? cycle : best));
}

/** Vencimentos mais próximos que isso são da mesma fatura, lida de duas conexões. */
export const SAME_BILL_DAYS = 5;

/** Uma fatura oficial por `cartao:ciclo`. */
function billsByInvoice(cards: Map<string, CardAccount>, bills: BankBill[]): Map<string, BankBill> {
  const byInvoice = new Map<string, BankBill>();
  for (const bill of bills.slice().sort((a, b) => a.dueDate.localeCompare(b.dueDate))) {
    const card = cards.get(bill.cardId);
    if (!card) continue;
    const key = `${card.id}:${getCycleMonthForDueDate(bill.dueDate, card)}`;
    const other = byInvoice.get(key);
    // Duas faturas de verdade no mesmo ciclo (o vencimento do cartão mudou): soma, para nenhuma sumir.
    const total = other && daysApart(other.dueDate, bill.dueDate) > SAME_BILL_DAYS ? other.total + bill.total : bill.total;
    byInvoice.set(key, { ...bill, total });
  }
  return byInvoice;
}

/** Compra com fatura oficial conhecida vai para o ciclo dessa fatura; as outras ficam como estão. */
export function placeOnOfficialBills(
  purchases: CardPurchase[],
  cards: CardAccount[],
  bills: BankBill[]
): CardPurchase[] {
  if (bills.length === 0) return purchases;
  const cardById = new Map(cards.map(card => [card.id, card]));
  const billById = new Map(bills.map(bill => [bill.id, bill]));
  return purchases.map(purchase => {
    const bill = purchase.billId ? billById.get(purchase.billId) : undefined;
    const card = cardById.get(purchase.cardId);
    if (!bill || !card || bill.cardId !== card.id) return purchase;
    return {
      ...purchase,
      cycleMonth: getCycleMonthForDueDate(bill.dueDate, card),
      paymentMonth: bill.dueDate.slice(0, 7),
    };
  });
}

/**
 * Monta uma fatura por `cartao:ciclo` a partir das compras, preservando o
 * `paid` das faturas já guardadas. Compra de cartão que não existe mais fica
 * de fora. Quando há fatura oficial do banco para o ciclo, valem o total e as
 * datas dela, mesmo sem nenhuma compra aqui.
 */
export function recalculateInvoices(
  cards: CardAccount[],
  purchases: CardPurchase[],
  existingInvoices: CardInvoice[],
  bills: BankBill[] = []
): CardInvoice[] {
  const cardMap = new Map(cards.map(card => [card.id, card]));
  const storedById = new Map(existingInvoices.map(invoice => [invoice.id, invoice]));
  const invoiceMap = new Map<string, CardPurchase[]>();

  for (const purchase of purchases) {
    const key = `${purchase.cardId}:${purchase.cycleMonth}`;
    const current = invoiceMap.get(key) || [];
    current.push(purchase);
    invoiceMap.set(key, current);
  }
  const officialBills = billsByInvoice(cardMap, bills);
  for (const key of officialBills.keys()) if (!invoiceMap.has(key)) invoiceMap.set(key, []);

  return Array.from(invoiceMap.entries())
    .map(([key, invoicePurchases]) => {
      const [cardId, cycleMonth] = key.split(':');
      const card = cardMap.get(cardId);
      if (!card) return null;

      const bill = officialBills.get(key);
      const invoiceId = `${card.id}:${cycleMonth}`;
      const stored = storedById.get(invoiceId);
      const paid = stored?.paid || false;
      // Fatura paga guarda as datas que tinha quando os dias do cartão mudaram.
      const kept = paid && !bill ? stored?.keptDates : undefined;
      const closeDate = bill?.closeDate ?? kept?.closeDate ?? getInvoiceCloseDate(cycleMonth, card.closingDay);
      const dueDate = bill?.dueDate ?? kept?.dueDate ?? getInvoiceDueDate(cycleMonth, card.closingDay, card.dueDay);
      const purchasesTotal = invoicePurchases.reduce((sum, purchase) => sum + purchaseValue(purchase), 0);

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
        total: purchasesTotal,
        paid,
        status: 'aberta',
      };
      if (kept) invoice.keptDates = kept;
      if (bill) {
        // Fatura com crédito a favor não é gasto negativo: o banco já abate o crédito da próxima.
        invoice.total = Math.max(0, bill.total);
        invoice.official = true;
        // Em centavos, para sobra de ponto flutuante não virar ajuste.
        const adjustment = Math.round((invoice.total - purchasesTotal) * 100) / 100;
        if (adjustment !== 0) invoice.adjustment = adjustment;
      }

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
 * Se a fatura é oficial, ou paga com datas guardadas, a compra segue o mês dela.
 */
export function applyPurchaseStatuses(
  purchases: CardPurchase[],
  invoices: CardInvoice[]
): CardPurchase[] {
  const invoiceMap = new Map(invoices.map(invoice => [invoice.id, invoice]));
  return purchases.map(purchase => {
    const invoice = invoiceMap.get(`${purchase.cardId}:${purchase.cycleMonth}`);
    return {
      ...purchase,
      status: invoice?.status || 'aberta',
      paymentMonth: invoice?.official || invoice?.keptDates ? invoice.paymentMonth : purchase.paymentMonth,
    };
  });
}
