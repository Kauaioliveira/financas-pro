import { useMemo, useState } from 'react';
import { CreditCard, X } from 'lucide-react';
import type { CardAccount, CardImportFormat } from '../types';
import { BANKS, BANKS_BY_NAME } from '../data/banks';
import { useFinance } from '../context/useFinance';
import { formatCurrency, formatDate } from '../utils/parser';
import { changesDays } from '../utils/reallocate';
import type { InvoiceSide } from '../utils/reallocate';

const FORMATS: { value: CardImportFormat; label: string }[] = [
  { value: 'csv', label: 'CSV' },
  { value: 'pdf', label: 'PDF' },
];

function makeId(): string {
  return `card-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function CardAccountModal({
  initialCard,
  onClose,
  onSave,
}: {
  initialCard?: CardAccount | null;
  onClose: () => void;
  onSave: (card: CardAccount, options?: { includePaid?: boolean }) => void;
}) {
  const { previewCardUpdate } = useFinance();
  /** Cartão com dias novos à espera da confirmação do que muda nas faturas. */
  const [pending, setPending] = useState<CardAccount | null>(null);
  const [includePaid, setIncludePaid] = useState(false);
  const [name, setName] = useState(initialCard?.name || '');
  const [bankId, setBankId] = useState(initialCard?.bankId || BANKS[0]?.id || 'neon');
  const [closingDay, setClosingDay] = useState(String(initialCard?.closingDay || 10));
  const [dueDay, setDueDay] = useState(String(initialCard?.dueDay || 17));
  const [supportedFormats, setSupportedFormats] = useState<CardImportFormat[]>(
    initialCard?.supportedFormats || ['csv', 'pdf']
  );
  const [error, setError] = useState('');

  const selectedBank = useMemo(
    () => BANKS.find(bank => bank.id === bankId) || BANKS[0],
    [bankId]
  );

  if (!selectedBank) return null;

  function toggleFormat(format: CardImportFormat) {
    setSupportedFormats(prev =>
      prev.includes(format) ? prev.filter(item => item !== format) : [...prev, format]
    );
  }

  function handleSave() {
    const normalizedName = name.trim();
    const closing = Number(closingDay);
    const due = Number(dueDay);

    if (!normalizedName) {
      setError('Dê um nome para o cartão.');
      return;
    }
    if (!Number.isInteger(closing) || closing < 1 || closing > 31) {
      setError('O fechamento precisa estar entre 1 e 31.');
      return;
    }
    if (!Number.isInteger(due) || due < 1 || due > 31) {
      setError('O vencimento precisa estar entre 1 e 31.');
      return;
    }
    if (!supportedFormats.length) {
      setError('Selecione pelo menos um formato de importação.');
      return;
    }

    const card: CardAccount = {
      id: initialCard?.id || makeId(),
      name: normalizedName,
      bankId: selectedBank.id,
      bankName: selectedBank.name,
      supportedFormats,
      closingDay: closing,
      dueDay: due,
      active: initialCard?.active ?? true,
      color: selectedBank.color,
      letter: selectedBank.letter,
      // Dia estimado que a pessoa não mexeu continua podendo ser corrigido pelo banco.
      ...(initialCard?.closingDayEstimated && initialCard.closingDay === closing ? { closingDayEstimated: true } : {}),
    };

    if (initialCard && changesDays(initialCard, card)) {
      const affectsSomething = [false, true].some(paid => {
        const { changes, held } = previewCardUpdate(card, { includePaid: paid });
        return changes.length > 0 || held > 0;
      });
      if (affectsSomething) {
        setIncludePaid(false);
        setPending(card);
        return;
      }
    }
    save(card);
  }

  function save(card: CardAccount, options?: { includePaid?: boolean }) {
    onSave(card, options);
    onClose();
  }

  const preview = pending ? previewCardUpdate(pending, { includePaid }) : null;
  const touchesPaid =
    pending !== null &&
    (includePaid || (preview?.held ?? 0) > 0 || previewCardUpdate(pending, { includePaid: true }).changes.some(c => c.paid));

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6">
      <div className="absolute inset-0 bg-slate-950/76 backdrop-blur-sm" onClick={onClose} />
      <div className="dark-surface animate-scale-in relative max-h-[90dvh] w-full overflow-y-auto rounded-t-[28px] p-5 sm:max-h-[calc(100dvh-3rem)] sm:max-w-xl sm:rounded-[24px] sm:p-6">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-cyan-500/12 text-cyan-200 ring-1 ring-inset ring-cyan-400/18">
            <CreditCard className="h-5 w-5" />
          </div>
          <div className="flex-1">
            <p className="text-[11px] font-semibold uppercase tracking-[0.28em] text-cyan-200/55">
              Cartão
            </p>
            <h3 className="font-display mt-2 text-2xl font-semibold text-[color:var(--app-fg-strong)]">
              {initialCard ? 'Editar cartão' : 'Novo cartão'}
            </h3>
            <p className="mt-2 text-sm leading-7 text-slate-400">
              Configure o ciclo real da fatura para o app jogar os gastos no mês certo.
            </p>
          </div>
          <button onClick={onClose} className="shell-icon-button h-10 w-10 rounded-xl" title="Fechar">
            <X className="h-4 w-4" />
          </button>
        </div>

        {preview && pending && (
          <div className="mt-6 text-sm leading-6 text-slate-300">
            <h4 className="font-semibold text-white">O que muda nas faturas</h4>
            <p role="status" className="mt-2">
              {preview.moved === 0
                ? 'Nenhuma compra muda de fatura.'
                : preview.moved === 1
                  ? '1 compra muda de fatura.'
                  : `${preview.moved} compras mudam de fatura.`}
              {preview.held > 0 &&
                (preview.held === 1
                  ? ' 1 compra fica onde está porque envolve uma fatura paga.'
                  : ` ${preview.held} compras ficam onde estão porque envolvem faturas pagas.`)}
            </p>
            {preview.changes.length > 0 && (
              <ul aria-label="Faturas que mudam" className="mt-3 max-h-60 space-y-2 overflow-y-auto">
                {preview.changes.map(change => (
                  <li key={change.id} className="rounded-xl border border-white/8 bg-slate-950/35 px-3 py-2">
                    {sideText(change.before)} <span aria-label="passa a">→</span> {sideText(change.after)}
                    {change.paid && <span className="ml-2 font-semibold text-amber-100">Fatura paga</span>}
                  </li>
                ))}
              </ul>
            )}
            {touchesPaid && (
              <label className="mt-3 flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={includePaid}
                  onChange={event => setIncludePaid(event.target.checked)}
                  className="mt-1.5 h-4 w-4 flex-shrink-0 rounded accent-cyan-400"
                />
                <span>
                  Reorganizar também as faturas pagas. Sem marcar, elas ficam como estão: compras, valor e datas.
                </span>
              </label>
            )}
            <p className="mt-3 text-slate-400">Fatura informada pelo banco mantém o total e as datas dele.</p>
            <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button
                type="button"
                onClick={() => setPending(null)}
                className="rounded-2xl border border-white/10 bg-white/[0.04] px-5 py-3 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08]"
              >
                Voltar
              </button>
              <button
                type="button"
                onClick={() => save(pending, { includePaid })}
                className="rounded-2xl px-5 py-3 text-sm font-semibold text-white shadow-[0_16px_36px_rgba(34,211,238,0.18)] transition hover:-translate-y-[1px]"
                style={{ background: 'linear-gradient(135deg, #22d3ee, #3b82f6)' }}
              >
                Salvar e reorganizar
              </button>
            </div>
          </div>
        )}

        <div className={pending ? 'hidden' : 'mt-6 grid gap-4'}>
          <label className="grid gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">
              Nome do cartão
            </span>
            <input
              value={name}
              onChange={event => setName(event.target.value)}
              className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-sm text-slate-100 outline-none transition focus:border-cyan-200/40 focus:bg-white/[0.08]"
              placeholder="Ex: Neon principal"
            />
          </label>

          <div className="grid gap-4 sm:grid-cols-3">
            <label className="grid gap-2 sm:col-span-2">
              <span className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">
                Banco emissor
              </span>
              <select
                value={bankId}
                onChange={event => setBankId(event.target.value)}
                className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-sm text-slate-100 outline-none transition focus:border-cyan-200/40 focus:bg-white/[0.08]"
              >
                {BANKS_BY_NAME.map(bank => (
                  <option key={bank.id} value={bank.id}>
                    {bank.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="grid gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">
                Status
              </span>
              <div className="rounded-2xl border border-emerald-400/20 bg-emerald-500/10 px-4 py-3 text-sm font-semibold text-emerald-200">
                Ativo
              </div>
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="grid gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">
                Dia de fechamento
              </span>
              <input
                value={closingDay}
                onChange={event => setClosingDay(event.target.value)}
                inputMode="numeric"
                className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-sm text-slate-100 outline-none transition focus:border-cyan-200/40 focus:bg-white/[0.08]"
              />
            </label>
            <label className="grid gap-2">
              <span className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">
                Dia de vencimento
              </span>
              <input
                value={dueDay}
                onChange={event => setDueDay(event.target.value)}
                inputMode="numeric"
                className="rounded-2xl border border-white/10 bg-white/[0.06] px-4 py-3 text-sm text-slate-100 outline-none transition focus:border-cyan-200/40 focus:bg-white/[0.08]"
              />
            </label>
          </div>

          <div className="grid gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.24em] text-slate-500">
              Formatos aceitos
            </span>
            <div className="flex flex-wrap gap-3">
              {FORMATS.map(format => {
                const selected = supportedFormats.includes(format.value);
                return (
                  <button
                    key={format.value}
                    type="button"
                    onClick={() => toggleFormat(format.value)}
                    className={`rounded-2xl border px-4 py-3 text-sm font-semibold transition ${
                      selected
                        ? 'border-cyan-300/16 bg-cyan-400/[0.10] text-cyan-100'
                        : 'border-white/10 bg-white/[0.04] text-slate-300'
                    }`}
                  >
                    {format.label}
                  </button>
                );
              })}
            </div>
          </div>

          {error && <p className="text-sm font-semibold text-rose-200">{error}</p>}
        </div>

        <div className={pending ? 'hidden' : 'mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end'}>
          <button
            onClick={onClose}
            className="rounded-2xl border border-white/10 bg-white/[0.04] px-5 py-3 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08]"
          >
            Cancelar
          </button>
          <button
            onClick={handleSave}
            className="rounded-2xl px-5 py-3 text-sm font-semibold text-white shadow-[0_16px_36px_rgba(34,211,238,0.18)] transition hover:-translate-y-[1px]"
            style={{ background: 'linear-gradient(135deg, #22d3ee, #3b82f6)' }}
          >
            Salvar cartão
          </button>
        </div>
      </div>
    </div>
  );
}

function sideText(side: InvoiceSide | null): string {
  return side ? `Vence ${formatDate(side.dueDate)}: ${formatCurrency(side.total)}` : 'Sem fatura';
}
