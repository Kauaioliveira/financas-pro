import { useEffect, useId, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { useFinance } from '../../context/useFinance';
import { requestSuggestions, AiError } from '../../lib/ai/client';
import { MAX_ITEMS, UNKNOWN_CATEGORY } from '../../lib/ai/contract';
import {
  buildCandidates,
  buildRequest,
  buildReviewRows,
  changesTotals,
  collectCategories,
  countRuleMatches,
  defaultSelection,
  isUsableRuleText,
} from '../../lib/ai/review';
import type { ReviewRow } from '../../lib/ai/review';
import { LEGAL_VERSION } from '../../lib/legal/documents';
import { legalHash } from '../../lib/legal/routes';
import { CTA_GRADIENT, ErrorMessage, FOCUS_RING } from './CloudUi';
import { errorText } from './errorText';

type Step = { name: 'idle' } | { name: 'select'; selected: Set<string> } | { name: 'review'; rows: ReviewRow[] };

const PRIMARY = `inline-flex cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white transition hover:-translate-y-[1px] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;
const SECONDARY = `cursor-pointer rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-50 ${FOCUS_RING}`;
const FIELD = `w-full rounded-xl border border-white/10 bg-white/[0.06] px-3 py-2 text-sm text-slate-100 outline-none transition focus:border-cyan-200/40 ${FOCUS_RING}`;

function times(count: number): string {
  return count === 1 ? '1 lançamento' : `${count} lançamentos`;
}

/**
 * AI categorization of what the rules left in "Outros" (cloud builds only, off until the
 * person turns it on). Nothing leaves before the exact texts were shown and ticked, and
 * nothing changes before the suggestions were reviewed.
 */
export default function AiCategorize({ rulesDirty }: { rulesDirty: boolean }) {
  const { provider } = useAuth();
  const ai = provider.ai;
  const { transactions, cardPurchases, rules, budgets, applyCategoryReview } = useFinance();
  const titleId = useId();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [accepted, setAccepted] = useState(false);
  const [step, setStep] = useState<Step>({ name: 'idle' });
  const [sent, setSent] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  useEffect(() => {
    let cancelled = false;
    ai?.getConsentVersion().then(
      version => { if (!cancelled) setEnabled(version === LEGAL_VERSION); },
      () => { if (!cancelled) setEnabled(false); },
    );
    return () => { cancelled = true; };
  }, [ai]);

  const data = useMemo(
    () => ({ transactions, purchases: cardPurchases, rules }),
    [transactions, cardPurchases, rules],
  );
  const candidates = useMemo(() => buildCandidates(data), [data]);
  const categories = useMemo(() => collectCategories({ ...data, budgets }), [data, budgets]);

  if (!ai || enabled === null) return null;

  const selected = step.name === 'select' ? candidates.filter(c => step.selected.has(c.text)) : [];
  const full = selected.length >= MAX_ITEMS;

  async function run(action: () => Promise<void>, fallback: string) {
    setError('');
    setBusy(true);
    try {
      await action();
    } catch (err) {
      if (err instanceof AiError && err.code === 'consent-required') {
        setEnabled(false);
        setStep({ name: 'idle' });
      }
      setError(errorText(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  function turnOn() {
    void run(async () => {
      await ai!.enable();
      setEnabled(true);
      setAccepted(false);
    }, 'Não foi possível ligar o recurso. Tente de novo.');
  }

  function turnOff() {
    void run(async () => {
      await ai!.disable();
      setEnabled(false);
      setStep({ name: 'idle' });
      setDone('');
    }, 'Não foi possível desligar o recurso. Tente de novo.');
  }

  function openSelection() {
    setError('');
    setDone('');
    setStep({ name: 'select', selected: defaultSelection(candidates, sent) });
  }

  function toggle(text: string, checked: boolean) {
    setStep(current => {
      if (current.name !== 'select') return current;
      const next = new Set(current.selected);
      if (checked) next.add(text);
      else next.delete(text);
      return { name: 'select', selected: next };
    });
  }

  function send() {
    void run(async () => {
      const token = await ai!.getAccessToken();
      if (!token) throw new AiError('unauthorized');
      const suggestions = await requestSuggestions(buildRequest(selected, categories), token);
      setSent(current => new Set([...current, ...selected.map(c => c.text)]));
      setStep({ name: 'review', rows: buildReviewRows(selected, suggestions, transactions) });
    }, 'Não foi possível pedir as sugestões.');
  }

  function updateRow(index: number, patch: Partial<ReviewRow>) {
    setStep(current =>
      current.name === 'review'
        ? { name: 'review', rows: current.rows.map((row, i) => (i === index ? { ...row, ...patch } : row)) }
        : current,
    );
  }

  function apply(rows: ReviewRow[]) {
    const result = applyCategoryReview(rows);
    const parts = [`${times(result.categorized)} com categoria nova`];
    if (result.rulesSaved > 0) parts.push(result.rulesSaved === 1 ? '1 regra criada' : `${result.rulesSaved} regras criadas`);
    if (result.retyped > 0) parts.push(result.retyped === 1 ? '1 tipo trocado' : `${result.retyped} tipos trocados`);
    setDone(`Sugestões aplicadas: ${parts.join(', ')}.`);
    setStep({ name: 'idle' });
  }

  return (
    <section aria-labelledby={titleId} className="dark-surface mb-4 rounded-[16px] p-4 sm:mb-6 sm:rounded-[24px] sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Sparkles className="h-5 w-5 text-cyan-200" aria-hidden="true" />
        <h3 id={titleId} className="text-base font-bold text-white sm:text-lg">
          Organizar "Outros" com IA
        </h3>
        {enabled && (
          <button type="button" onClick={turnOff} disabled={busy} className={`${SECONDARY} ml-auto`}>
            Desligar
          </button>
        )}
      </div>

      {!enabled && (
        <div className="mt-3 text-sm leading-6 text-slate-400">
          <p>
            Desligado. Se você ligar, as descrições que <strong className="text-slate-200">você marcar</strong> saem deste
            aparelho em texto aberto, passam pelo servidor do app e vão para a Anthropic, que as retém por até 30 dias por
            padrão (mais em exceções, como violação das regras de uso ou exigência legal) e não as usa para treinar sem
            permissão. É uma exceção à regra de que o servidor não vê os seus dados.{' '}
            <a href={legalHash('privacidade')} className="underline underline-offset-4 hover:text-cyan-200">
              Política de privacidade
            </a>
          </p>
          <label className="mt-3 flex cursor-pointer items-start gap-3 text-slate-200">
            <input
              type="checkbox"
              checked={accepted}
              onChange={e => setAccepted(e.target.checked)}
              className="mt-1.5 h-4 w-4 flex-shrink-0 rounded accent-cyan-400"
            />
            <span>
              Li e concordo em enviar as descrições que eu marcar para a Anthropic, nos Estados Unidos (política versão{' '}
              {LEGAL_VERSION}).
            </span>
          </label>
          <button
            type="button"
            onClick={turnOn}
            disabled={!accepted || busy}
            className={`${PRIMARY} mt-3`}
            style={{ background: CTA_GRADIENT }}
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Ligar a categorização com IA
          </button>
        </div>
      )}

      {enabled && rulesDirty && (
        <p className="mt-3 text-sm text-amber-100">Salve as suas mudanças nas regras antes de usar a IA.</p>
      )}

      {enabled && !rulesDirty && step.name === 'idle' && (
        <div className="mt-3">
          <p className="text-sm leading-6 text-slate-400">
            {candidates.length === 0
              ? 'Nada em "Outros" para organizar.'
              : `${candidates.length === 1 ? '1 descrição está' : `${candidates.length} descrições diferentes estão`} em "Outros". Você vê o texto exato antes de qualquer envio.`}
          </p>
          {candidates.length > 0 && (
            <button type="button" onClick={openSelection} className={`${PRIMARY} mt-3`} style={{ background: CTA_GRADIENT }}>
              Ver o que seria enviado
            </button>
          )}
        </div>
      )}

      {enabled && !rulesDirty && step.name === 'select' && (
        <div className="mt-3">
          <p className="text-sm leading-6 text-slate-400">
            Sai exatamente o texto abaixo, só dos itens marcados (até {MAX_ITEMS} por vez), junto com os nomes das suas
            categorias. Os campos de valor, data, saldo, conta, banco e o seu e-mail não vão. CPF, CNPJ, e-mail,
            telefone e números longos são trocados por marcações, mas{' '}
            <strong className="text-slate-200">nomes de pessoas não</strong>: por isso PIX e transferências vêm
            desmarcados. Confira antes de marcar.
          </p>
          <ul
            aria-label="Textos que podem ser enviados"
            className="mt-3 max-h-72 divide-y divide-white/8 overflow-y-auto rounded-xl border border-white/8 bg-slate-950/35"
          >
            {candidates.map(candidate => (
              <li key={candidate.text}>
                <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={step.selected.has(candidate.text)}
                    disabled={busy || (full && !step.selected.has(candidate.text))}
                    onChange={e => toggle(candidate.text, e.target.checked)}
                    className="mt-1 h-4 w-4 flex-shrink-0 rounded accent-cyan-400"
                  />
                  <span className="min-w-0 flex-1 font-mono text-slate-100 [overflow-wrap:anywhere]">{candidate.text}</span>
                  {candidate.sensitive && (
                    <span className="flex-shrink-0 rounded-lg bg-amber-500/10 px-2 py-0.5 text-[11px] font-bold text-amber-100">
                      PIX/transferência
                    </span>
                  )}
                  {candidate.count > 1 && <span className="flex-shrink-0 text-xs text-slate-400">{candidate.count}x</span>}
                </label>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs leading-5 text-slate-400 [overflow-wrap:anywhere]">
            Categorias enviadas: {[...categories, UNKNOWN_CATEGORY].join(', ')}.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={send}
              disabled={busy || selected.length === 0}
              className={PRIMARY}
              style={{ background: CTA_GRADIENT }}
            >
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
              {busy ? 'Enviando...' : selected.length === 1 ? 'Enviar 1 texto' : `Enviar ${selected.length} textos`}
            </button>
            <button type="button" onClick={() => setStep({ name: 'idle' })} disabled={busy} className={SECONDARY}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      {enabled && !rulesDirty && step.name === 'review' && (
        <div className="mt-3">
          <p className="text-sm leading-6 text-slate-400">
            Sugestões da IA. Ela pode errar: confira, ajuste e aplique só o que estiver certo. Cada categoria aplicada
            vira uma regra, para não perguntar de novo pelo mesmo lugar.
          </p>
          <ul className="mt-3 space-y-3">
            {step.rows.map((row, index) => {
              const text = row.candidate.text;
              const ruleOk = isUsableRuleText(row.ruleText, row.candidate.description);
              return (
                <li key={text} aria-label={text} className="rounded-xl border border-white/8 bg-slate-950/35 p-3">
                  <p className="font-mono text-sm text-slate-100 [overflow-wrap:anywhere]">{text}</p>
                  <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div>
                      <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-slate-200">
                        <input
                          type="checkbox"
                          checked={row.applyCategory}
                          disabled={row.category === UNKNOWN_CATEGORY}
                          onChange={e => updateRow(index, { applyCategory: e.target.checked })}
                          className="h-4 w-4 rounded accent-cyan-400"
                        />
                        Aplicar categoria
                        {row.candidate.count > 1 && ` (${times(row.candidate.count)})`}
                      </label>
                      <select
                        aria-label={`Categoria de ${text}`}
                        value={row.category}
                        onChange={e => {
                          const category = e.target.value;
                          updateRow(index, {
                            category,
                            applyCategory: category !== UNKNOWN_CATEGORY && !changesTotals(category),
                          });
                        }}
                        className={`${FIELD} mt-1`}
                      >
                        {[...categories, UNKNOWN_CATEGORY].map(option => (
                          <option key={option} value={option} className="bg-slate-900">
                            {option}
                          </option>
                        ))}
                      </select>
                      {row.suggestedCategory === UNKNOWN_CATEGORY && (
                        <p className="mt-1 text-xs text-slate-400">A IA não reconheceu. Escolha, se souber.</p>
                      )}
                      {changesTotals(row.category) && (
                        <p className="mt-1 text-xs text-amber-100">
                          Marcar como Pagamento de Fatura tira o lançamento dos gastos. Por isso vem desmarcado.
                        </p>
                      )}
                    </div>
                    {row.category !== UNKNOWN_CATEGORY && (
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wide text-slate-400">
                          Regra: quando a descrição contiver
                          <input
                            value={row.ruleText}
                            onChange={e => updateRow(index, { ruleText: e.target.value })}
                            aria-label={`Texto da regra de ${text}`}
                            className={`${FIELD} mt-1 font-normal normal-case tracking-normal`}
                          />
                        </label>
                        <p className="mt-1 text-xs text-slate-400">
                          {ruleOk
                            ? `Hoje alcança ${times(countRuleMatches(row.ruleText, data))} em "Outros".`
                            : 'Sem regra: o texto precisa estar na descrição e identificar o lugar.'}
                        </p>
                      </div>
                    )}
                  </div>
                  {row.typeChange && (
                    <div className="mt-2 rounded-lg bg-amber-500/10 p-2 text-xs leading-5 text-amber-100">
                      <label className="flex cursor-pointer items-start gap-2 font-semibold">
                        <input
                          type="checkbox"
                          checked={row.applyType}
                          onChange={e => updateRow(index, { applyType: e.target.checked })}
                          className="mt-0.5 h-4 w-4 flex-shrink-0 rounded accent-cyan-400"
                        />
                        Trocar o tipo para {row.typeChange === 'credito' ? 'Crédito' : 'Débito'}
                      </label>
                      <p className="mt-1">
                        {row.typeChange === 'credito'
                          ? 'Compra no cartão não conta na data da compra: o lançamento sai dos gastos do extrato e só conta pelo total da fatura, no mês do vencimento. Se a fatura não foi importada, o valor some dos totais.'
                          : 'Passa a contar nos gastos na data do lançamento. Se a compra já está numa fatura importada, ela será contada duas vezes.'}
                        {row.typeChange === 'credito' && cardPurchases.length === 0 && (
                          <strong className="font-semibold"> Você ainda não importou nenhuma fatura.</strong>
                        )}
                      </p>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => apply(step.rows)}
              disabled={!step.rows.some(row => row.applyCategory || row.applyType)}
              className={PRIMARY}
              style={{ background: CTA_GRADIENT }}
            >
              Aplicar o que está marcado
            </button>
            <button type="button" onClick={() => setStep({ name: 'idle' })} className={SECONDARY}>
              Descartar sugestões
            </button>
          </div>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2">
          <AlertTriangle className="mt-5 h-4 w-4 flex-shrink-0 text-rose-300" aria-hidden="true" />
          <div className="flex-1">
            <ErrorMessage message={error} />
          </div>
        </div>
      )}
      {done && (
        <p role="status" className="mt-3 flex items-start gap-2 rounded-xl bg-emerald-500/10 px-4 py-2.5 text-sm font-semibold text-emerald-100">
          <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          {done}
        </p>
      )}
    </section>
  );
}
