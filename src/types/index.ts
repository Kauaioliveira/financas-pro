export type TransactionType = 'debito' | 'pix' | 'transferencia' | 'credito' | 'entrada';

export type CardImportFormat = 'csv' | 'pdf';

/** De onde a compra veio: um arquivo ou a sincronização com o banco (que não é formato de cartão). */
export type PurchaseSourceFormat = CardImportFormat | 'bank';

export type ImportSource = 'bank_statement' | 'credit_card_statement';

export type CardPurchaseStatus = 'aberta' | 'fechada' | 'paga';

export interface Transaction {
  id: string;
  date: string;
  description: string;
  amount: number;
  type: TransactionType;
  category: string;
  bank: string;
  /**
   * The type does not come from the text: the person chose it (AI review) or the bank says it
   * is an account movement (bank sync). "Aplicar" in the rules does not recalculate it.
   */
  typeConfirmed?: boolean;
  /** Confirmed category that no rule reproduces: "Aplicar" does not send it back to "Outros". */
  categoryConfirmed?: boolean;
  /** Bank sync only: id of the transaction and of its account at the provider. */
  externalId?: string;
  externalAccountId?: string;
  /**
   * Typed or imported by the person, then recognized in the bank: the date and the description
   * stay as they were.
   */
  keepsText?: true;
}

export interface CardAccount {
  id: string;
  name: string;
  bankId: string;
  bankName: string;
  supportedFormats: CardImportFormat[];
  closingDay: number;
  dueDay: number;
  active: boolean;
  color: string;
  letter: string;
  /** The app guessed the closing day; a later sync may correct it. Gone once the person changes it. */
  closingDayEstimated?: true;
}

export interface CardPurchase {
  id: string;
  cardId: string;
  cardName: string;
  bankName: string;
  date: string;
  description: string;
  amount: number;
  category: string;
  cycleMonth: string;
  paymentMonth: string;
  status: CardPurchaseStatus;
  sourceFormat: PurchaseSourceFormat;
  sourceName: string;
  /** Same as in Transaction. */
  categoryConfirmed?: boolean;
  /** Same as in Transaction. */
  externalId?: string;
  externalAccountId?: string;
  /** Same as in Transaction. */
  keepsText?: true;
  /** Number of the installment, when the bank informs it apart from the description. */
  installment?: { number: number; total: number };
  /** Still pending at the bank (open invoice, future installment): the next sync may replace it. */
  provisional?: true;
  /** Money back: lowers the invoice. Always read the value with purchaseValue(). */
  refund?: true;
  /** Official invoice this purchase belongs to (BankBill.id). */
  billId?: string;
  /** Installment printed with the original purchase date: months from the date's invoice to its own. */
  installmentShift?: number;
}

export interface CardInvoice {
  id: string;
  cardId: string;
  cardName: string;
  bankName: string;
  cycleMonth: string;
  paymentMonth: string;
  closeDate: string;
  dueDate: string;
  purchases: CardPurchase[];
  total: number;
  paid: boolean;
  status: CardPurchaseStatus;
  /** Total and dates come from the bank, not from the purchases. */
  official?: true;
  /** Official total minus the purchases: charges, previous balance or what was not imported. */
  adjustment?: number;
  /** Paid invoice that keeps the dates it had when the card's days changed. */
  keptDates?: { closeDate: string; dueDate: string };
}

/** Payment of an invoice, as seen on the card side. */
export interface BankPayment {
  id: string;
  date: string;
  amount: number;
}

/** An account of the bank sync and what it feeds here. The id is the account id at the provider. */
export interface BankLink {
  id: string;
  kind: 'bank' | 'card';
  institution: string;
  lastDigits: string | null;
  /** The person chose not to bring this account. */
  ignored?: true;
  /** Card that receives the purchases (kind "card"). */
  cardId?: string;
  /** Name in the bank list, as written in Transaction.bank (kind "bank"). */
  bankName?: string;
  /** Nothing before this day enters, so what was imported from files is not repeated. */
  cutoff: string;
  /** Moment up to which the bank's data was fully read, or null before the first time. */
  lastSyncedAt: string | null;
  /** Transactions the person unticked or deleted: they do not come back. */
  ignoredIds: string[];
  /** Accounts of an older connection to the same place, whose ids no longer exist. */
  replaces?: string[];
  /** Recent invoice payments seen on the card itself, to recognize them in the account later. */
  cardPayments?: BankPayment[];
}

/** Official invoice of a card. The id is the bill id at the provider. */
export interface BankBill {
  id: string;
  cardId: string;
  dueDate: string;
  closeDate?: string;
  total: number;
  payments: BankPayment[];
}

/** Mark of a purchase or card removed by the person, so no merge or sync brings it back. */
export interface Deletion {
  /** "card:<id>" or "purchase:<id>". */
  id: string;
  /** Content of a removed purchase (cardPurchaseKey). */
  key?: string;
}

export interface MonthSummary {
  month: string;
  totalDebito: number;
  totalPix: number;
  totalTransferencia: number;
  totalFaturas: number;
  totalGastos: number;
  totalEntradas: number;
  totalCartaoAberto: number;
}

export interface ExpenseBreakdownItem {
  label: string;
  amount: number;
  share: number;
  count: number;
}

export interface ExpenseBreakdown {
  byCategory: ExpenseBreakdownItem[];
  byType: ExpenseBreakdownItem[];
  topMerchants: ExpenseBreakdownItem[];
  largestCategory: ExpenseBreakdownItem | null;
  total: number;
}

export interface CardExpenseBreakdown {
  month: string;
  invoiceBreakdown: ExpenseBreakdown;
  openBreakdown: ExpenseBreakdown;
  afterClosingCount: number;
  afterClosingTotal: number;
}

export interface MonthComparisonSummary {
  currentTotal: number;
  previousTotal: number;
  deltaAmount: number;
  deltaPercent: number;
  direction: 'up' | 'down' | 'flat';
}

export interface CardMonthSnapshot {
  month: string;
  invoicesToPay: CardInvoice[];
  upcomingInvoices: CardInvoice[];
  openPurchases: CardPurchase[];
  currentOpenTotal: number;
  totalInvoicesToPay: number;
}

export interface AppState {
  transactions: Transaction[];
  cards: CardAccount[];
  cardPurchases: CardPurchase[];
  invoices: CardInvoice[];
}

export interface CategoryRule {
  id: string;
  matchText: string;
  category: string;
  enabled: boolean;
}

/** Teto mensal de gastos de uma categoria. O id deriva da categoria (ver budgetId). */
export interface CategoryBudget {
  id: string;
  category: string;
  limit: number;
}

export type TabType = 'dashboard' | 'transacoes' | 'importar' | 'credito' | 'orcamento' | 'regras';
