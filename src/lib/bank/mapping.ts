/** First sync: what each account of the bank feeds here. Pure, so the form only draws it. */
import type { BankLink, CardAccount, CardPurchase, Transaction } from '../../types';
import { BANKS } from '../../data/banks';
import type { BankInfo } from '../../data/banks';
import type { BankAccount } from './pluggy';
import { findReplacedAccounts, isUsableLink, suggestCutoff } from './sync';

export const IGNORE = 'ignore';
export const NEW_CARD = 'new-card';

/** One row of the form. Texts as typed; checked by resolveChoices. */
export interface AccountChoice {
  account: BankAccount;
  /** "", IGNORE, NEW_CARD, the id of a card or the name of a bank. */
  target: string;
  cardName: string;
  bankId: string;
  closingDay: string;
  dueDay: string;
  cutoff: string;
  /** The person typed the date: changing the target no longer suggests another. */
  cutoffEdited: boolean;
}

export interface MappingData {
  transactions: Transaction[];
  purchases: CardPurchase[];
  cards: CardAccount[];
  links: BankLink[];
  today: string;
}

const plain = (text: string) => text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

function guessBank(institution: string): BankInfo | undefined {
  const words = ` ${plain(institution).replace(/[^a-z0-9]+/g, ' ')} `;
  return BANKS.find(bank => words.includes(` ${plain(bank.name)} `));
}

/** Accounts that still need an answer: never seen, or whose card was removed. */
export function accountsToMap(accounts: BankAccount[], data: Pick<MappingData, 'cards' | 'links'>): BankAccount[] {
  return accounts.filter(account => {
    const link = data.links.find(item => item.id === account.id);
    return !link || !isUsableLink(link, data.cards);
  });
}

export function suggestCutoffFor(account: BankAccount, target: string, data: MappingData): string {
  const dates =
    account.kind === 'card'
      ? data.purchases.filter(purchase => purchase.cardId === target).map(purchase => purchase.date)
      : data.transactions.filter(transaction => transaction.bank === target).map(transaction => transaction.date);
  return suggestCutoff(dates, data.today);
}

/** The first answer shown: what was chosen before, or the best guess. */
export function initialChoice(account: BankAccount, data: MappingData): AccountChoice {
  const bank = guessBank(account.institution);
  const own = data.links.find(link => link.id === account.id);
  // Reconnected: the new account takes the place of the old one, from the same date on.
  const link =
    own ??
    data.links.find(
      other =>
        other.kind === account.kind &&
        other.institution === account.institution &&
        other.lastDigits === account.lastDigits &&
        other.lastDigits !== null,
    );
  let target = '';
  if (link?.ignored) target = IGNORE;
  else if (link && isUsableLink(link, data.cards)) target = (link.kind === 'card' ? link.cardId : link.bankName) ?? '';
  else if (account.kind === 'bank') target = bank?.name ?? '';
  else if (data.cards.length === 0) target = NEW_CARD;

  return {
    account,
    target,
    cardName: account.name,
    bankId: bank?.id ?? '',
    closingDay: account.closingDay ? String(account.closingDay) : '',
    dueDay: account.dueDay ? String(account.dueDay) : '',
    cutoff: link?.cutoff ?? suggestCutoffFor(account, target, data),
    cutoffEdited: Boolean(link),
  };
}

function dayOf(text: string): number | null {
  const day = /^\d{1,2}$/.test(text.trim()) ? Number(text) : 0;
  return day >= 1 && day <= 31 ? day : null;
}

function isDay(text: string): boolean {
  const time = /^\d{4}-\d{2}-\d{2}$/.test(text) ? Date.parse(`${text}T00:00:00Z`) : NaN;
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(text);
}

export function accountLabel(account: Pick<BankAccount, 'kind' | 'institution' | 'lastDigits'>): string {
  const digits = account.lastDigits ? ` final ${account.lastDigits}` : '';
  return `${account.kind === 'card' ? 'Cartão' : 'Conta'} ${account.institution}${digits}`;
}

export type ResolvedChoices = { links: BankLink[]; newCards: CardAccount[] } | { error: string };

/** Turns the answers into links and new cards, or says what is missing. */
export function resolveChoices(
  choices: AccountChoice[],
  data: MappingData,
  liveIds: ReadonlySet<string>,
  newCardId: () => string,
): ResolvedChoices {
  const links: BankLink[] = [];
  const newCards: CardAccount[] = [];
  const chosen = new Set(choices.map(choice => choice.account.id));
  const usedCards = new Set(
    data.links.filter(link => liveIds.has(link.id) && !chosen.has(link.id) && !link.ignored).map(link => link.cardId),
  );

  for (const { account, target, ...choice } of choices) {
    const label = accountLabel(account);
    const existing = data.links.find(link => link.id === account.id);
    const base = {
      id: account.id,
      kind: account.kind,
      institution: account.institution,
      lastDigits: account.lastDigits,
      cutoff: choice.cutoff,
      lastSyncedAt: null,
      ignoredIds: existing?.ignoredIds ?? [],
    };
    if (!target) return { error: `${label}: escolha para onde vai, ou "Não trazer".` };
    if (target === IGNORE) {
      links.push({ ...base, cutoff: isDay(choice.cutoff) ? choice.cutoff : data.today, ignored: true });
      continue;
    }
    if (!isDay(choice.cutoff) || choice.cutoff > data.today) {
      return { error: `${label}: informe uma data de início válida, até hoje.` };
    }

    let link: BankLink;
    if (account.kind === 'bank') {
      link = { ...base, bankName: target };
    } else {
      let cardId = target;
      if (target === NEW_CARD) {
        const bank = BANKS.find(item => item.id === choice.bankId);
        const closingDay = dayOf(choice.closingDay);
        const dueDay = dayOf(choice.dueDay);
        if (!choice.cardName.trim()) return { error: `${label}: dê um nome ao cartão.` };
        if (!bank) return { error: `${label}: escolha o banco emissor.` };
        if (!closingDay || !dueDay) {
          return { error: `${label}: informe os dias de fechamento e de vencimento, entre 1 e 31.` };
        }
        cardId = newCardId();
        newCards.push({
          id: cardId,
          name: choice.cardName.trim(),
          bankId: bank.id,
          bankName: bank.name,
          supportedFormats: ['csv', 'pdf'],
          closingDay,
          dueDay,
          active: true,
          color: bank.color,
          letter: bank.letter,
        });
      }
      if (usedCards.has(cardId)) return { error: `${label}: esse cartão já recebe outra conta do banco.` };
      usedCards.add(cardId);
      link = { ...base, cardId };
    }

    const replaces = findReplacedAccounts({ ...link, replaces: existing?.replaces }, data.links, liveIds);
    if (replaces.length > 0) link.replaces = replaces;
    const same =
      existing &&
      !existing.ignored &&
      existing.cutoff === link.cutoff &&
      existing.cardId === link.cardId &&
      existing.bankName === link.bankName;
    links.push(same ? { ...existing, ...link, lastSyncedAt: existing.lastSyncedAt } : link);
  }
  return { links, newCards };
}
