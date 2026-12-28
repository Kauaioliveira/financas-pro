/**
 * Where each account of the bank goes. The app answers on its own (bank, card, dates) and asks
 * only for what it cannot know; the person may change anything. Pure, so the screen only draws it.
 */
import type { BankLink, CardAccount, CardPurchase, Transaction } from '../../types';
import { BANKS } from '../../data/banks';
import type { BankInfo } from '../../data/banks';
import { recognize } from '../../utils/recognize';
import type { Trait } from '../../utils/recognize';
import { dayDistance, deriveClosingDay, deriveDueDay } from './days';
import type { DayOrigin } from './days';
import { identifyBank } from './identify';
import type { BankAccount } from './pluggy';
import { findReplacedAccounts, isUsableLink, suggestCutoff } from './sync';
import type { AccountReading } from './sync';

export const IGNORE = 'ignore';
export const NEW_CARD = 'new-card';

/** Due days this far apart may still be the same card (weekends, changed date). */
const SAME_DUE_DAYS = 3;

export type Origin = DayOrigin | 'typed';

/** Where one account goes. Days as text, as typed; checked by resolveChoices. */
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
  /** Where the days of a new card came from. "estimate" is corrected by later syncs. */
  closingOrigin?: Origin;
  dueOrigin?: Origin;
}

/** What the person answered or changed about one account. */
export interface Answers {
  target?: string;
  bankId?: string;
  cardName?: string;
  closingDay?: string;
  dueDay?: string;
  cutoff?: string;
}

/** The one thing the app could not tell. */
export type Question = 'bank' | 'card' | 'due';

export interface AccountSetup {
  choice: AccountChoice;
  question: Question | null;
  bank: BankInfo | null;
  /** Cards offered when the question is which card this is. */
  options: CardAccount[];
}

export interface MappingData {
  transactions: Transaction[];
  purchases: CardPurchase[];
  cards: CardAccount[];
  links: BankLink[];
  today: string;
}

/** Accounts that still need an answer: never seen, or whose card was removed. */
export function accountsToMap(accounts: BankAccount[], data: Pick<MappingData, 'cards' | 'links'>): BankAccount[] {
  return accounts.filter(account => {
    const link = data.links.find(item => item.id === account.id);
    return !link || !isUsableLink(link, data.cards);
  });
}

/** The day after the last item already there, never after today. */
export function suggestCutoffFor(account: BankAccount, target: string, data: MappingData): string {
  const dates =
    account.kind === 'card'
      ? data.purchases.filter(purchase => purchase.cardId === target).map(purchase => purchase.date)
      : data.transactions.filter(transaction => transaction.bank === target).map(transaction => transaction.date);
  const suggested = suggestCutoff(dates, data.today);
  return suggested > data.today ? data.today : suggested;
}

/**
 * What was chosen for this account before, or for the account it replaces: reconnecting creates
 * new ids, and the end of the number is what stays. `found` are the accounts that exist now.
 */
export function previousLink(
  account: BankAccount,
  bank: BankInfo | null,
  data: MappingData,
  found: ReadonlySet<string>,
): BankLink | undefined {
  const sameBank = (link: BankLink) =>
    !bank ||
    link.ignored ||
    (link.kind === 'bank'
      ? link.bankName === bank.name
      : data.cards.find(card => card.id === link.cardId)?.bankName === bank.name);
  return (
    data.links.find(link => link.id === account.id) ??
    data.links.find(
      link =>
        !found.has(link.id) &&
        link.kind === account.kind &&
        link.institution === account.institution &&
        link.lastDigits !== null &&
        link.lastDigits === account.lastDigits &&
        sameBank(link),
    )
  );
}

/** How clearly a card here is the one of the account: 0 means the due days disagree. */
function cardScore(card: CardAccount, account: BankAccount, dueDay: number | null): number {
  if (account.lastDigits && new RegExp(`(^|\\D)${account.lastDigits}(\\D|$)`).test(card.name)) return 3;
  if (!dueDay) return 1;
  if (card.dueDay === dueDay) return 2;
  return dayDistance(card.dueDay, dueDay) <= SAME_DUE_DAYS ? 1 : 0;
}

interface CardSeeker {
  account: BankAccount;
  bank: BankInfo | null;
  dueDay: number | null;
}

/**
 * For the card accounts nobody chose yet: the card of the same bank that fits, a new one when
 * there is none, or "" when two answers are as good as each other.
 */
function assignCards(seekers: CardSeeker[], cards: CardAccount[], used: Set<string>): Map<string, string> {
  const targets = new Map<string, string>();
  const candidates = ({ bank }: CardSeeker) =>
    bank ? cards.filter(card => card.bankName === bank.name && !used.has(card.id)) : [];
  let open = seekers;
  for (let progress = true; progress; ) {
    progress = false;
    const proposals = open.flatMap(seeker => {
      const scored = candidates(seeker)
        .map(card => ({ card, score: cardScore(card, seeker.account, seeker.dueDay) }))
        .sort((a, b) => b.score - a.score);
      const [best, second] = scored;
      return best && best.score > 0 && best.score > (second?.score ?? 0) ? [{ seeker, ...best }] : [];
    });
    for (const proposal of proposals) {
      const rivals = proposals.filter(other => other !== proposal && other.card.id === proposal.card.id);
      if (used.has(proposal.card.id) || rivals.some(rival => rival.score >= proposal.score)) continue;
      targets.set(proposal.seeker.account.id, proposal.card.id);
      used.add(proposal.card.id);
      open = open.filter(seeker => seeker !== proposal.seeker);
      progress = true;
    }
  }
  for (const seeker of open) {
    targets.set(seeker.account.id, seeker.bank && candidates(seeker).length === 0 ? NEW_CARD : '');
  }
  return targets;
}

/** Purchases in common that say two cards may be one. */
const SAME_PURCHASES = 3;

/**
 * A card registered with another bank may still be the one of the account: creating a new one
 * would count its purchases twice.
 */
function cardWithSamePurchases(
  reading: AccountReading | undefined,
  data: MappingData,
  used: ReadonlySet<string>,
): CardAccount | undefined {
  if (!reading) return undefined;
  const trait = ({ amount, date, description }: { amount: number; date: string; description: string }): Trait => ({
    place: '',
    cents: Math.round(amount * 100),
    date,
    description,
    installment: null,
    cycles: [],
  });
  const bought = reading.entries.filter(entry => entry.amount > 0);
  return data.cards.find(card => {
    if (used.has(card.id)) return false;
    const typed = data.purchases.filter(item => item.cardId === card.id && !item.externalId && !item.refund);
    return recognize(bought, typed, trait, trait).matches.length >= SAME_PURCHASES;
  });
}

export interface Configuration {
  /** Accounts being configured now. */
  accounts: BankAccount[];
  /** All accounts found, one list per connection. */
  connections: BankAccount[][];
  readings: AccountReading[];
  data: MappingData;
  answers: Record<string, Answers>;
  /** Accounts whose links still stand (see resolveChoices). */
  liveIds: ReadonlySet<string>;
}

/** Fills each account with what can be known; what cannot becomes a question. */
export function configureAccounts({
  accounts,
  connections,
  readings,
  data,
  answers,
  liveIds,
}: Configuration): AccountSetup[] {
  const found = new Set(connections.flat().map(account => account.id));
  const known = accounts.map(account => {
    const answer = answers[account.id] ?? {};
    const neighbors = connections.find(list => list.some(item => item.id === account.id)) ?? [];
    // The bank the person gave to the checking account serves the card of the same connection.
    const nearby = account.kind === 'card' ? neighbors.filter(item => item.kind === 'bank') : [];
    const told = nearby.map(item => answers[item.id]?.bankId).find(Boolean);
    const bank =
      BANKS.find(item => item.id === answer.bankId) ??
      // A new card is none of those here: one registered with the wrong bank must not say its bank.
      (answer.target === NEW_CARD ? identifyBank(account, neighbors, []) : null) ??
      identifyBank(account, neighbors, data.cards) ??
      BANKS.find(item => item.id === told) ??
      null;
    const link = previousLink(account, bank, data, found);
    let kept = answer.target;
    if (kept === undefined && link?.ignored) kept = IGNORE;
    else if (kept === undefined && link && isUsableLink(link, data.cards)) {
      kept = (link.kind === 'card' ? link.cardId : link.bankName) ?? '';
    }
    const reading = readings.find(item => item.accountId === account.id);
    const due = deriveDueDay(account.dueDay, reading?.bills ?? []);
    return { account, answer, bank, link, kept, reading, due };
  });

  const pending = new Set(accounts.map(account => account.id));
  const used = new Set(
    [
      ...data.links
        .filter(link => liveIds.has(link.id) && !pending.has(link.id) && !link.ignored)
        .map(link => link.cardId),
      ...known.map(item => item.kept),
    ].filter((id): id is string => Boolean(id)),
  );
  const assigned = assignCards(
    known
      .filter(item => item.account.kind === 'card' && item.kept === undefined)
      .map(({ account, bank, due }) => ({ account, bank, dueDay: due?.day ?? null })),
    data.cards,
    used,
  );

  return known.map(({ account, answer, bank, link, kept, reading, due }) => {
    let target = kept ?? (account.kind === 'card' ? assigned.get(account.id)! : (bank?.name ?? ''));
    const taken = new Set([...used, ...assigned.values()]);
    const twin =
      account.kind === 'card' && kept === undefined && target === NEW_CARD
        ? cardWithSamePurchases(reading, data, taken)
        : undefined;
    if (twin) target = '';
    const options = [
      ...data.cards.filter(card => card.bankName === bank?.name && !used.has(card.id)),
      ...(twin && twin.bankName !== bank?.name ? [twin] : []),
    ];
    const card = data.cards.find(item => item.id === target);

    const dueDay = answer.dueDay ?? String(card?.dueDay ?? due?.day ?? '');
    let dueOrigin: Origin | undefined = answer.dueDay === undefined ? due?.origin : 'typed';
    let closingDay = answer.closingDay ?? String(card?.closingDay ?? '');
    let closingOrigin: Origin | undefined = answer.closingDay === undefined ? undefined : 'typed';
    if (card) dueOrigin = closingOrigin = undefined;
    else if (answer.closingDay === undefined && Number(dueDay) >= 1) {
      const closing = deriveClosingDay(account.closingDay, reading?.bills ?? [], reading?.entries ?? [], Number(dueDay));
      closingDay = String(closing.day);
      closingOrigin = closing.origin;
    }

    let question: Question | null = null;
    if (target === '') question = account.kind === 'card' && bank ? 'card' : 'bank';
    else if (target === NEW_CARD && !bank) question = 'bank';
    else if (target === NEW_CARD && !dueDay) question = 'due';

    const suggested = suggestCutoffFor(account, target, data);
    // The date came from what the old bank or card had here: it must not hold back the new one.
    const redirected =
      answer.target !== undefined && target !== IGNORE && link && !link.ignored && target !== (link.cardId ?? link.bankName);

    const digits = account.lastDigits ? ` final ${account.lastDigits}` : '';
    const choice: AccountChoice = {
      account,
      target,
      cardName: answer.cardName ?? `${bank?.name ?? account.name}${digits}`,
      bankId: bank?.id ?? '',
      closingDay,
      dueDay,
      cutoff: answer.cutoff ?? (link && !(redirected && suggested < link.cutoff) ? link.cutoff : suggested),
      cutoffEdited: answer.cutoff !== undefined,
      ...(closingOrigin ? { closingOrigin } : {}),
      ...(dueOrigin ? { dueOrigin } : {}),
    };
    return { choice, question, bank, options };
  });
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
  newCardId: (accountId: string) => string,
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
        cardId = newCardId(account.id);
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
          ...(choice.closingOrigin === 'estimate' ? { closingDayEstimated: true as const } : {}),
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
