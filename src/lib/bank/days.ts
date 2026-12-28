/**
 * Closing and due days of a card, from what the bank sends. In Open Finance the closing date
 * does not come in the account, so it is deduced from which invoice each purchase fell in.
 */
import { getCardCycleMonth, getCycleMonthForDueDate } from '../../utils/credit';
import { parseInstallment } from '../../utils/installments';
import type { BankBillReading, BankEntry } from './sync';

export type DayOrigin = 'bank' | 'bills' | 'purchases' | 'estimate';

export interface ClosingDay {
  day: number;
  origin: DayOrigin;
  /** False when what the bank sends says the card cannot close on this day. */
  accepts: (day: number) => boolean;
}

/** Days between closing and due date that cards use. Outside this, a candidate is noise. */
const MIN_GAP = 3;
const MAX_GAP = 20;
const USUAL_GAP = 7;
/** Candidates farther apart than this do not point to one day. */
const MAX_SPREAD = 5;
/** Recent bills looked at: older ones may be from before a change of date. */
const RECENT_BILLS = 6;

const dayOf = (date: string) => Number(date.slice(8, 10));
/** Distance between two days of a month, going around its end. */
export function dayDistance(a: number, b: number): number {
  const straight = Math.abs(a - b);
  return Math.min(straight, 31 - straight);
}

/** The most repeated day; a tie goes to the most recent. A weekend moves one, not most of them. */
function usualDay(datesNewestFirst: string[]): number | null {
  const days = datesNewestFirst.slice(0, RECENT_BILLS).map(dayOf);
  const count = (day: number) => days.filter(other => other === day).length;
  return days.length > 0 ? days.reduce((best, day) => (count(day) > count(best) ? day : best)) : null;
}

const newestFirst = (bills: BankBillReading[]) => [...bills].sort((a, b) => b.dueDate.localeCompare(a.dueDate));

/** Due day: the one of the account, or the usual one of the invoices. */
export function deriveDueDay(
  accountDueDay: number | null | undefined,
  bills: BankBillReading[],
): { day: number; origin: DayOrigin } | null {
  if (accountDueDay) return { day: accountDueDay, origin: 'bank' };
  const day = usualDay(newestFirst(bills).map(bill => bill.dueDate));
  return day ? { day, origin: 'bills' } : null;
}

export function estimateClosingDay(dueDay: number): number {
  return ((dueDay - USUAL_GAP - 1 + 30) % 30) + 1;
}

/**
 * Closing days consistent with the invoice of each purchase. Installments are left out: they
 * carry the date of the original purchase, months before their invoice.
 */
function daysFromPurchases(entries: BankEntry[], bills: BankBillReading[], dueDay: number) {
  const dueDates = new Map(bills.map(bill => [bill.id, bill.dueDate]));
  const purchases = entries.flatMap(entry => {
    const dueDate = entry.billId ? dueDates.get(entry.billId) : undefined;
    const installment = entry.installment ?? parseInstallment(entry.description);
    return dueDate && entry.amount > 0 && !installment ? [{ date: entry.date, dueDate }] : [];
  });
  // With a single invoice there is no cut between two to observe.
  if (new Set(purchases.map(purchase => purchase.dueDate)).size < 2) return null;

  const scores = Array.from({ length: 31 }, (_, index) => index + 1)
    .filter(day => {
      const gap = (((dueDay - day) % 30) + 30) % 30;
      return gap >= MIN_GAP && gap <= MAX_GAP;
    })
    .map(day => {
      const card = { closingDay: day, dueDay };
      const misses = purchases.filter(
        purchase => getCardCycleMonth(purchase.date, day) !== getCycleMonthForDueDate(purchase.dueDate, card),
      ).length;
      return { day, misses };
    });
  const best = Math.min(...scores.map(score => score.misses));
  // A purchase posted late falls in the next invoice; many of them mean another explanation.
  if (best * 5 > purchases.length) return null;
  return scores.filter(score => score.misses === best).map(score => score.day);
}

/** Days covered by the smallest stretch of the month that holds all of them. */
function spread(sorted: number[]): number {
  const gaps = sorted.map((day, index) => (index === 0 ? day + 31 - sorted[sorted.length - 1] : day - sorted[index - 1]));
  return 31 - Math.max(...gaps);
}

/**
 * The bank's date, else the closing of the invoices, else deduced from the purchases, else a
 * week before the due day.
 */
export function deriveClosingDay(
  accountClosingDay: number | null | undefined,
  bills: BankBillReading[],
  entries: BankEntry[],
  dueDay: number,
): ClosingDay {
  // A day of difference is a weekend, not another date.
  const near = (day: number, origin: DayOrigin): ClosingDay => ({
    day,
    origin,
    accepts: other => dayDistance(other, day) <= 1,
  });
  if (accountClosingDay) return near(accountClosingDay, 'bank');
  const written = usualDay(newestFirst(bills).flatMap(bill => bill.closeDate ?? []));
  if (written) return near(written, 'bills');

  const estimate = estimateClosingDay(dueDay);
  const candidates = daysFromPurchases(entries, bills, dueDay);
  if (!candidates) return { day: estimate, origin: 'estimate', accepts: () => true };
  const day = candidates.reduce((best, other) =>
    dayDistance(other, estimate) < dayDistance(best, estimate) ? other : best,
  );
  return {
    day,
    origin: spread(candidates) <= MAX_SPREAD ? 'purchases' : 'estimate',
    accepts: other => candidates.includes(other),
  };
}
