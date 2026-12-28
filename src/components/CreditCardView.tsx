import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import {
  CalendarClock,
  CheckCircle2,
  CreditCard,
  FolderClock,
  Pencil,
  Plus,
  Receipt,
  Trash2,
  Upload,
} from 'lucide-react';
import { useFinance } from '../context/useFinance';
import { useImportDraft } from '../context/useImportDraft';
import type { CardAccount, CardPurchase, ExpenseBreakdown, ExpenseBreakdownItem } from '../types';
import { INVOICE_ADJUSTMENT_CATEGORY } from '../utils/breakdown';
import { purchaseValue } from '../utils/credit';
import { defaultMonth } from '../utils/projection';
import { formatCurrency, formatDate, getMonthLabel } from '../utils/parser';
import { CardAccountModal } from './CardAccountModal';
import { CardStatementImport } from './CardStatementImport';
import { ConfirmDialog } from './ConfirmDialog';

export function CreditCardView() {
  const {
    cardAccounts,
    cardInvoices,
    cardPurchases,
    addCardAccount,
    updateCardAccount,
    removeCard,
    removeCardPurchase,
    bankLinks,
    markInvoicePaid,
    getCardExpenseBreakdown,
  } = useFinance();
  const [removing, setRemoving] = useState<{ card: CardAccount } | { purchase: CardPurchase } | null>(null);
  const [expandedInvoice, setExpandedInvoice] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<CardAccount | null>(null);
  const { cardDraft, setCardDraft } = useImportDraft();
  // Reabre a importação com a pré-visualização pendente ao voltar para a aba.
  const [importState, setImportState] = useState<'closed' | 'restored' | 'opened'>(() =>
    cardDraft ? 'restored' : 'closed'
  );

  const monthOptions = useMemo(() => {
    const months = new Set<string>();
    for (const invoice of cardInvoices) months.add(invoice.paymentMonth);
    for (const purchase of cardPurchases) months.add(purchase.paymentMonth);
    return Array.from(months).sort().reverse();
  }, [cardInvoices, cardPurchases]);
  const latestMonth = defaultMonth(monthOptions);
  const [selectedMonthState, setSelectedMonth] = useState(latestMonth);
  const selectedMonth = monthOptions.includes(selectedMonthState) ? selectedMonthState : latestMonth;

  const totalOpen = useMemo(
    () => cardPurchases.filter(purchase => purchase.status !== 'paga').reduce((sum, purchase) => sum + purchaseValue(purchase), 0),
    [cardPurchases]
  );
  const totalPendingInvoices = useMemo(
    () => cardInvoices.filter(invoice => !invoice.paid).reduce((sum, invoice) => sum + invoice.total, 0),
    [cardInvoices]
  );
  const nextInvoice = cardInvoices.find(invoice => !invoice.paid);
  const selectedBreakdown = useMemo(
    () => (selectedMonth ? getCardExpenseBreakdown(selectedMonth) : null),
    [getCardExpenseBreakdown, selectedMonth]
  );
  const selectedInvoices = useMemo(
    () => cardInvoices.filter(invoice => invoice.paymentMonth === selectedMonth),
    [cardInvoices, selectedMonth]
  );
  const selectedOpenPurchases = useMemo(
    () => cardPurchases.filter(purchase => purchase.paymentMonth > selectedMonth && purchase.status !== 'paga'),
    [cardPurchases, selectedMonth]
  );

  function openNewCard() {
    setEditingCard(null);
    setEditorOpen(true);
  }

  function openEditCard(card: CardAccount) {
    setEditingCard(card);
    setEditorOpen(true);
  }

  function handleSaveCard(card: CardAccount, options?: { includePaid?: boolean }) {
    if (editingCard) updateCardAccount(card, options);
    else addCardAccount(card);
  }

  function confirmRemoval() {
    if (!removing) return;
    if ('card' in removing) {
      removeCard(removing.card.id);
      if (cardDraft?.cardId === removing.card.id) setCardDraft(null);
    } else {
      removeCardPurchase(removing.purchase.id);
    }
    setRemoving(null);
  }

  function removalDialog() {
    if (!removing) return null;
    const invoiceOf = (purchase: CardPurchase) =>
      cardInvoices.find(invoice => invoice.id === `${purchase.cardId}:${purchase.cycleMonth}`);

    if ('card' in removing) {
      const { card } = removing;
      const purchases = cardPurchases.filter(purchase => purchase.cardId === card.id);
      const invoices = cardInvoices.filter(invoice => invoice.cardId === card.id);
      const paid = invoices.filter(invoice => invoice.paid).length;
      return (
        <ConfirmDialog
          title={`Excluir o cartão ${card.name}?`}
          confirmLabel="Excluir cartão"
          onConfirm={confirmRemoval}
          onCancel={() => setRemoving(null)}
        >
          <p>
            Saem {count(purchases.length, 'compra', 'compras')} e {count(invoices.length, 'fatura', 'faturas')}
            {paid > 0 && ` (${count(paid, 'paga', 'pagas')})`}. Os gastos desses meses diminuem.
          </p>
          <p>O pagamento da fatura no extrato continua fora dos gastos.</p>
          {bankLinks.some(link => link.cardId === card.id && !link.ignored) && (
            <p>A sincronização com o banco deixa de trazer este cartão.</p>
          )}
          <p>Para desfazer, só restaurando um backup.</p>
        </ConfirmDialog>
      );
    }

    const { purchase } = removing;
    const invoice = invoiceOf(purchase);
    return (
      <ConfirmDialog
        title="Excluir esta compra?"
        confirmLabel="Excluir compra"
        onConfirm={confirmRemoval}
        onCancel={() => setRemoving(null)}
      >
        <p className="font-semibold text-slate-200 [overflow-wrap:anywhere]">
          {formatDate(purchase.date)} · {purchase.description} · {formatCurrency(purchaseValue(purchase))}
        </p>
        {invoice?.paid && <p>Ela está numa fatura paga: o gasto daquele mês muda.</p>}
        {invoice?.official && (
          <p>O total desta fatura vem do banco e não muda: a diferença passa para {INVOICE_ADJUSTMENT_CATEGORY}.</p>
        )}
        {purchase.externalId && <p>A sincronização com o banco não vai trazê-la de volta.</p>}
        <p>Para desfazer, só importando de novo o arquivo ou restaurando um backup.</p>
      </ConfirmDialog>
    );
  }

  return (
    <div className="page-wrap">
      <section className="panel-grid">
        <div className="dashboard-hero">
          <div className="relative z-10 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.34em] text-cyan-200/55">
                Módulo de cartão
              </p>
              <h2 className="font-display mt-2 sm:mt-3 text-xl sm:text-3xl xl:text-4xl font-semibold text-white">
                Ciclo real da fatura
              </h2>
              <p className="mt-2 sm:mt-4 max-w-2xl text-sm leading-6 sm:leading-7 text-slate-300 sm:text-base">
                Compras ficam separadas do caixa mensal e só entram no painel quando a fatura realmente vence.
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={() => setImportState('opened')}
                aria-expanded={importState !== 'closed'}
                className="inline-flex items-center justify-center gap-2 rounded-2xl px-5 py-3 text-sm font-semibold text-white shadow-[0_16px_36px_rgba(34,211,238,0.18)] transition hover:-translate-y-[1px] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300"
                style={{ background: 'linear-gradient(135deg, #22d3ee, #3b82f6)' }}
              >
                <Upload className="h-4 w-4" />
                Importar fatura
              </button>
              <button
                onClick={openNewCard}
                className="inline-flex items-center justify-center gap-2 rounded-2xl bg-cyan-300 px-5 py-3 text-sm font-semibold text-slate-950 shadow-[0_18px_40px_rgba(34,211,238,0.25)] transition hover:-translate-y-[1px]"
              >
                <Plus className="h-4 w-4" />
                Novo cartão
              </button>
            </div>
          </div>
        </div>

        <Metric
          icon={<CreditCard className="h-5 w-5" />}
          label="Cartões ativos"
          value={`${cardAccounts.filter(card => card.active).length}`}
          detail={`${cardAccounts.length} cadastrados`}
        />
        <Metric
          icon={<FolderClock className="h-5 w-5" />}
          label="Compras em aberto"
          value={formatCurrency(totalOpen)}
          detail={`${cardPurchases.length} compras importadas`}
        />
        <Metric
          icon={<Receipt className="h-5 w-5" />}
          label="Faturas pendentes"
          value={formatCurrency(totalPendingInvoices)}
          detail={nextInvoice ? `Próxima: ${formatDate(nextInvoice.dueDate)}` : 'Nenhuma fatura pendente'}
        />
      </section>

      {importState !== 'closed' && (
        <CardStatementImport
          key={importState}
          autoFocus={importState === 'opened'}
          onClose={() => setImportState('closed')}
        />
      )}

      <section className="dark-surface rounded-[16px] sm:rounded-[24px] p-4 sm:p-6">
        <div className="flex flex-col gap-3 sm:gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-cyan-200/55">
              Análise do cartão
            </p>
            <h3 className="font-display mt-2 text-xl sm:text-2xl font-semibold text-white">
              Onde a fatura pesa e o que ainda está aberto
            </h3>
            <p className="mt-2 text-sm leading-6 sm:leading-7 text-slate-400">
              O resumo do cartão olha o mês de pagamento da fatura e separa o que ainda não entrou no caixa.
            </p>
          </div>

          <div className="w-full lg:w-[260px]">
            <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-slate-400">
              Mês analisado
            </p>
            <select
              value={selectedMonth}
              onChange={event => setSelectedMonth(event.target.value)}
              className="dashboard-select mt-3 w-full appearance-none rounded-2xl px-4 py-3 text-sm font-semibold outline-none transition"
            >
              {monthOptions.map(month => (
                <option key={month} value={month}>
                  {getMonthLabel(month)}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-6 grid gap-4 xl:grid-cols-3">
          <HighlightMetric
            label="Fatura do mês"
            value={formatCurrency(selectedBreakdown?.invoiceBreakdown.total || 0)}
            detail={`${selectedInvoices.length} fatura${selectedInvoices.length !== 1 ? 's' : ''} neste ciclo`}
          />
          <HighlightMetric
            label="Compras abertas"
            value={formatCurrency(selectedBreakdown?.openBreakdown.total || 0)}
            detail={`${selectedOpenPurchases.length} compra${selectedOpenPurchases.length !== 1 ? 's' : ''} ainda fora do caixa`}
          />
          <HighlightMetric
            label="Após fechamento"
            value={formatCurrency(selectedBreakdown?.afterClosingTotal || 0)}
            detail={`${selectedBreakdown?.afterClosingCount || 0} compra${selectedBreakdown?.afterClosingCount !== 1 ? 's' : ''} vão para meses futuros`}
          />
        </div>

        <div className="mt-6 grid gap-4 xl:grid-cols-2">
          <BreakdownBlock
            title="Fatura do mês"
            description="O que já virou gasto do mês e vai aparecer no seu caixa."
            breakdown={selectedBreakdown?.invoiceBreakdown || emptyBreakdown()}
            tone="invoice"
          />
          <BreakdownBlock
            title="Compras abertas"
            description="O que você já comprou, mas ainda não virou gasto mensal."
            breakdown={selectedBreakdown?.openBreakdown || emptyBreakdown()}
            tone="open"
          />
        </div>
      </section>

      <section className="grid gap-4 xl:grid-cols-[0.92fr_1.08fr]">
        <div className="dark-surface rounded-[16px] sm:rounded-[24px] p-4 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-cyan-200/55">
                Cartões
              </p>
              <h3 className="font-display mt-2 text-xl sm:text-2xl font-semibold text-white">
                Cadastro e configuração
              </h3>
            </div>
          </div>

          <div className="mt-5 grid gap-3">
            {cardAccounts.length === 0 ? (
              <EmptyBlock message="Nenhum cartão cadastrado ainda. Crie o primeiro para liberar a importação de faturas." />
            ) : (
              cardAccounts.map(card => (
                <div key={card.id} className="rounded-[20px] border border-white/8 bg-white/[0.03] p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div
                        className="flex h-11 w-11 items-center justify-center rounded-2xl text-sm font-extrabold text-white shadow-md"
                        style={{ backgroundColor: card.color }}
                      >
                        {card.letter}
                      </div>
                      <div>
                        <p className="text-sm font-semibold text-white">{card.name}</p>
                        <p className="mt-1 text-xs text-slate-400">
                          {card.bankName} - fecha dia {card.closingDay} - vence dia {card.dueDay}
                        </p>
                        <p className="mt-2 text-xs text-cyan-100">
                          Formatos: {card.supportedFormats.join(' + ').toUpperCase()}
                        </p>
                      </div>
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => openEditCard(card)}
                        className="rounded-xl border border-white/10 bg-white/[0.04] p-2 text-slate-300 transition hover:bg-white/[0.08]"
                        title="Editar cartão"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setRemoving({ card })}
                        className="rounded-xl border border-white/10 bg-white/[0.04] p-2 text-slate-300 transition hover:bg-rose-500/15 hover:text-rose-200"
                        title="Excluir cartão"
                        aria-label={`Excluir cartão ${card.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="dark-surface rounded-[16px] sm:rounded-[24px] p-4 sm:p-6">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-2xl bg-cyan-400/10 text-cyan-100">
              <CalendarClock className="h-5 w-5" />
            </div>
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-cyan-200/55">
                Próxima leitura
              </p>
              <h3 className="font-display mt-2 text-xl sm:text-2xl font-semibold text-white">
                Faturas do ciclo
              </h3>
            </div>
          </div>

          <div className="mt-5 space-y-3">
            {cardInvoices.length === 0 ? (
              <EmptyBlock message="Ainda não há faturas calculadas. Use Importar fatura, no topo desta aba, para enviar o CSV ou PDF do cartão." />
            ) : (
              cardInvoices.map(invoice => {
                const expanded = expandedInvoice === invoice.id;
                return (
                  <div key={invoice.id} className="rounded-[20px] border border-white/8 bg-white/[0.03]">
                    <button
                      onClick={() => setExpandedInvoice(expanded ? null : invoice.id)}
                      className="w-full p-4 text-left"
                    >
                      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="text-sm font-semibold text-white">{invoice.cardName}</p>
                          <p className="mt-1 text-xs text-slate-400">
                            Fecha em {formatDate(invoice.closeDate)} - vence em {formatDate(invoice.dueDate)}
                          </p>
                          <p className="mt-2 text-xs text-cyan-100">
                            Fatura de {getMonthLabel(invoice.paymentMonth)}
                            {invoice.official && ' - total informado pelo banco'}
                          </p>
                        </div>
                        <div className="sm:text-right">
                          <p className="text-lg font-semibold text-white">{formatCurrency(invoice.total)}</p>
                          <p className={`mt-1 text-xs font-semibold ${invoice.paid ? 'text-emerald-200' : invoice.status === 'aberta' ? 'text-amber-100' : 'text-cyan-100'}`}>
                            {invoice.paid ? 'Fatura paga' : invoice.status === 'aberta' ? 'Ciclo ainda aberto' : 'Fatura fechada'}
                          </p>
                        </div>
                      </div>
                    </button>

                    {expanded && (
                      <div className="border-t border-white/8 px-4 pb-4">
                        <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:justify-between">
                          <button
                            onClick={() => markInvoicePaid(invoice.id, !invoice.paid)}
                            className={`rounded-2xl px-4 py-3 text-sm font-semibold transition ${
                              invoice.paid
                                ? 'border border-white/10 bg-white/[0.04] text-slate-200'
                                : 'bg-emerald-400 text-slate-950'
                            }`}
                          >
                            {invoice.paid ? 'Marcar como pendente' : 'Marcar como paga'}
                          </button>
                          <div className="text-xs text-slate-400">
                            {invoice.purchases.length} compra{invoice.purchases.length !== 1 ? 's' : ''}
                          </div>
                        </div>
                        {invoice.keptDates && (
                          <p className="mt-3 text-xs leading-5 text-slate-400">
                            Mantida como foi paga, com as datas de antes da mudança no cartão. Ao marcar como pendente,
                            as compras voltam a seguir os dias do cartão.
                          </p>
                        )}

                        <div className="mt-4 grid gap-3">
                          {invoice.purchases.map(purchase => (
                            <div key={purchase.id} className="rounded-2xl border border-white/8 bg-slate-950/35 p-3">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-white">{purchase.description}</p>
                                  <p className="mt-1 text-xs text-slate-400">
                                    {formatDate(purchase.date)} - {purchase.category}
                                    {purchaseMark(purchase)}
                                  </p>
                                </div>
                                <div className="flex items-center gap-2">
                                  <p className="text-sm font-semibold text-amber-100">{formatCurrency(purchaseValue(purchase))}</p>
                                  <button
                                    type="button"
                                    onClick={() => setRemoving({ purchase })}
                                    className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-500/15 hover:text-rose-200"
                                    title="Excluir compra"
                                    aria-label={`Excluir compra ${purchase.description}`}
                                  >
                                    <Trash2 className="h-4 w-4" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          ))}
                          {invoice.adjustment !== undefined && (
                            <div className="rounded-2xl border border-white/8 bg-slate-950/35 p-3">
                              <div className="flex items-start justify-between gap-3">
                                <div className="min-w-0">
                                  <p className="text-sm font-semibold text-white">{INVOICE_ADJUSTMENT_CATEGORY}</p>
                                  <p className="mt-1 text-xs text-slate-400">
                                    Diferença até o total do banco: encargos, saldo anterior ou compras que não estão aqui.
                                  </p>
                                </div>
                                <p className="text-sm font-semibold text-amber-100">{formatCurrency(invoice.adjustment)}</p>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        </div>
      </section>

      <section className="dark-surface rounded-[24px] p-5 sm:p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-cyan-400/10 text-cyan-100">
            <CheckCircle2 className="h-5 w-5" />
          </div>
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-cyan-200/55">
              Compras futuras
            </p>
            <h3 className="font-display mt-2 text-2xl font-semibold text-white">
              O que ainda não virou gasto do mês
            </h3>
          </div>
        </div>

        <div className="mt-5 grid gap-3">
          {cardPurchases.filter(purchase => purchase.status !== 'paga').length === 0 ? (
            <EmptyBlock message="Não há compras em aberto no momento." />
          ) : (
            cardPurchases
              .filter(purchase => purchase.status !== 'paga')
              .slice(0, 12)
              .map(purchase => (
                <div key={purchase.id} className="rounded-[20px] border border-white/8 bg-white/[0.03] p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-white">{purchase.description}</p>
                      <p className="mt-1 text-xs text-slate-400">
                        {purchase.cardName} - {formatDate(purchase.date)} - cai em {getMonthLabel(purchase.paymentMonth)}
                        {purchaseMark(purchase)}
                      </p>
                    </div>
                    <p className="text-sm font-semibold text-amber-100">{formatCurrency(purchaseValue(purchase))}</p>
                  </div>
                </div>
              ))
          )}
        </div>
      </section>

      {removalDialog()}

      {editorOpen && (
        <CardAccountModal
          key={editingCard?.id || 'new-card'}
          initialCard={editingCard}
          onClose={() => setEditorOpen(false)}
          onSave={handleSaveCard}
        />
      )}
    </div>
  );
}

function count(total: number, one: string, many: string): string {
  return `${total} ${total === 1 ? one : many}`;
}

/** Marcas de estorno e de compra ainda provisória no banco. */
function purchaseMark(purchase: CardPurchase): string {
  return `${purchase.refund ? ' - Estorno' : ''}${purchase.provisional ? ' - Provisória' : ''}`;
}

function emptyBreakdown(): ExpenseBreakdown {
  return {
    byCategory: [],
    byType: [],
    topMerchants: [],
    largestCategory: null,
    total: 0,
  };
}

function Metric({
  icon,
  label,
  value,
  detail,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <article className="metric-card">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.26em] text-slate-500">
            {label}
          </p>
          <p className="mt-4 font-display text-2xl font-semibold text-cyan-100">{value}</p>
          <p className="mt-3 text-sm leading-6 text-slate-400">{detail}</p>
        </div>
        <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-cyan-400/10 text-cyan-100">
          {icon}
        </div>
      </div>
    </article>
  );
}

function HighlightMetric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="rounded-[20px] border border-white/8 bg-white/[0.03] p-4">
      <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-slate-500">{label}</p>
      <p className="mt-3 font-display text-2xl font-semibold text-cyan-100">{value}</p>
      <p className="mt-2 text-sm text-slate-400">{detail}</p>
    </div>
  );
}

function EmptyBlock({ message }: { message: string }) {
  return (
    <div className="rounded-[20px] border border-dashed border-white/10 bg-white/[0.03] px-4 py-8 text-center text-sm text-slate-400">
      {message}
    </div>
  );
}

function BreakdownBlock({
  title,
  description,
  breakdown,
  tone,
}: {
  title: string;
  description: string;
  breakdown: ExpenseBreakdown;
  tone: 'invoice' | 'open';
}) {
  const accentClass = tone === 'invoice' ? 'text-amber-100' : 'text-cyan-100';
  const barClass = tone === 'invoice' ? 'from-amber-300 to-rose-400' : 'from-cyan-300 to-blue-400';

  return (
    <article className="rounded-[20px] border border-white/8 bg-white/[0.03] p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-white">{title}</p>
          <p className="mt-1 text-xs leading-6 text-slate-400">{description}</p>
        </div>
        <div className={`rounded-2xl border border-white/8 bg-slate-950/40 px-3 py-2 text-sm font-semibold ${accentClass}`}>
          {formatCurrency(breakdown.total)}
        </div>
      </div>

      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        <MiniInsight
          label="Maior categoria"
          value={breakdown.largestCategory?.label || 'Sem destaque'}
          hint={
            breakdown.largestCategory
              ? `${formatCurrency(breakdown.largestCategory.amount)} - ${(breakdown.largestCategory.share * 100).toFixed(0)}%`
              : 'Sem gastos suficientes'
          }
        />
        <MiniInsight
          label="Top comerciante"
          value={breakdown.topMerchants[0]?.label || 'Sem destaque'}
          hint={
            breakdown.topMerchants[0]
              ? `${formatCurrency(breakdown.topMerchants[0].amount)} no período`
              : 'Sem dados suficientes'
          }
        />
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <BreakdownList title="Por categoria" items={breakdown.byCategory} barClass={barClass} />
        <BreakdownList title="Por tipo" items={breakdown.byType} barClass={barClass} />
      </div>

      <div className="mt-4">
        <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-slate-500">
          Top 3 comerciantes
        </p>
        <div className="mt-3 grid gap-2">
          {breakdown.topMerchants.length ? (
            breakdown.topMerchants.map(item => (
              <div key={item.label} className="flex items-center justify-between gap-3 rounded-2xl border border-white/8 bg-slate-950/30 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-100">{item.label}</p>
                  <p className="mt-1 text-xs text-slate-500">{item.count} lançamento{item.count !== 1 ? 's' : ''}</p>
                </div>
                <p className={`text-sm font-semibold ${accentClass}`}>{formatCurrency(item.amount)}</p>
              </div>
            ))
          ) : (
            <div className="rounded-2xl border border-dashed border-white/10 bg-slate-950/20 px-3 py-4 text-sm text-slate-400">
              Sem dados suficientes para destacar comerciantes.
            </div>
          )}
        </div>
      </div>
    </article>
  );
}

function BreakdownList({
  title,
  items,
  barClass,
}: {
  title: string;
  items: ExpenseBreakdownItem[];
  barClass: string;
}) {
  return (
    <div className="rounded-[18px] border border-white/8 bg-slate-950/22 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-slate-500">{title}</p>
      <div className="mt-3 space-y-2.5">
        {items.length ? (
          items.slice(0, 6).map(item => (
            <div key={item.label} className="rounded-2xl border border-white/8 bg-white/[0.03] p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-slate-100">{item.label}</p>
                  <p className="mt-1 text-xs text-slate-500">{item.count} lançamento{item.count !== 1 ? 's' : ''}</p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-semibold text-slate-100">{formatCurrency(item.amount)}</p>
                  <p className="mt-1 text-xs text-slate-500">{(item.share * 100).toFixed(0)}%</p>
                </div>
              </div>
              <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/[0.06]">
                <div className={`h-full rounded-full bg-gradient-to-r ${barClass}`} style={{ width: `${Math.max(item.share * 100, 6)}%` }} />
              </div>
            </div>
          ))
        ) : (
          <div className="rounded-2xl border border-dashed border-white/10 bg-white/[0.02] px-3 py-4 text-sm text-slate-400">
            Sem gastos suficientes neste período.
          </div>
        )}
      </div>
    </div>
  );
}

function MiniInsight({
  label,
  value,
  hint,
}: {
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <div className="rounded-2xl border border-white/8 bg-slate-950/35 px-4 py-3">
      <p className="text-[10px] font-semibold uppercase tracking-[0.24em] text-slate-500">{label}</p>
      <p className="mt-2 text-sm font-semibold text-slate-100">{value}</p>
      <p className="mt-1 text-xs text-slate-500">{hint}</p>
    </div>
  );
}
