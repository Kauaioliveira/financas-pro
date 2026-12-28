import { useState, useEffect, useCallback, useRef } from 'react';
import type { ReactNode } from 'react';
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
  MonthSummary,
  MonthComparisonSummary,
  Transaction,
} from '../types';
import { createVaultSaver } from '../lib/vault';
import type { VaultSaverStatus, VaultStore } from '../lib/vault';
import {
  categorizeTransaction,
  getTypeLabel,
  guessCategory,
  isInvoicePaymentTransaction,
  reapplyCategory,
  renameLegacyCategory,
} from '../utils/categorize';
import { mergeImportedCardPurchases, mergeImportedTransactions } from '../utils/importMerge';
import type { CardImportMergeResult, ImportMergeResult } from '../utils/importMerge';
import {
  applyPurchaseStatuses,
  getInvoiceStatus,
  placeOnOfficialBills,
  recalculateInvoices,
} from '../utils/credit';
import { adjustmentEntries, createExpenseBreakdown, purchaseEntries, sumEntries } from '../utils/breakdown';
import { FinanceContext } from './FinanceContext.shared';
import { removeCard as removeCardData, removeCardPurchase as removeCardPurchaseData } from '../utils/cardDeletion';
import type { CardData } from '../utils/cardDeletion';
import { changesDays, reallocateCard } from '../utils/reallocate';
import { budgetId } from '../utils/budget';
import { applyReview } from '../lib/ai/review';
import type { ReviewRow } from '../lib/ai/review';
import { commitBankSync, withIgnoredItem } from '../lib/bank/sync';
import type { BankSyncInput } from '../lib/bank/sync';
import { mergeCategoryItems } from '../utils/projection';

function getPreviousMonth(month: string): string {
  const [year, monthValue] = month.split('-').map(Number);
  const date = new Date(year, monthValue - 2, 1);
  const previousYear = date.getFullYear();
  const previousMonth = `${date.getMonth() + 1}`.padStart(2, '0');
  return `${previousYear}-${previousMonth}`;
}

function newRuleId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/** Itens que o leitor deixou em "Outros" passam pelas regras salvas já na importação. */
function withSavedRules<T extends { description: string; category: string }>(
  items: T[],
  rules: CategoryRule[]
): T[] {
  return items.map(item => {
    if (item.category !== 'Outros') return item;
    const category = guessCategory(item.description, rules);
    return category === item.category ? item : { ...item, category };
  });
}

function safeArray<T>(val: unknown): T[] {
  return Array.isArray(val) ? val : [];
}

/**
 * Troca o nome antigo da categoria pelo atual (ver renameLegacyCategory).
 * Roda ao abrir o cofre e ao importar backup, porque categoria é dado gravado:
 * sem isso, o que foi importado antes dos acentos viraria uma segunda categoria
 * com o mesmo significado.
 */
function withRenamedCategories<T extends { category: string }>(items: T[]): T[] {
  return items.map(item => {
    const category = renameLegacyCategory(item.category);
    return category === item.category ? item : { ...item, category };
  });
}

/** Renomeia a categoria do teto e recalcula o id; mantém um teto por id. */
function withRenamedBudgets(budgets: CategoryBudget[]): CategoryBudget[] {
  const byId = new Map<string, CategoryBudget>();
  for (const budget of budgets) {
    const category = renameLegacyCategory(budget.category);
    const id = budgetId(category);
    if (!byId.has(id)) byId.set(id, { ...budget, category, id });
  }
  return Array.from(byId.values());
}

export interface VaultLoadErrorActions {
  error: Error;
  /** Reads the vault again with the same session. */
  retry: () => void;
  /**
   * Keeps a copy of the vault that does not open, then replaces the data with a
   * backup (JSON produced by the backup importer). Throws if the copy fails.
   */
  restoreBackup: (json: string) => Promise<void>;
}

type LoadState = { status: 'loading' } | { status: 'ready' } | { status: 'error'; error: Error };

function saveErrorMessage(status: VaultSaverStatus): string | null {
  return status.state === 'error' ? status.error.message : null;
}

export function FinanceProvider({
  children,
  store,
  renderLoadError,
}: {
  children: ReactNode;
  /** Vault storage of the session. Mount one FinanceProvider per user (key by user id). */
  store: VaultStore;
  /** Screen shown when the vault exists but does not open. Nothing is ever saved in that state. */
  renderLoadError?: (actions: VaultLoadErrorActions) => ReactNode;
}) {
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [cardAccounts, setCardAccounts] = useState<CardAccount[]>([]);
  const [storedCardPurchases, setStoredCardPurchases] = useState<CardPurchase[]>([]);
  const [storedInvoices, setStoredInvoices] = useState<CardInvoice[]>([]);
  const [rules, setRules] = useState<CategoryRule[]>([]);
  const [budgets, setBudgets] = useState<CategoryBudget[]>([]);
  const [bankLinks, setBankLinks] = useState<BankLink[]>([]);
  const [bankBills, setBankBills] = useState<BankBill[]>([]);
  const [deletions, setDeletions] = useState<Deletion[]>([]);
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saver] = useState(() => createVaultSaver(store));
  const [saveError, setSaveError] = useState<string | null>(null);
  const storeRef = useRef(store);
  const loaded = loadState.status === 'ready';

  const applyData = useCallback((data: Record<string, unknown>, backupShape = false) => {
    setTransactions(withRenamedCategories(safeArray<Transaction>(data.transactions)));
    setCardAccounts(safeArray(data.cards));
    setStoredCardPurchases(
      withRenamedCategories(safeArray<CardPurchase>(backupShape ? data.cardPurchases : data.card_purchases))
    );
    setStoredInvoices(safeArray(data.invoices));
    if (!backupShape || data.rules !== undefined) {
      setRules(withRenamedCategories(safeArray<CategoryRule>(data.rules)));
    }
    if (!backupShape || data.budgets !== undefined) {
      setBudgets(withRenamedBudgets(safeArray<CategoryBudget>(data.budgets)));
    }
    // Um backup sem isso (antigo) zera as ligações com o banco: elas falariam de lançamentos
    // que o backup não tem, e a próxima sincronização deixaria um buraco.
    setBankLinks(safeArray(backupShape ? data.bankLinks : data.bank_links));
    setBankBills(safeArray(backupShape ? data.bankBills : data.bank_bills));
    setDeletions(safeArray(data.deletions));
  }, []);

  // Load the vault once per mount (or per explicit retry). A new store for the same
  // user (recovery kit renewal re-encrypts the vault with a new key) must not reload:
  // the in-memory state is current and the saver writes it through the new store.
  useEffect(() => {
    let cancelled = false;
    storeRef.current.load().then(
      data => {
        if (cancelled) return;
        applyData(data);
        setLoadState({ status: 'ready' });
      },
      (err: unknown) => {
        if (cancelled) return;
        // Never mark as loaded: the persist effect below only saves when loaded.
        setLoadState({
          status: 'error',
          error: err instanceof Error ? err : new Error('Não foi possível abrir os dados.'),
        });
      },
    );
    return () => { cancelled = true; };
  }, [loadAttempt, applyData]);

  useEffect(() => {
    storeRef.current = store;
    saver.setStore(store);
  }, [saver, store]);

  useEffect(() => saver.subscribe(status => setSaveError(saveErrorMessage(status))), [saver]);

  // Cloud: newer data from another device reached this device. Apply it only when
  // nothing here is waiting to be saved and nothing changed while it was read;
  // otherwise the local edits are saved on their old base and the sync reports a
  // conflict instead of anything being overwritten.
  useEffect(() => {
    if (!loaded || !store.subscribeRemote || !store.reloadRemote) return;
    let active = true;
    const unsubscribe = store.subscribeRemote(() => {
      void (async () => {
        await saver.flush();
        if (!active || saver.getStatus().state !== 'idle') return;
        const revision = saver.getRevision();
        let remote: Awaited<ReturnType<NonNullable<VaultStore['reloadRemote']>>> = null;
        try {
          remote = await store.reloadRemote!();
        } catch {
          return; // unreadable: keep what is on screen; the sync already reported it
        }
        if (!active || !remote || saver.getRevision() !== revision) return;
        remote.accept();
        applyData(remote.data);
      })();
    });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [loaded, store, saver, applyData]);

  // Persist vault data on changes (debounced). Only after a successful load.
  useEffect(() => {
    if (!loaded) return;
    saver.schedule({
      transactions,
      cards: cardAccounts,
      card_purchases: storedCardPurchases,
      invoices: storedInvoices,
      rules,
      budgets,
      bank_links: bankLinks,
      bank_bills: bankBills,
      deletions,
    });
  }, [
    loaded,
    saver,
    store,
    transactions,
    cardAccounts,
    storedCardPurchases,
    storedInvoices,
    rules,
    budgets,
    bankLinks,
    bankBills,
    deletions,
  ]);

  // Pending edits are written, not dropped: when the page is hidden and when the
  // provider unmounts (sign out, lock). The saver uses the latest store, and a
  // store whose key is no longer the account's refuses to write.
  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState === 'hidden') void saver.flush();
    }
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      void saver.flush();
    };
  }, [saver]);

  const retrySave = useCallback(() => {
    void saver.retry();
  }, [saver]);

  const retryLoad = useCallback(() => {
    setLoadState({ status: 'loading' });
    setLoadAttempt(n => n + 1);
  }, []);

  const restoreBackupOverUnreadable = useCallback(async (json: string) => {
    const data = JSON.parse(json) as Record<string, unknown>;
    await store.preserveUnreadable();
    applyData(data, true);
    setLoadState({ status: 'ready' });
  }, [store, applyData]);

  const placedPurchases = placeOnOfficialBills(storedCardPurchases, cardAccounts, bankBills);
  const cardInvoices = recalculateInvoices(cardAccounts, placedPurchases, storedInvoices, bankBills);
  const cardPurchases = applyPurchaseStatuses(placedPurchases, cardInvoices);

  const addTransactions = useCallback(
    (newTransactions: Transaction[], include?: ReadonlySet<string>): ImportMergeResult => {
      const result = mergeImportedTransactions(transactions, withSavedRules(newTransactions, rules), include);
      if (result.added.length > 0) {
        setTransactions(prev => {
          const ids = new Set(prev.map(transaction => transaction.id));
          return [...prev, ...result.added.filter(transaction => !ids.has(transaction.id))];
        });
      }
      return result;
    },
    [transactions, rules]
  );

  const addCardAccount = useCallback((card: CardAccount) => {
    setCardAccounts(prev => {
      const withoutSameId = prev.filter(existing => existing.id !== card.id);
      return [...withoutSameId, card].sort((a, b) => a.name.localeCompare(b.name));
    });
  }, []);

  const previewCardUpdate = useCallback(
    (card: CardAccount, options?: { includePaid?: boolean }) =>
      reallocateCard(
        { cards: cardAccounts, purchases: storedCardPurchases, invoices: storedInvoices, bills: bankBills },
        card,
        options
      ),
    [cardAccounts, storedCardPurchases, storedInvoices, bankBills]
  );

  const updateCardAccount = useCallback(
    (card: CardAccount, options?: { includePaid?: boolean }) => {
      const previous = cardAccounts.find(existing => existing.id === card.id);
      if (previous && changesDays(previous, card)) {
        const next = previewCardUpdate(card, options);
        setStoredCardPurchases(next.purchases);
        setStoredInvoices(next.invoices);
      }
      setCardAccounts(prev =>
        prev
          .map(existing => (existing.id === card.id ? card : existing))
          .sort((a, b) => a.name.localeCompare(b.name))
      );
    },
    [cardAccounts, previewCardUpdate]
  );

  const applyCardData = useCallback((next: CardData) => {
    setCardAccounts(next.cards);
    setStoredCardPurchases(next.purchases);
    setStoredInvoices(next.invoices);
    setBankBills(next.bills);
    setBankLinks(next.links);
    setDeletions(next.deletions);
  }, []);

  const cardData = useCallback(
    (): CardData => ({
      cards: cardAccounts,
      purchases: storedCardPurchases,
      invoices: storedInvoices,
      bills: bankBills,
      links: bankLinks,
      deletions,
    }),
    [cardAccounts, storedCardPurchases, storedInvoices, bankBills, bankLinks, deletions]
  );

  const removeCardPurchase = useCallback(
    (purchaseId: string) => applyCardData(removeCardPurchaseData(cardData(), purchaseId)),
    [applyCardData, cardData]
  );

  const removeCard = useCallback(
    (cardId: string) => applyCardData(removeCardData(cardData(), cardId)),
    [applyCardData, cardData]
  );

  const addCardPurchases = useCallback(
    (incomingPurchases: CardPurchase[], include?: ReadonlySet<string>): CardImportMergeResult => {
      // Com a fatura oficial aplicada, para a parcela do banco ser comparada na fatura certa.
      const stored = placeOnOfficialBills(storedCardPurchases, cardAccounts, bankBills);
      const result = mergeImportedCardPurchases(stored, withSavedRules(incomingPurchases, rules), include);
      if (result.added.length > 0) {
        setStoredCardPurchases(prev => {
          const ids = new Set(prev.map(purchase => purchase.id));
          return [...prev, ...result.added.filter(purchase => !ids.has(purchase.id))];
        });
      }
      return result;
    },
    [storedCardPurchases, cardAccounts, bankBills, rules]
  );

  const markInvoicePaid = useCallback((invoiceId: string, paid: boolean) => {
    const sourceInvoice = cardInvoices.find(invoice => invoice.id === invoiceId);
    if (!sourceInvoice) return;
    const nextInvoice = { ...sourceInvoice, paid };
    nextInvoice.status = getInvoiceStatus(nextInvoice);
    const invoices = [...storedInvoices.filter(invoice => invoice.id !== invoiceId), nextInvoice];
    const card = cardAccounts.find(item => item.id === sourceInvoice.cardId);
    // Desmarcada, a fatura que guardava datas volta a seguir os dias do cartão, com as compras.
    if (!paid && sourceInvoice.keptDates && card) {
      const next = reallocateCard(
        { cards: cardAccounts, purchases: storedCardPurchases, invoices, bills: bankBills },
        card
      );
      setStoredCardPurchases(next.purchases);
      setStoredInvoices(next.invoices);
      return;
    }
    setStoredInvoices(invoices);
  }, [cardInvoices, storedInvoices, cardAccounts, storedCardPurchases, bankBills]);

  const removeTransaction = useCallback((id: string) => {
    setTransactions(prev => prev.filter(transaction => transaction.id !== id));
    // O que veio do banco e foi apagado não pode voltar na próxima sincronização.
    const removed = transactions.find(transaction => transaction.id === id);
    if (removed) setBankLinks(prev => withIgnoredItem(prev, removed));
  }, [transactions]);

  const updateTransaction = useCallback((transaction: Transaction) => {
    setTransactions(prev => prev.map(item => (item.id === transaction.id ? transaction : item)));
  }, []);

  const replaceTransactions = useCallback((newList: Transaction[]) => {
    setTransactions(newList);
  }, []);

  const reapplyCategories = useCallback(() => {
    setTransactions(prev =>
      prev.map(transaction => ({
        ...transaction,
        type: transaction.typeConfirmed
          ? transaction.type
          : categorizeTransaction(transaction.description, transaction.amount),
        category: reapplyCategory(transaction, rules),
      }))
    );
    setStoredCardPurchases(prev =>
      prev.map(purchase => ({
        ...purchase,
        category: reapplyCategory(purchase, rules),
      }))
    );
  }, [rules]);

  // Faturas e totais são derivados deste estado a cada render: trocar o tipo aqui já
  // recalcula tudo pelo mesmo caminho das outras edições.
  const applyCategoryReview = useCallback(
    (rows: ReviewRow[]) => {
      const result = applyReview({ transactions, purchases: storedCardPurchases, rules }, rows, newRuleId);
      setTransactions(result.transactions);
      setStoredCardPurchases(result.purchases);
      setRules(result.rules);
      return { categorized: result.categorized, retyped: result.retyped, rulesSaved: result.rulesSaved };
    },
    [transactions, storedCardPurchases, rules]
  );

  const applyBankSync = useCallback(
    (input: BankSyncInput, unchecked: ReadonlySet<string>) => {
      const result = commitBankSync(
        {
          transactions,
          purchases: storedCardPurchases,
          cards: cardAccounts,
          rules,
          links: bankLinks,
          bills: bankBills,
          invoices: storedInvoices,
          deletions,
        },
        input,
        unchecked
      );
      setTransactions(result.data.transactions);
      setStoredCardPurchases(result.data.purchases);
      setCardAccounts(result.data.cards);
      setBankLinks(result.data.links);
      setBankBills(result.data.bills);
      setStoredInvoices(result.data.invoices!);
      return result.summary;
    },
    [transactions, storedCardPurchases, cardAccounts, rules, bankLinks, bankBills, storedInvoices, deletions]
  );

  const clearAll = useCallback(() => {
    setTransactions([]);
    setCardAccounts([]);
    setStoredCardPurchases([]);
    setStoredInvoices([]);
    setRules([]);
    setBudgets([]);
    setBankLinks([]);
    setBankBills([]);
    setDeletions([]);
  }, []);

  const setBudget = useCallback((category: string, limit: number | null) => {
    const id = budgetId(category);
    setBudgets(prev => {
      const others = prev.filter(budget => budget.id !== id);
      if (limit === null || !Number.isFinite(limit) || limit <= 0) return others;
      return [...others, { id, category: category.trim(), limit }].sort((a, b) =>
        a.category.localeCompare(b.category)
      );
    });
  }, []);

  const exportFinanceBackup = useCallback((): string => {
    return JSON.stringify({
      transactions,
      cards: cardAccounts,
      cardPurchases: storedCardPurchases,
      invoices: storedInvoices,
      rules,
      budgets,
      bankLinks,
      bankBills,
      deletions,
      exportDate: new Date().toISOString(),
    }, null, 2);
  }, [transactions, cardAccounts, storedCardPurchases, storedInvoices, rules, budgets, bankLinks, bankBills, deletions]);

  const importFinanceBackup = useCallback((jsonString: string) => {
    applyData(JSON.parse(jsonString), true);
  }, [applyData]);

  const getCardInvoicesByMonth = useCallback(
    (month: string) => cardInvoices.filter(invoice => invoice.paymentMonth === month),
    [cardInvoices]
  );

  const getMonthExpenseTransactions = useCallback(
    (month: string) =>
      transactions.filter(
        transaction =>
          transaction.date.startsWith(month) &&
          transaction.type !== 'credito' &&
          transaction.amount < 0 &&
          !isInvoicePaymentTransaction(transaction.description, transaction.category)
      ),
    [transactions]
  );

  const getMonthInvoiceEntries = useCallback(
    (month: string) => {
      const invoices = getCardInvoicesByMonth(month);
      return [
        ...purchaseEntries(invoices.flatMap(invoice => invoice.purchases), 'Cartão'),
        ...adjustmentEntries(invoices, 'Cartão'),
      ];
    },
    [getCardInvoicesByMonth]
  );

  const getOpenPurchasesForMonth = useCallback(
    (month: string) => cardPurchases.filter(purchase => purchase.paymentMonth > month && purchase.status !== 'paga'),
    [cardPurchases]
  );

  /** Compras abertas e o ajuste das faturas oficiais que ainda vão vencer. */
  const getOpenEntries = useCallback(
    (month: string) => [
      ...purchaseEntries(getOpenPurchasesForMonth(month), 'Cartão aberto'),
      ...adjustmentEntries(
        cardInvoices.filter(invoice => invoice.paymentMonth > month && !invoice.paid),
        'Cartão aberto'
      ),
    ],
    [cardInvoices, getOpenPurchasesForMonth]
  );

  const getCardMonthSnapshot = useCallback(
    (month: string): CardMonthSnapshot => {
      const invoicesToPay = cardInvoices.filter(invoice => invoice.paymentMonth === month);
      const upcomingInvoices = cardInvoices.filter(invoice => invoice.paymentMonth > month && !invoice.paid);
      const openPurchases = getOpenPurchasesForMonth(month);

      return {
        month,
        invoicesToPay,
        upcomingInvoices,
        openPurchases,
        currentOpenTotal: sumEntries(getOpenEntries(month)),
        totalInvoicesToPay: invoicesToPay.reduce((sum, invoice) => sum + invoice.total, 0),
      };
    },
    [cardInvoices, getOpenPurchasesForMonth, getOpenEntries]
  );

  const getMonthSummary = useCallback(
    (month: string): MonthSummary => {
      const monthTransactions = transactions.filter(
        transaction => transaction.date.startsWith(month) && transaction.type !== 'credito'
      );
      const expenseTransactions = getMonthExpenseTransactions(month);
      const invoicesToPay = getCardInvoicesByMonth(month);
      const snapshot = getCardMonthSnapshot(month);

      const totalDebito = expenseTransactions
        .filter(transaction => transaction.type === 'debito')
        .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
      const totalPix = expenseTransactions
        .filter(transaction => transaction.type === 'pix')
        .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
      const totalTransferencia = expenseTransactions
        .filter(transaction => transaction.type === 'transferencia')
        .reduce((sum, transaction) => sum + Math.abs(transaction.amount), 0);
      const totalFaturas = invoicesToPay.reduce((sum, invoice) => sum + invoice.total, 0);
      const totalGastos = totalDebito + totalPix + totalTransferencia + totalFaturas;
      const totalEntradas = monthTransactions
        .filter(transaction => transaction.amount > 0)
        .reduce((sum, transaction) => sum + transaction.amount, 0);

      return {
        month,
        totalDebito,
        totalPix,
        totalTransferencia,
        totalFaturas,
        totalGastos,
        totalEntradas,
        totalCartaoAberto: snapshot.currentOpenTotal,
      };
    },
    [transactions, getCardInvoicesByMonth, getCardMonthSnapshot, getMonthExpenseTransactions]
  );

  const getMonthExpenseBreakdown = useCallback(
    (month: string): ExpenseBreakdown => {
      const entries = getMonthExpenseTransactions(month).map(transaction => ({
        category: transaction.category,
        description: transaction.description,
        amount: Math.abs(transaction.amount),
        // Mesmo rotulo do selo da transacao, para o grafico "Como gastei" nao
        // divergir da lista.
        type: getTypeLabel(transaction.type),
      }));
      return createExpenseBreakdown(entries);
    },
    [getMonthExpenseTransactions]
  );

  const getCardExpenseBreakdown = useCallback(
    (month: string): CardExpenseBreakdown => {
      const openEntries = getOpenEntries(month);

      return {
        month,
        invoiceBreakdown: createExpenseBreakdown(getMonthInvoiceEntries(month)),
        openBreakdown: createExpenseBreakdown(openEntries),
        afterClosingCount: getOpenPurchasesForMonth(month).length,
        afterClosingTotal: sumEntries(openEntries),
      };
    },
    [getMonthInvoiceEntries, getOpenPurchasesForMonth, getOpenEntries]
  );

  const getMonthCategoryTotals = useCallback(
    (month: string) =>
      mergeCategoryItems([
        getMonthExpenseBreakdown(month).byCategory,
        getCardExpenseBreakdown(month).invoiceBreakdown.byCategory,
      ]),
    [getMonthExpenseBreakdown, getCardExpenseBreakdown]
  );

  const getMonthComparison = useCallback(
    (month: string): MonthComparisonSummary => {
      const currentTotal = getMonthSummary(month).totalGastos;
      const previousTotal = getMonthSummary(getPreviousMonth(month)).totalGastos;
      const deltaAmount = currentTotal - previousTotal;
      const deltaPercent =
        previousTotal > 0 ? (deltaAmount / previousTotal) * 100 : currentTotal > 0 ? 100 : 0;
      const direction = deltaAmount === 0 ? 'flat' : deltaAmount > 0 ? 'up' : 'down';

      return { currentTotal, previousTotal, deltaAmount, deltaPercent, direction };
    },
    [getMonthSummary]
  );

  const getAvailableMonths = useCallback((): string[] => {
    const months = new Set<string>();
    for (const transaction of transactions) {
      if (transaction.type === 'credito') continue;
      months.add(transaction.date.slice(0, 7));
    }
    for (const invoice of cardInvoices) {
      months.add(invoice.paymentMonth);
    }
    return Array.from(months).sort().reverse();
  }, [transactions, cardInvoices]);

  if (loadState.status === 'error') {
    const actions = { error: loadState.error, retry: retryLoad, restoreBackup: restoreBackupOverUnreadable };
    return renderLoadError ? (
      <>{renderLoadError(actions)}</>
    ) : (
      <div className="flex h-screen items-center justify-center p-6">
        <p role="alert" className="text-sm text-rose-200">
          Não foi possível abrir seus dados neste aparelho. Nada foi apagado.
        </p>
      </div>
    );
  }

  if (!loaded) {
    return (
      <div className="flex h-screen items-center justify-center">
        <p role="status" className="text-sm text-slate-400">Desbloqueando cofre...</p>
      </div>
    );
  }

  return (
    <FinanceContext.Provider
      value={{
        transactions,
        cardAccounts,
        cardPurchases,
        cardInvoices,
        rules,
        setRules,
        budgets,
        setBudget,
        getMonthCategoryTotals,
        addTransactions,
        addCardAccount,
        updateCardAccount,
        previewCardUpdate,
        removeCardPurchase,
        removeCard,
        removeTransaction,
        updateTransaction,
        addCardPurchases,
        markInvoicePaid,
        replaceTransactions,
        reapplyCategories,
        applyCategoryReview,
        bankLinks,
        bankBills,
        deletions,
        applyBankSync,
        clearAll,
        exportFinanceBackup,
        importFinanceBackup,
        getMonthSummary,
        getMonthExpenseBreakdown,
        getCardExpenseBreakdown,
        getMonthComparison,
        getAvailableMonths,
        getCardMonthSnapshot,
        getCardInvoicesByMonth,
        saveError,
        retrySave,
      }}
    >
      {children}
    </FinanceContext.Provider>
  );
}
