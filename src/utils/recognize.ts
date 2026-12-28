/**
 * O mesmo lançamento escrito de dois jeitos: o que a pessoa digitou ou importou de arquivo e o
 * que veio do banco. A descrição muda de um para o outro, então valem o lugar (banco ou cartão),
 * o valor em centavos e a data. Um para um: duas compras iguais continuam sendo duas.
 */
import type { CardPurchase, Transaction } from '../types';
import { plain } from './cardLines';
import { addCycleMonths, daysApart, purchaseValue } from './credit';
import { parseInstallment } from './installments';
import type { Installment } from './installments';

/** O banco e o arquivo podem datar a mesma compra em dias diferentes. */
export const RECOGNIZE_DAYS = 2;

export interface Trait {
  /** Nome do banco ou id do cartão. */
  place: string;
  /** Em centavos, com o sinal: estorno não casa com compra. */
  cents: number;
  date: string;
  description: string;
  installment: Installment | null;
  /** Faturas em que pode cair; vazio em lançamento de conta. */
  cycles: string[];
}

export interface Match<I, E> {
  item: I;
  match: E;
}

export function transactionTrait(transaction: Transaction): Trait {
  return {
    place: transaction.bank,
    cents: Math.round(transaction.amount * 100),
    date: transaction.date,
    description: transaction.description,
    installment: null,
    cycles: [],
  };
}

/**
 * `officialCycle` é a fatura que o banco informou. Sem ela, a parcela que o banco trouxe com a
 * data da compra original pertence à fatura que o número dela indica.
 */
export function purchaseTrait(purchase: CardPurchase, officialCycle?: string): Trait {
  const installment = purchase.installment ?? parseInstallment(purchase.description);
  const cycles = officialCycle ? [officialCycle] : [purchase.cycleMonth];
  if (!officialCycle && installment && purchase.externalId && !purchase.billId && !purchase.installmentShift) {
    cycles.push(addCycleMonths(purchase.cycleMonth, installment.number - 1));
  }
  return {
    place: purchase.cardId,
    cents: Math.round(purchaseValue(purchase) * 100),
    date: purchase.date,
    description: purchase.description,
    installment,
    cycles,
  };
}

function compatible(a: Trait, b: Trait): boolean {
  if (a.place !== b.place || a.cents !== b.cents) return false;
  const near = daysApart(a.date, b.date) <= RECOGNIZE_DAYS;
  const sameInvoice = a.cycles.some(cycle => b.cycles.includes(cycle));
  // Parcelas diferentes da mesma compra têm o mesmo valor e, muitas vezes, a mesma data.
  if (a.installment && b.installment) {
    if (a.installment.number !== b.installment.number || a.installment.total !== b.installment.total) return false;
    return near || sameInvoice;
  }
  // Só um dos lados diz que é parcela: aí precisa bater a data e a fatura.
  if (a.installment || b.installment) return near && sameInvoice;
  return near;
}

const sameText = (a: string, b: string) => plain(a).replace(/\s+/g, ' ').trim() === plain(b).replace(/\s+/g, ' ').trim();

/** Pares de `incoming` com o que já existe, os de data e texto mais próximos primeiro. */
export function recognize<I, E>(
  incoming: I[],
  existing: E[],
  incomingTrait: (item: I) => Trait,
  existingTrait: (item: E) => Trait,
): { matches: Array<Match<I, E>>; rest: I[] } {
  const here = existing.map(match => ({ match, trait: existingTrait(match) }));
  const options = incoming.flatMap(item => {
    const trait = incomingTrait(item);
    return here
      .filter(other => compatible(trait, other.trait))
      .map(other => ({
        item,
        match: other.match,
        distance: daysApart(trait.date, other.trait.date),
        other: sameText(trait.description, other.trait.description) ? 0 : 1,
      }));
  });
  options.sort((a, b) => a.distance - b.distance || a.other - b.other);

  const items = new Set<I>();
  const taken = new Set<E>();
  const matches: Array<Match<I, E>> = [];
  for (const { item, match } of options) {
    if (items.has(item) || taken.has(match)) continue;
    items.add(item);
    taken.add(match);
    matches.push({ item, match });
  }
  return { matches, rest: incoming.filter(item => !items.has(item)) };
}
