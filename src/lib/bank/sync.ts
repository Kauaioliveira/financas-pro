/**
 * The rules of the bank sync: what was read from the bank plus what is in the vault gives
 * what changes in the vault. Pure (no network, no screen, no clock), so each rule is tested
 * on its own. Two rules hold everywhere: no money is counted twice, and nothing is removed
 * unless it is a provisional purchase of an account that was fully and freshly read.
 */
import type {
  BankBill,
  BankLink,
  BankPayment,
  CardAccount,
  CardPurchase,
  CategoryRule,
  Deletion,
  Transaction,
} from '../../types';
import { categorizeTransaction, guessCategory, isInvoicePaymentTransaction } from '../../utils/categorize';
import { isCardPaymentText, isRefundText, plain } from '../../utils/cardLines';
import { SAME_BILL_DAYS, buildCardPurchase, daysApart, getCycleMonthForDueDate } from '../../utils/credit';
import { cardPurchaseKey, mergeImported, transactionKey } from '../../utils/importMerge';

export const PAYMENT_CATEGORY = 'Pagamento de Fatura';
const UNKNOWN_CATEGORY = 'Outros';

/** A payment leaves the account and reaches the card on nearby days, not always the same. */
const PAYMENT_WINDOW_DAYS = 3;
/** How far back each sync reads again: late postings and corrections. */
const REREAD_DAYS = 45;
/** How long payments seen on the card are kept to be recognized in the account. */
const KEEP_PAYMENTS_DAYS = 120;

// --- What was read --------------------------------------------------------

export interface BankEntry {
  id: string;
  /** Day in Brasília time. */
  date: string;
  description: string;
  /** Everything the bank wrote, to recognize payments. */
  searchText: string;
  /** Account: negative goes out. Card: positive is a purchase, negative a payment or refund. */
  amount: number;
  pending: boolean;
  billId?: string;
}

export type BankBillReading = Omit<BankBill, 'cardId'>;

/** One account, read to the end. An account whose reading failed is simply not here. */
export interface AccountReading {
  accountId: string;
  /** First day that was asked for. */
  from: string;
  /** The connection is updated at the provider. */
  upToDate: boolean;
  /** Moment of the bank's data (ISO). */
  dataUntil: string;
  entries: BankEntry[];
  bills: BankBillReading[];
  /** The bills exist but could not be read now. */
  billsFailed: boolean;
  foreign: number;
}

export interface BankSyncInput {
  /** Links chosen or changed in this sync. */
  links: BankLink[];
  /** Cards created while choosing. */
  newCards: CardAccount[];
  readings: AccountReading[];
  /** Today in Brasília time. */
  today: string;
}

export interface BankSyncData {
  transactions: Transaction[];
  purchases: CardPurchase[];
  cards: CardAccount[];
  rules: CategoryRule[];
  links: BankLink[];
  bills: BankBill[];
  /** Removed by the person: does not come back even with a new id from the bank. */
  deletions?: Deletion[];
}

// --- What will change -----------------------------------------------------

export interface SkippedCounts {
  /** Already in the vault and unchanged. */
  known: number;
  beforeCutoff: number;
  /** Unticked or deleted before. */
  ignored: number;
  /** Payments of the invoice found on the card: they are not purchases. */
  cardPayments: number;
  /** Scheduled in the account: they did not happen yet. */
  scheduled: number;
  foreign: number;
}

export interface AccountPlan {
  link: BankLink;
  newTransactions: Transaction[];
  newPurchases: CardPurchase[];
  /** Official invoices that are new or changed. */
  bills: BankBill[];
  /** Items of the vault that get fresh data from the bank. */
  updated: number;
  /** Provisional purchases replaced by what came now. */
  replaced: number;
  /** Provisional purchases that did not come, kept because this reading is not reliable. */
  provisionalKept: number;
  skipped: SkippedCounts;
}

export interface BankSyncPlan {
  accounts: AccountPlan[];
  /** Money that went out, already in the vault, now recognized as the payment of an invoice. */
  paymentMatches: Transaction[];
  data: {
    updatedTransactions: Map<string, Transaction>;
    updatedPurchases: Map<string, CardPurchase>;
    removedPurchaseIds: Set<string>;
    cards: CardAccount[];
    links: BankLink[];
    bills: BankBill[];
  };
}

export interface BankSyncSummary {
  transactions: number;
  purchases: number;
  refunds: number;
  payments: number;
  bills: number;
  updated: number;
  replaced: number;
  /** New items left in "Outros". */
  uncategorized: number;
}

// --- Small helpers --------------------------------------------------------

const cents = (value: number) => Math.round(Math.abs(value) * 100);

export function addDays(day: string, amount: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount);
  return date.toISOString().slice(0, 10);
}

function sameRecord(a: object, b: object): boolean {
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  return [...new Set([...Object.keys(left), ...Object.keys(right)])].every(
    key => JSON.stringify(left[key]) === JSON.stringify(right[key]),
  );
}

// --- Recognizing payments -------------------------------------------------

export { isCardPaymentText };

/** In the account. Adds "pagamento de fatura" to what the rest of the app recognizes. */
function isInvoicePaymentText(text: string): boolean {
  return isInvoicePaymentTransaction(text) || /\b(pagamento|pagto|pgto)\s+de\s+fatura\b/.test(plain(text));
}

/** Closest payment with the same value, at most 3 days away. Removes it from the list. */
function takePayment(payments: BankPayment[], item: { date: string; amount: number }): BankPayment | null {
  let best = -1;
  let bestDistance = PAYMENT_WINDOW_DAYS + 1;
  payments.forEach((payment, index) => {
    if (cents(payment.amount) !== cents(item.amount)) return;
    const distance = daysApart(payment.date, item.date);
    if (distance < bestDistance) {
      best = index;
      bestDistance = distance;
    }
  });
  return best < 0 ? null : payments.splice(best, 1)[0];
}

/**
 * Separates the payments of the invoice from purchases and refunds. The text decides first;
 * then the value and date of the payments listed in the official invoices.
 */
export function splitCardEntries(
  entries: BankEntry[],
  billPayments: BankPayment[],
): { payments: BankEntry[]; purchases: BankEntry[] } {
  const free = [...billPayments];
  const payments = new Set<BankEntry>();
  const negatives = entries.filter(entry => entry.amount < 0);
  for (const entry of negatives) {
    if (!isCardPaymentText(entry.searchText)) continue;
    payments.add(entry);
    takePayment(free, entry);
  }
  for (const entry of negatives) {
    if (payments.has(entry) || isRefundText(plain(entry.searchText))) continue;
    if (takePayment(free, entry)) payments.add(entry);
  }
  return { payments: [...payments], purchases: entries.filter(entry => !payments.has(entry)) };
}

/** The same payment may be in the invoice and in the card: it counts once. */
function joinPayments(billPayments: BankPayment[], cardPayments: BankPayment[]): BankPayment[] {
  const free = [...billPayments];
  return [...billPayments, ...cardPayments.filter(payment => !takePayment(free, payment))];
}

function isPayment(transaction: Transaction): boolean {
  return transaction.amount < 0 && isInvoicePaymentTransaction(transaction.description, transaction.category);
}

function asPayment(transaction: Transaction): Transaction {
  return {
    ...transaction,
    type: 'transferencia',
    typeConfirmed: true,
    category: PAYMENT_CATEGORY,
    categoryConfirmed: true,
  };
}

// --- Choosing accounts and dates ------------------------------------------

/** The day after the last item already here, or the 1st, two months ago, when there is none. */
export function suggestCutoff(existingDates: string[], today: string): string {
  // Future installments say nothing about up to when the files were imported.
  const last = existingDates.filter(date => date <= today).sort().at(-1);
  if (last) return addDays(last, 1);
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 3, 1)).toISOString().slice(0, 10);
}

/** First day to ask the bank for. */
export function readFrom(link: BankLink, purchases: CardPurchase[]): string {
  if (!link.lastSyncedAt) return link.cutoff;
  const provisional = purchases
    .filter(purchase => purchase.provisional && purchase.externalAccountId === link.id)
    .map(purchase => purchase.date);
  const from = [addDays(link.lastSyncedAt.slice(0, 10), -REREAD_DAYS), ...provisional].sort()[0];
  return from < link.cutoff ? link.cutoff : from;
}

/**
 * Accounts of a connection that no longer exists and fed the same card or bank: reconnecting
 * creates new ids for everything, and what came from them must not enter again.
 */
export function findReplacedAccounts(link: BankLink, links: BankLink[], liveIds: ReadonlySet<string>): string[] {
  const replaced = links.filter(
    other =>
      other.id !== link.id &&
      !other.ignored &&
      !liveIds.has(other.id) &&
      other.kind === link.kind &&
      (link.kind === 'card' ? other.cardId === link.cardId : other.bankName === link.bankName),
  );
  return [...new Set([...(link.replaces ?? []), ...replaced.flatMap(other => [other.id, ...(other.replaces ?? [])])])];
}

/** A link still good to use: its card may have been removed meanwhile. */
export function isUsableLink(link: BankLink, cards: CardAccount[]): boolean {
  if (link.ignored) return true;
  return link.kind === 'bank' ? Boolean(link.bankName) : cards.some(card => card.id === link.cardId);
}

/** Records a deleted item so the next sync does not bring it back. */
export function withIgnoredItem(
  links: BankLink[],
  item: { externalId?: string; externalAccountId?: string },
): BankLink[] {
  const { externalId, externalAccountId } = item;
  if (!externalId) return links;
  return links.map(link =>
    link.id === externalAccountId && !link.ignoredIds.includes(externalId)
      ? { ...link, ignoredIds: [...link.ignoredIds, externalId] }
      : link,
  );
}

// --- Building and refreshing items ----------------------------------------

/** Local id made from the bank's: two devices syncing the same item create the same record. */
const localId = (externalId: string) => `bank:${externalId}`;

function buildTransaction(entry: BankEntry, link: BankLink, rules: CategoryRule[]): Transaction {
  const type = categorizeTransaction(entry.description, entry.amount);
  const transaction: Transaction = {
    id: localId(entry.id),
    date: entry.date,
    description: entry.description,
    amount: entry.amount,
    // The bank says it is the account: "cartão" in the text is a debit purchase.
    type: type === 'credito' ? 'debito' : type,
    category: guessCategory(entry.description, rules),
    bank: link.bankName!,
    typeConfirmed: true,
    externalId: entry.id,
    externalAccountId: link.id,
  };
  return entry.amount < 0 && isInvoicePaymentText(entry.searchText) ? asPayment(transaction) : transaction;
}

function buildPurchase(entry: BankEntry, link: BankLink, card: CardAccount, rules: CategoryRule[]): CardPurchase {
  return buildCardPurchase(
    {
      id: localId(entry.id),
      cardId: card.id,
      cardName: card.name,
      bankName: card.bankName,
      date: entry.date,
      description: entry.description,
      amount: entry.amount,
      category: guessCategory(entry.description, rules),
      sourceFormat: 'bank',
      sourceName: link.institution,
      externalId: entry.id,
      externalAccountId: link.id,
      ...(entry.pending ? { provisional: true as const } : {}),
      ...(entry.amount < 0 ? { refund: true as const } : {}),
      ...(entry.billId ? { billId: entry.billId } : {}),
    },
    card,
  );
}

/** What the person (or a rule) already settled stays; only "Outros" is guessed again. */
function keepCategory(existing: { category: string; categoryConfirmed?: boolean }, fresh: string): string {
  return existing.category !== UNKNOWN_CATEGORY || existing.categoryConfirmed ? existing.category : fresh;
}

function refreshTransaction(existing: Transaction, fresh: Transaction): Transaction {
  const next: Transaction = {
    ...existing,
    date: fresh.date,
    description: fresh.description,
    amount: fresh.amount,
    bank: fresh.bank,
    category: keepCategory(existing, fresh.category),
    externalId: fresh.externalId,
    externalAccountId: fresh.externalAccountId,
  };
  if (Math.sign(existing.amount) !== Math.sign(fresh.amount)) {
    next.type = fresh.type;
    next.category = fresh.category;
  }
  return next;
}

function refreshPurchase(existing: CardPurchase, fresh: CardPurchase): CardPurchase {
  const samePlace = existing.date === fresh.date && existing.cardId === fresh.cardId;
  const next: CardPurchase = {
    ...existing,
    cardId: fresh.cardId,
    cardName: fresh.cardName,
    bankName: fresh.bankName,
    date: fresh.date,
    description: fresh.description,
    amount: fresh.amount,
    category: keepCategory(existing, fresh.category),
    cycleMonth: samePlace ? existing.cycleMonth : fresh.cycleMonth,
    paymentMonth: samePlace ? existing.paymentMonth : fresh.paymentMonth,
    externalId: fresh.externalId,
    externalAccountId: fresh.externalAccountId,
  };
  if (!samePlace) delete next.installmentShift;
  // Settled once, never provisional again: provisional items may be removed.
  if (!fresh.provisional) delete next.provisional;
  if (fresh.refund) next.refund = true;
  else delete next.refund;
  if (fresh.billId) next.billId = fresh.billId;
  return next;
}

interface SyncedItem {
  id: string;
  externalId?: string;
  externalAccountId?: string;
}

/**
 * Pairs what came with what is here: first by the bank's id, then as a multiset by the same
 * key used for files. The second step only looks at items without an owner (files) or of
 * this account and the ones it replaces, so equal items of two live accounts both stay.
 */
function reconcile<T extends SyncedItem>(
  existing: T[],
  incoming: T[],
  link: BankLink,
  keyOf: (item: T) => string,
): { pairs: Array<{ existing: T; fresh: T }>; added: T[] } {
  const byExternalId = new Map(existing.filter(item => item.externalId).map(item => [item.externalId!, item]));
  const pairs: Array<{ existing: T; fresh: T }> = [];
  const rest: T[] = [];
  for (const fresh of incoming) {
    const known = byExternalId.get(fresh.externalId!);
    if (known) pairs.push({ existing: known, fresh });
    else rest.push(fresh);
  }

  const taken = new Set(pairs.map(pair => pair.existing.id));
  const owners = new Set<string | undefined>([undefined, link.id, ...(link.replaces ?? [])]);
  const pool = existing.filter(item => !taken.has(item.id) && owners.has(item.externalAccountId));
  const merged = mergeImported(pool, rest, keyOf);
  const byKey = new Map<string, T[]>();
  for (const item of pool) byKey.set(keyOf(item), [...(byKey.get(keyOf(item)) ?? []), item]);
  for (const fresh of merged.skipped) {
    const twin = byKey.get(keyOf(fresh))?.shift();
    if (twin) pairs.push({ existing: twin, fresh });
  }
  return { pairs, added: merged.added };
}

// --- Removed by the person ------------------------------------------------

/**
 * The bank may send a removed purchase under a new id (reconnected account, or one that came
 * from a file). Each removal holds back one new purchase with the same content. The ones
 * already held back by their id do not count twice.
 */
function withoutRemoved(
  added: CardPurchase[],
  deletions: Deletion[],
  ignored: CardPurchase[],
): CardPurchase[] {
  const left = new Map<string, number>();
  const count = (key: string, amount: number) => left.set(key, (left.get(key) ?? 0) + amount);
  for (const { key } of deletions) if (key) count(key, 1);
  for (const purchase of ignored) count(cardPurchaseKey(purchase), -1);
  return added.filter(purchase => {
    const key = cardPurchaseKey(purchase);
    if ((left.get(key) ?? 0) <= 0) return true;
    count(key, -1);
    return false;
  });
}

// --- The plan -------------------------------------------------------------

/** What was deleted meanwhile stays deleted, even if the choice was made before. */
function mergeLinks(current: BankLink[], chosen: BankLink[]): BankLink[] {
  const byId = new Map(current.map(link => [link.id, link]));
  for (const link of chosen) {
    const existing = byId.get(link.id);
    byId.set(link.id, {
      ...link,
      ignoredIds: [...new Set([...(existing?.ignoredIds ?? []), ...link.ignoredIds])],
    });
  }
  return [...byId.values()];
}

/** An open invoice may come zeroed until the bank closes it: then it is as good as absent. */
function isUsableBill(bill: BankBillReading, cutoff: string, today: string): boolean {
  const stillOpen = (bill.closeDate ?? bill.dueDate) >= today;
  return bill.dueDate >= cutoff && !(bill.total <= 0 && stillOpen);
}

/** The bills after this reading; a bill read again with a new id takes the place of the old one. */
function mergeBills(current: BankBill[], fresh: BankBill[]): { bills: BankBill[]; newIds: Map<string, string> } {
  const freshIds = new Set(fresh.map(bill => bill.id));
  const newIds = new Map<string, string>();
  for (const old of current) {
    if (freshIds.has(old.id)) continue;
    const heir = fresh.find(bill => bill.cardId === old.cardId && daysApart(bill.dueDate, old.dueDate) <= SAME_BILL_DAYS);
    if (heir) newIds.set(old.id, heir.id);
  }
  return { bills: [...current.filter(bill => !freshIds.has(bill.id) && !newIds.has(bill.id)), ...fresh], newIds };
}

export function planBankSync(data: BankSyncData, input: BankSyncInput): BankSyncPlan {
  const cards = [...data.cards, ...input.newCards.filter(card => !data.cards.some(other => other.id === card.id))];
  const links = mergeLinks(data.links, input.links);
  const updatedTransactions = new Map<string, Transaction>();
  const updatedPurchases = new Map<string, CardPurchase>();
  const removedPurchaseIds = new Set<string>();
  const accounts: AccountPlan[] = [];
  let bills = data.bills;

  /** Items to consider: known ones always, new ones only if they may enter. */
  function select(entries: BankEntry[], link: BankLink, knownIds: ReadonlySet<string>, skipped: SkippedCounts) {
    const ignoredIds = new Set(link.ignoredIds);
    return entries.filter(entry => {
      if (cents(entry.amount) === 0) return false;
      if (knownIds.has(entry.id)) return true;
      if (ignoredIds.has(entry.id)) skipped.ignored += 1;
      else if (entry.date < link.cutoff) skipped.beforeCutoff += 1;
      else return true;
      return false;
    });
  }

  const knownTransactions = new Set(data.transactions.flatMap(item => item.externalId ?? []));
  const knownPurchases = new Set(data.purchases.flatMap(item => item.externalId ?? []));
  const paymentsByCard = new Map<string, BankPayment[]>();

  for (const raw of input.readings) {
    // Pages may overlap: a repeated id counts once, before anything is matched by value.
    const reading = { ...raw, entries: [...new Map(raw.entries.map(entry => [entry.id, entry])).values()] };
    const index = links.findIndex(link => link.id === reading.accountId);
    const link = links[index];
    if (!link || link.ignored || !isUsableLink(link, cards)) continue;
    const plan: AccountPlan = {
      link,
      newTransactions: [],
      newPurchases: [],
      bills: [],
      updated: 0,
      replaced: 0,
      provisionalKept: 0,
      skipped: { known: 0, beforeCutoff: 0, ignored: 0, cardPayments: 0, scheduled: 0, foreign: reading.foreign },
    };
    accounts.push(plan);

    if (link.kind === 'bank') {
      const happened = reading.entries.filter(entry => !entry.pending);
      plan.skipped.scheduled = reading.entries.length - happened.length;
      const incoming = select(happened, link, knownTransactions, plan.skipped).map(entry =>
        buildTransaction(entry, link, data.rules),
      );
      const { pairs, added } = reconcile(data.transactions, incoming, link, transactionKey);
      for (const { existing, fresh } of pairs) {
        const next = refreshTransaction(existing, fresh);
        if (sameRecord(existing, next)) plan.skipped.known += 1;
        else {
          updatedTransactions.set(existing.id, next);
          plan.updated += 1;
        }
      }
      plan.newTransactions = added;
    } else {
      const card = cards.find(item => item.id === link.cardId)!;
      const usable = reading.bills
        .filter(bill => isUsableBill(bill, link.cutoff, input.today))
        .map(bill => ({ ...bill, cardId: card.id }));
      const before = new Map(bills.map(bill => [bill.id, bill]));
      plan.bills = usable.filter(bill => !before.has(bill.id) || !sameRecord(before.get(bill.id)!, bill));
      const merged = mergeBills(bills, usable);
      bills = merged.bills;
      for (const purchase of data.purchases) {
        const billId = purchase.billId && merged.newIds.get(purchase.billId);
        if (billId) updatedPurchases.set(purchase.id, { ...purchase, billId });
      }

      const counted = bills.filter(bill => bill.cardId === card.id);
      const leftOut = reading.bills.filter(bill => !bills.some(kept => kept.id === bill.id));
      const billPayments = [...counted, ...leftOut].flatMap(bill => bill.payments);
      const { payments, purchases } = splitCardEntries(
        reading.entries.filter(entry => entry.date >= link.cutoff || knownPurchases.has(entry.id)),
        billPayments,
      );
      plan.skipped.cardPayments = payments.length;
      plan.skipped.beforeCutoff = reading.entries.length - payments.length - purchases.length;

      const incoming = select(purchases, link, knownPurchases, plan.skipped).map(entry =>
        buildPurchase(entry, link, card, data.rules),
      );
      const current = data.purchases.map(purchase => updatedPurchases.get(purchase.id) ?? purchase);
      const { pairs, added } = reconcile(current, incoming, link, cardPurchaseKey);
      const returned = new Set(pairs.map(pair => pair.existing.id));
      for (const { existing, fresh } of pairs) {
        const next = refreshPurchase(existing, fresh);
        if (sameRecord(existing, next)) plan.skipped.known += 1;
        else {
          updatedPurchases.set(existing.id, next);
          plan.updated += 1;
        }
      }
      const ignored = purchases
        .filter(entry => link.ignoredIds.includes(entry.id) && !knownPurchases.has(entry.id))
        .map(entry => buildPurchase(entry, link, card, data.rules));
      plan.newPurchases = withoutRemoved(added, data.deletions ?? [], ignored);
      plan.skipped.ignored += added.length - plan.newPurchases.length;

      const gone = data.purchases.filter(
        purchase =>
          purchase.provisional &&
          purchase.externalAccountId === link.id &&
          purchase.date >= reading.from &&
          !returned.has(purchase.id),
      );
      // Nothing came, or not everything: silence is not proof that a purchase is gone.
      if (reading.upToDate && !reading.billsFailed && reading.entries.length > 0) {
        for (const purchase of gone) {
          removedPurchaseIds.add(purchase.id);
          updatedPurchases.delete(purchase.id);
        }
        plan.replaced = gone.length;
      } else {
        plan.provisionalKept = gone.length;
      }

      const recent = addDays(input.today, -KEEP_PAYMENTS_DAYS);
      const freshPayments = payments.map(entry => ({ id: entry.id, date: entry.date, amount: Math.abs(entry.amount) }));
      const freshIds = new Set(freshPayments.map(payment => payment.id));
      const cardPayments = [
        ...(link.cardPayments ?? []).filter(payment => !freshIds.has(payment.id)),
        ...freshPayments,
      ].filter(payment => payment.date >= recent);
      plan.link = links[index] = { ...link, cardPayments };
      // The payment of an invoice that is not in the app stays an expense: it is all there is of it.
      const cycles = new Set(data.purchases.filter(item => item.cardId === card.id).map(item => item.cycleMonth));
      const invoicesHere = leftOut.filter(bill => cycles.has(getCycleMonthForDueDate(bill.dueDate, card)));
      paymentsByCard.set(
        card.id,
        joinPayments([...counted, ...invoicesHere].flatMap(bill => bill.payments), cardPayments),
      );
    }

    if (reading.upToDate && reading.entries.length > 0) {
      const last = links[index].lastSyncedAt;
      const lastSyncedAt = last && last > reading.dataUntil ? last : reading.dataUntil;
      plan.link = links[index] = { ...links[index], lastSyncedAt };
    }
  }

  // Cards that were not read now still have what was synced before.
  for (const link of links) {
    if (link.kind !== 'card' || link.ignored || !link.cardId || paymentsByCard.has(link.cardId)) continue;
    const billPayments = bills.filter(bill => bill.cardId === link.cardId).flatMap(bill => bill.payments);
    paymentsByCard.set(link.cardId, joinPayments(billPayments, link.cardPayments ?? []));
  }

  const paymentMatches = matchPayments(
    [...paymentsByCard.values()].flat(),
    data.transactions.map(transaction => updatedTransactions.get(transaction.id) ?? transaction),
    accounts,
  );

  return {
    accounts,
    paymentMatches,
    data: { updatedTransactions, updatedPurchases, removedPurchaseIds, cards, links, bills },
  };
}

/**
 * Finds the money that went out to pay an invoice, by value and date. Each payment explains
 * at most one item. New items are changed in the plan; the ones already here are returned.
 */
function matchPayments(payments: BankPayment[], existing: Transaction[], accounts: AccountPlan[]): Transaction[] {
  const free = [...payments];
  const fresh = accounts.flatMap(account => account.newTransactions);
  // Known payments (by text, by the person or by an earlier sync) use up theirs first.
  for (const transaction of [...existing, ...fresh]) if (isPayment(transaction)) takePayment(free, transaction);

  const open = [
    ...fresh.map(transaction => ({ transaction, isNew: true })),
    // "Crédito" is already out of the expenses; a confirmed category is the person's answer.
    ...existing
      .filter(transaction => !transaction.categoryConfirmed && transaction.type !== 'credito')
      .map(transaction => ({ transaction, isNew: false })),
  ].filter(({ transaction }) => transaction.amount < 0 && !isPayment(transaction));

  const options = free
    .flatMap(payment =>
      open
        .filter(({ transaction }) => cents(transaction.amount) === cents(payment.amount))
        .map(item => ({ ...item, payment, distance: daysApart(item.transaction.date, payment.date) })),
    )
    .filter(option => option.distance <= PAYMENT_WINDOW_DAYS)
    .sort((a, b) => a.distance - b.distance);

  const usedPayments = new Set<BankPayment>();
  const matched = new Set<string>();
  const matches: Transaction[] = [];
  for (const { transaction, isNew, payment } of options) {
    if (usedPayments.has(payment) || matched.has(transaction.id)) continue;
    usedPayments.add(payment);
    matched.add(transaction.id);
    if (!isNew) matches.push(transaction);
  }
  for (const account of accounts) {
    account.newTransactions = account.newTransactions.map(item => (matched.has(item.id) ? asPayment(item) : item));
  }
  return matches;
}

// --- Saving ---------------------------------------------------------------

/**
 * Applies the sync to the data as it is now, not as it was in the preview: running it twice,
 * or after another device synced, adds nothing again. `unchecked` has the ids of the items
 * the person left out.
 */
export function commitBankSync(
  data: BankSyncData,
  input: BankSyncInput,
  unchecked: ReadonlySet<string>,
): { data: BankSyncData; summary: BankSyncSummary } {
  const plan = planBankSync(data, input);
  const { updatedTransactions, updatedPurchases, removedPurchaseIds } = plan.data;
  const isKept = (item: { id: string }) => !unchecked.has(item.id);

  const newTransactions = plan.accounts.flatMap(account => account.newTransactions).filter(isKept);
  const newPurchases = plan.accounts.flatMap(account => account.newPurchases).filter(isKept);
  const matchIds = new Set(plan.paymentMatches.map(transaction => transaction.id));

  const transactions = data.transactions.map(original => {
    const transaction = updatedTransactions.get(original.id) ?? original;
    if (!matchIds.has(transaction.id)) return transaction;
    // The answer "it is not a payment" is kept, so the question does not come back.
    return isKept(transaction) ? asPayment(transaction) : { ...transaction, categoryConfirmed: true };
  });
  const purchases = data.purchases
    .filter(purchase => !removedPurchaseIds.has(purchase.id))
    .map(purchase => updatedPurchases.get(purchase.id) ?? purchase);

  let links = plan.data.links;
  for (const account of plan.accounts) {
    for (const item of [...account.newTransactions, ...account.newPurchases]) {
      if (!isKept(item)) links = withIgnoredItem(links, item);
    }
  }

  const sum = (pick: (account: AccountPlan) => number) => plan.accounts.reduce((total, item) => total + pick(item), 0);
  return {
    data: {
      transactions: [...transactions, ...newTransactions],
      purchases: [...purchases, ...newPurchases],
      cards: [...plan.data.cards].sort((a, b) => a.name.localeCompare(b.name)),
      rules: data.rules,
      links,
      bills: plan.data.bills,
      ...(data.deletions ? { deletions: data.deletions } : {}),
    },
    summary: {
      transactions: newTransactions.length,
      purchases: newPurchases.filter(purchase => !purchase.refund).length,
      refunds: newPurchases.filter(purchase => purchase.refund).length,
      payments: newTransactions.filter(isPayment).length + plan.paymentMatches.filter(isKept).length,
      bills: sum(account => account.bills.length),
      updated: sum(account => account.updated),
      replaced: sum(account => account.replaced),
      uncategorized: [...newTransactions, ...newPurchases].filter(item => item.category === UNKNOWN_CATEGORY).length,
    },
  };
}
