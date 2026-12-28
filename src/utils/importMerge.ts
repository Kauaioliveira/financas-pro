import type { CardPurchase, Transaction } from '../types';
import { purchaseTrait, recognize, transactionTrait } from './recognize';
import type { Match, Trait } from './recognize';

export interface ImportMergeResult<T = Transaction> {
  /** Itens do arquivo que entraram no cofre, na ordem do arquivo. */
  added: T[];
  /** Itens do arquivo que já estavam no cofre. */
  skipped: T[];
  /** Itens do arquivo reconhecidos no que já tinha vindo do banco, com outra descrição. */
  recognized?: Array<Match<T, T>>;
}

function normalizeDescription(description: string): string {
  return (description || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function transactionKey(
  transaction: Pick<Transaction, 'date' | 'description' | 'amount' | 'bank'>
): string {
  return `${transaction.date}|${normalizeDescription(transaction.description)}|${transaction.amount}|${transaction.bank}`;
}

/**
 * Chave de uma compra de cartão. Não inclui `sourceName` (nome do arquivo) nem
 * `sourceFormat`: a mesma fatura baixada de novo com outro nome, ou reenviada,
 * precisa ser reconhecida como a mesma compra.
 */
export function cardPurchaseKey(
  purchase: Pick<CardPurchase, 'cardId' | 'date' | 'description' | 'amount'>
): string {
  return `${purchase.cardId}|${purchase.date}|${normalizeDescription(purchase.description)}|${purchase.amount}`;
}

/**
 * Decide quais itens de um arquivo importado são novos.
 *
 * Compara como multiconjunto: se o cofre já tem 1 café de R$ 8,00 no dia 10 e
 * o arquivo traz 2, entra 1. Assim compras idênticas no mesmo dia sobrevivem,
 * e reimportar o mesmo arquivo — ou um arquivo com período sobreposto — não
 * duplica nada.
 */
export function mergeImported<T extends { id: string }>(
  existing: T[],
  incoming: T[],
  keyOf: (item: T) => string
): ImportMergeResult<T> {
  const existingIds = new Set(existing.map(item => item.id));
  const remaining = new Map<string, number>();
  for (const item of existing) {
    const key = keyOf(item);
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }

  const added: T[] = [];
  const skipped: T[] = [];
  for (const item of incoming) {
    if (existingIds.has(item.id)) {
      skipped.push(item);
      continue;
    }
    const key = keyOf(item);
    const count = remaining.get(key) ?? 0;
    if (count > 0) {
      remaining.set(key, count - 1);
      skipped.push(item);
    } else {
      added.push(item);
    }
  }

  return { added, skipped };
}

/**
 * O banco escreve a descrição de outro jeito que o arquivo: o que sobrou como novo ainda é
 * comparado, por valor e data, com o que veio do banco e nenhuma linha do arquivo explicou.
 * `include` tem os ids que a pessoa mandou entrar assim mesmo.
 */
function recognizeFromBank<T extends { id: string; externalId?: string }>(
  existing: T[],
  { added, skipped }: ImportMergeResult<T>,
  keyOf: (item: T) => string,
  trait: (item: T) => Trait,
  include: ReadonlySet<string>,
): ImportMergeResult<T> {
  const explained = new Set<T>();
  // Os de arquivo explicam primeiro, para os do banco sobrarem para o reconhecimento.
  const origin = [...existing].sort((a, b) => Number(Boolean(a.externalId)) - Number(Boolean(b.externalId)));
  for (const item of skipped) {
    const twin =
      origin.find(other => other.id === item.id) ??
      origin.find(other => !explained.has(other) && keyOf(other) === keyOf(item));
    if (twin) explained.add(twin);
  }
  const { matches } = recognize(
    added.filter(item => !include.has(item.id)),
    existing.filter(item => item.externalId && !explained.has(item)),
    trait,
    trait,
  );
  if (matches.length === 0) return { added, skipped };
  const found = new Set(matches.map(pair => pair.item));
  return { added: added.filter(item => !found.has(item)), skipped, recognized: matches };
}

export function mergeImportedTransactions(
  existing: Transaction[],
  incoming: Transaction[],
  include: ReadonlySet<string> = new Set()
): ImportMergeResult {
  const merged = mergeImported(existing, incoming, transactionKey);
  return recognizeFromBank(existing, merged, transactionKey, transactionTrait, include);
}

export interface CardImportMergeResult extends ImportMergeResult<CardPurchase> {
  /** Estornos do arquivo que o cofre já guarda como compra, de uma leitura antiga. */
  heldRefunds?: CardPurchase[];
  /** Parcelas do arquivo já gravadas em outra fatura, de uma leitura antiga. */
  misplaced?: CardPurchase[];
}

/**
 * Além dos repetidos, segura o estorno que uma versão anterior gravou como compra: somar o
 * estorno ao lado dessa compra mudaria o total sem a pessoa pedir. O gravado não muda.
 */
export function mergeImportedCardPurchases(
  existing: CardPurchase[],
  incoming: CardPurchase[],
  include: ReadonlySet<string> = new Set()
): CardImportMergeResult {
  const exact = mergeImported(existing, incoming, cardPurchaseKey);
  const { added, skipped, recognized } = recognizeFromBank(
    existing, exact, cardPurchaseKey, item => purchaseTrait(item), include
  );

  // Compras de arquivo que este arquivo não explica: candidatas a estorno lido como compra.
  const unexplained = new Map<string, number>();
  const count = (item: CardPurchase, amount: number) => {
    const key = cardPurchaseKey(item);
    unexplained.set(key, (unexplained.get(key) ?? 0) + amount);
  };
  // Reconhecido no banco (`keepsText`) continua sendo a linha que o arquivo trouxe.
  for (const item of existing) if (!item.refund && (!item.externalId || item.keepsText)) count(item, 1);
  for (const item of skipped) count(item, -1);

  const kept: CardPurchase[] = [];
  const heldRefunds: CardPurchase[] = [];
  for (const item of added) {
    const asPurchase = cardPurchaseKey({ ...item, amount: Math.abs(item.amount) });
    const left = unexplained.get(asPurchase) ?? 0;
    if (item.refund && left > 0) {
      unexplained.set(asPurchase, left - 1);
      heldRefunds.push(item);
    } else {
      kept.push(item);
    }
  }

  const invoiceKey = (item: CardPurchase) => `${cardPurchaseKey(item)}|${item.cycleMonth}`;
  const stored = new Set(existing.map(cardPurchaseKey));
  const sameInvoice = new Set(existing.map(invoiceKey));
  const misplaced = skipped.filter(
    item => item.installmentShift && stored.has(cardPurchaseKey(item)) && !sameInvoice.has(invoiceKey(item)),
  );

  return {
    added: kept,
    skipped,
    ...(recognized ? { recognized } : {}),
    ...(heldRefunds.length > 0 ? { heldRefunds } : {}),
    ...(misplaced.length > 0 ? { misplaced } : {}),
  };
}
