/**
 * Excluir compra ou cartão. Além de tirar o registro, fica uma marca (`Deletion`) no cofre:
 * sem ela, o aparelho que editou o mesmo registro o traria de volta na fusão.
 */
import type { BankBill, BankLink, CardAccount, CardInvoice, CardPurchase, Deletion } from '../types';
import { cardPurchaseKey } from './importMerge';

export interface CardData {
  cards: CardAccount[];
  purchases: CardPurchase[];
  invoices: CardInvoice[];
  bills: BankBill[];
  links: BankLink[];
  deletions: Deletion[];
}

const purchaseMark = (purchase: CardPurchase): Deletion => ({
  id: `purchase:${purchase.id}`,
  // O conteúdo vale quando o banco manda a mesma compra com outro id (conta reconectada).
  key: cardPurchaseKey(purchase),
});

const cardMark = (cardId: string): Deletion => ({ id: `card:${cardId}` });

function addMark(deletions: Deletion[], mark: Deletion): Deletion[] {
  return [...deletions.filter(item => item.id !== mark.id), mark];
}

/** O que veio do banco e foi apagado não volta na próxima sincronização. */
function ignoring(link: BankLink, purchases: CardPurchase[]): BankLink {
  const ids = purchases
    .filter(purchase => purchase.externalId && purchase.externalAccountId === link.id)
    .map(purchase => purchase.externalId!);
  return ids.length > 0 ? { ...link, ignoredIds: [...new Set([...link.ignoredIds, ...ids])] } : link;
}

export function removeCardPurchase(data: CardData, purchaseId: string): CardData {
  const purchase = data.purchases.find(item => item.id === purchaseId);
  if (!purchase) return data;
  return {
    ...data,
    purchases: data.purchases.filter(item => item.id !== purchaseId),
    links: data.links.map(link => ignoring(link, [purchase])),
    deletions: addMark(data.deletions, purchaseMark(purchase)),
  };
}

/** A conta do banco que alimentava o cartão passa a ser ignorada. */
function detach(link: BankLink): BankLink {
  const next: BankLink = { ...link, ignored: true };
  delete next.cardId;
  delete next.cardPayments;
  return next;
}

export function removeCard(data: CardData, cardId: string): CardData {
  const removed = data.purchases.filter(purchase => purchase.cardId === cardId);
  return {
    cards: data.cards.filter(card => card.id !== cardId),
    purchases: data.purchases.filter(purchase => purchase.cardId !== cardId),
    invoices: data.invoices.filter(invoice => invoice.cardId !== cardId),
    bills: data.bills.filter(bill => bill.cardId !== cardId),
    links: data.links.map(link => (link.cardId === cardId ? detach(ignoring(link, removed)) : link)),
    deletions: addMark(data.deletions, cardMark(cardId)),
  };
}

/** Depois da fusão de dois aparelhos: o que um deles excluiu sai, mesmo editado no outro. */
export function applyDeletions(data: Record<string, unknown>): Record<string, unknown> {
  const deletions = (data.deletions ?? []) as Deletion[];
  if (deletions.length === 0) return data;
  const marks = new Set(deletions.map(item => item.id));
  const list = <T>(key: string) => (data[key] ?? []) as T[];
  const ofLiveCard = (item: { cardId?: string }) => !marks.has(`card:${item.cardId}`);
  return {
    ...data,
    cards: list<CardAccount>('cards').filter(card => !marks.has(`card:${card.id}`)),
    card_purchases: list<CardPurchase>('card_purchases').filter(
      purchase => ofLiveCard(purchase) && !marks.has(`purchase:${purchase.id}`),
    ),
    invoices: list<CardInvoice>('invoices').filter(ofLiveCard),
    bank_bills: list<BankBill>('bank_bills').filter(ofLiveCard),
    bank_links: list<BankLink>('bank_links').map(link => (ofLiveCard(link) ? link : detach(link))),
  };
}
