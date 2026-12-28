/**
 * Reads what the provider (Pluggy) answers, already in the shape the sync rules use. What
 * matters (ids, dates, values, status) must be right or the whole answer is refused, so that
 * no transaction is ever made up; the rest may be missing or null.
 */
import { z } from 'zod';
import type { RawConnection } from './contract';
import type { BankBillReading, BankEntry } from './sync';

const BRAZIL_OFFSET_MS = 3 * 60 * 60 * 1000;

/** Day of a moment in Brasília time (GMT-3, no daylight saving), whatever the device's time zone. */
export function brazilDay(iso: string): string | null {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return Number.isNaN(Date.parse(iso)) ? null : iso;
  // Without a zone, Date.parse would use the one of the device.
  const time = Date.parse(/(Z|[+-]\d{2}:?\d{2})$/i.test(iso) ? iso : `${iso}Z`);
  return Number.isNaN(time) ? null : new Date(time - BRAZIL_OFFSET_MS).toISOString().slice(0, 10);
}

/** Due and closing dates are days, not moments: midnight UTC means that day, not the one before. */
export function calendarDay(iso: string): string | null {
  const midnight = /^(\d{4}-\d{2}-\d{2})T00:00(:00(\.0+)?)?(Z|[+-]00:?00)?$/i.exec(iso);
  return brazilDay(midnight ? midnight[1] : iso);
}

const day = (read: (iso: string) => string | null) =>
  z.string().transform((value, context) => {
    const result = read(value);
    if (result !== null) return result;
    context.addIssue({ code: 'custom', message: 'data inválida' });
    return z.NEVER;
  });

/** Not essential: anything unexpected counts as missing. */
const optionalText = z.string().nullish().catch(null);
const optionalDay = day(calendarDay).nullish().catch(null);

const id = z.string().min(1).max(200);

const transactionSchema = z.object({
  id,
  date: day(brazilDay),
  description: optionalText,
  descriptionRaw: optionalText,
  amount: z.number(),
  status: z.enum(['PENDING', 'POSTED']),
  currencyCode: optionalText,
  amountInAccountCurrency: z.number().nullish().catch(null),
  creditCardMetadata: z
    .object({
      billId: optionalText,
      installmentNumber: z.int().nullish().catch(null),
      totalInstallments: z.int().nullish().catch(null),
    })
    .nullish()
    .catch(null),
});

const transactionsSchema = z.object({ results: z.array(transactionSchema), next: z.string().nullish() });

export interface TransactionPage {
  entries: BankEntry[];
  /** Purchases in another currency without the value in reais: they cannot be used. */
  foreign: number;
  /** Cursor of the next page, or null in the last one. */
  after: string | null;
}

/** Null when the answer is not in the expected format. */
export function parseTransactions(body: unknown): TransactionPage | null {
  const parsed = transactionsSchema.safeParse(body);
  if (!parsed.success) return null;

  const entries: BankEntry[] = [];
  let foreign = 0;
  for (const item of parsed.data.results) {
    let amount = item.amount;
    if (item.currencyCode && item.currencyCode.toUpperCase() !== 'BRL') {
      if (typeof item.amountInAccountCurrency !== 'number') {
        foreign += 1;
        continue;
      }
      amount = Math.sign(item.amount) * Math.abs(item.amountInAccountCurrency);
    }
    const description = item.description?.trim() || item.descriptionRaw?.trim() || 'Sem descrição';
    const { billId, installmentNumber: number, totalInstallments: total } = item.creditCardMetadata ?? {};
    const installment = number && total && total >= 2 && number >= 1 && number <= total ? { number, total } : null;
    entries.push({
      id: item.id,
      date: item.date,
      description,
      searchText: `${description} ${item.descriptionRaw ?? ''}`.trim(),
      amount: Math.round(amount * 100) / 100,
      pending: item.status === 'PENDING',
      ...(billId ? { billId } : {}),
      ...(installment ? { installment } : {}),
    });
  }

  const next = parsed.data.next;
  if (!next) return { entries, foreign, after: null };
  // "next" is a ready query string; only its cursor is used, the rest we already know.
  const after = new URLSearchParams(next.slice(next.indexOf('?') + 1)).get('after');
  return after ? { entries, foreign, after } : null;
}

const billSchema = z.object({
  id,
  dueDate: day(calendarDay).nullish(),
  billClosingDate: optionalDay,
  totalAmount: z.number().nullish(),
  payments: z
    .array(z.object({ paymentDate: optionalDay, amount: z.number().nullish().catch(null) }))
    .nullish()
    .catch(null),
});

const billsSchema = z.object({
  results: z.array(billSchema),
  totalPages: z.int().min(0).nullish().catch(null),
});

export interface BillPage {
  bills: BankBillReading[];
  /** Bills that came without due date or total. */
  incomplete: number;
  totalPages: number;
}

/** Null when the answer is not in the expected format. */
export function parseBills(body: unknown): BillPage | null {
  const parsed = billsSchema.safeParse(body);
  if (!parsed.success) return null;
  const bills: BankBillReading[] = [];
  let incomplete = 0;
  for (const bill of parsed.data.results) {
    if (!bill.dueDate || typeof bill.totalAmount !== 'number') {
      incomplete += 1;
      continue;
    }
    bills.push({
      id: bill.id,
      dueDate: bill.dueDate,
      ...(bill.billClosingDate ? { closeDate: bill.billClosingDate } : {}),
      total: Math.round(bill.totalAmount * 100) / 100,
      payments: (bill.payments ?? []).flatMap((payment, index) =>
        payment.paymentDate && payment.amount
          ? [{ id: `${bill.id}:${index}`, date: payment.paymentDate, amount: Math.abs(payment.amount) }]
          : [],
      ),
    });
  }
  return { bills, incomplete, totalPages: parsed.data.totalPages ?? 1 };
}

/** An account or card offered for linking. */
export interface BankAccount {
  id: string;
  kind: 'bank' | 'card';
  institution: string;
  name: string;
  lastDigits: string | null;
  dueDay: number | null;
  closingDay: number | null;
  /** COMPE code of the bank, when the account informs it (cards do not). */
  bankCode?: string;
  /** The other name of the account, when there are two. */
  altName?: string;
}

export type ConnectionProblem = 'expired' | 'expiring' | 'not-updated';

export interface BankConnection {
  position: number;
  institution: string;
  /** The bank's data is fresh: only then a pending item that is gone may be replaced. */
  upToDate: boolean;
  /** Moment of the bank's data, or null when it was not informed. */
  lastUpdatedAt: string | null;
  consentExpiresAt: string | null;
  problem: ConnectionProblem | null;
  accounts: BankAccount[];
}

const itemSchema = z.object({
  status: z.string(),
  executionStatus: optionalText,
  lastUpdatedAt: optionalText,
  consentExpiresAt: optionalText,
  connector: z.object({ name: optionalText }).nullish().catch(null),
  error: z.object({ code: optionalText }).nullish().catch(null),
});

const accountSchema = z.object({
  id,
  type: z.string(),
  name: optionalText,
  marketingName: optionalText,
  number: optionalText,
  bankCode: z.string().regex(/^\d{3}$/).nullish().catch(null),
  creditData: z.object({ balanceDueDate: optionalDay, balanceCloseDate: optionalDay }).nullish().catch(null),
});

const EXPIRING_SOON_MS = 30 * 24 * 60 * 60 * 1000;

function timeOf(value: string | null | undefined): number | null {
  const time = value ? Date.parse(value) : NaN;
  return Number.isNaN(time) ? null : time;
}

function findProblem(item: z.infer<typeof itemSchema>, now: number): ConnectionProblem | null {
  const expires = timeOf(item.consentExpiresAt);
  const codes = [item.error?.code, item.executionStatus];
  if (codes.includes('USER_AUTHORIZATION_EXPIRED') || (expires !== null && expires <= now)) return 'expired';
  if (item.status === 'LOGIN_ERROR') return 'expired';
  if (item.status !== 'UPDATED') return 'not-updated';
  return expires !== null && expires - now < EXPIRING_SOON_MS ? 'expiring' : null;
}

const dayOfMonth = (date: string | null | undefined) => (date ? Number(date.slice(8, 10)) : null);

/** Null when the answer is not in the expected format. */
export function parseConnection(raw: Extract<RawConnection, { item: unknown }>, now: Date): BankConnection | null {
  const item = itemSchema.safeParse(raw.item);
  const accounts = z.array(accountSchema).safeParse(raw.accounts);
  if (!item.success || !accounts.success) return null;
  const institution = item.data.connector?.name?.trim() || `Conexão ${raw.position}`;
  const problem = findProblem(item.data, now.getTime());
  return {
    position: raw.position,
    institution,
    upToDate: item.data.status === 'UPDATED' && problem !== 'expired',
    lastUpdatedAt: timeOf(item.data.lastUpdatedAt) === null ? null : item.data.lastUpdatedAt!,
    consentExpiresAt: timeOf(item.data.consentExpiresAt) === null ? null : item.data.consentExpiresAt!,
    problem,
    // Loans, investments and the like are not part of this sync.
    accounts: accounts.data
      .filter(account => account.type === 'BANK' || account.type === 'CREDIT')
      .map(account => {
        const [name = institution, altName] = [account.marketingName?.trim(), account.name?.trim()].filter(
          (text): text is string => Boolean(text),
        );
        return {
          id: account.id,
          kind: account.type === 'CREDIT' ? 'card' : 'bank',
          institution,
          name,
          lastDigits: account.number?.replace(/\D/g, '').slice(-4) || null,
          dueDay: dayOfMonth(account.creditData?.balanceDueDate),
          closingDay: dayOfMonth(account.creditData?.balanceCloseDate),
          ...(account.bankCode ? { bankCode: account.bankCode } : {}),
          ...(altName && altName !== name ? { altName } : {}),
        };
      }),
  };
}
