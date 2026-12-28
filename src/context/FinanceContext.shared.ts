import { createContext } from 'react';
import type {
  BankBill,
  BankLink,
  CardAccount,
  CardExpenseBreakdown,
  CardInvoice,
  CardMonthSnapshot,
  CardPurchase,
  CategoryBudget,
  CategoryRule,
  Deletion,
  ExpenseBreakdown,
  ExpenseBreakdownItem,
  MonthSummary,
  MonthComparisonSummary,
  Transaction,
} from '../types';
import type { CardImportMergeResult, ImportMergeResult } from '../utils/importMerge';
import type { ReviewResult, ReviewRow } from '../lib/ai/review';
import type { Reallocation } from '../utils/reallocate';
import type { BankSyncInput, BankSyncSummary } from '../lib/bank/sync';

export interface FinanceContextType {
  transactions: Transaction[];
  cardAccounts: CardAccount[];
  cardPurchases: CardPurchase[];
  cardInvoices: CardInvoice[];
  rules: CategoryRule[];
  setRules: (rules: CategoryRule[]) => void;
  budgets: CategoryBudget[];
  /** Define o teto mensal de uma categoria; null ou 0 remove. */
  setBudget: (category: string, limit: number | null) => void;
  /** Gastos do mês por categoria: saídas em conta mais faturas que vencem no mês. */
  getMonthCategoryTotals: (month: string) => ExpenseBreakdownItem[];
  /** `include`: ids reconhecidos no que veio do banco que a pessoa mandou entrar assim mesmo. */
  addTransactions: (newTransactions: Transaction[], include?: ReadonlySet<string>) => ImportMergeResult;
  addCardAccount: (card: CardAccount) => void;
  /** Mudar fechamento ou vencimento reorganiza as compras; as faturas pagas só se pedido. */
  updateCardAccount: (card: CardAccount, options?: { includePaid?: boolean }) => void;
  /** O que mudaria nas faturas com os dias novos do cartão, sem gravar. */
  previewCardUpdate: (card: CardAccount, options?: { includePaid?: boolean }) => Reallocation;
  /** Exclui uma compra de cartão. Ela não volta na fusão entre aparelhos nem na sincronização. */
  removeCardPurchase: (purchaseId: string) => void;
  /** Exclui o cartão com as compras e faturas dele. */
  removeCard: (cardId: string) => void;
  removeTransaction: (id: string) => void;
  updateTransaction: (transaction: Transaction) => void;
  addCardPurchases: (purchases: CardPurchase[], include?: ReadonlySet<string>) => CardImportMergeResult;
  markInvoicePaid: (invoiceId: string, paid: boolean) => void;
  replaceTransactions: (transactions: Transaction[]) => void;
  reapplyCategories: () => void;
  /** Aplica o que foi marcado na revisão das sugestões da IA (categorias, regras e tipos). */
  applyCategoryReview: (rows: ReviewRow[]) => Pick<ReviewResult, 'categorized' | 'retyped' | 'rulesSaved'>;
  /** Contas ligadas à sincronização com o banco (só no modo nuvem). */
  bankLinks: BankLink[];
  /** Faturas oficiais trazidas do banco. */
  bankBills: BankBill[];
  /** Compras e cartões excluídos. */
  deletions: Deletion[];
  /** Grava de uma vez o que foi lido do banco, menos os itens desmarcados. */
  applyBankSync: (input: BankSyncInput, unchecked: ReadonlySet<string>) => BankSyncSummary;
  clearAll: () => void;
  exportFinanceBackup: () => string;
  importFinanceBackup: (jsonString: string) => void;
  getMonthSummary: (month: string) => MonthSummary;
  getMonthExpenseBreakdown: (month: string) => ExpenseBreakdown;
  getCardExpenseBreakdown: (month: string) => CardExpenseBreakdown;
  getMonthComparison: (month: string) => MonthComparisonSummary;
  getAvailableMonths: () => string[];
  getCardMonthSnapshot: (month: string) => CardMonthSnapshot;
  getCardInvoicesByMonth: (month: string) => CardInvoice[];
  /** Message of the last failed save, or null. Edits stay in memory and pending until a save succeeds. */
  saveError: string | null;
  retrySave: () => void;
}

export const FinanceContext = createContext<FinanceContextType | null>(null);
