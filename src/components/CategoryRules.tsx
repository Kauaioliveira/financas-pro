import { Suspense, lazy, useMemo, useState } from 'react';
import type { CategoryRule } from '../types';
import { useFinance } from '../context/useFinance';
import { Plus, Trash2, Save, RefreshCw, CheckCircle, AlertTriangle, Download } from 'lucide-react';

// Cloud builds only: with __FINANCASPRO_CLOUD__ false this is dead code.
const AiCategorize = __FINANCASPRO_CLOUD__ ? lazy(() => import('./cloud/AiCategorize')) : null;

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

const CTA_GRADIENT = 'linear-gradient(135deg, #22d3ee, #3b82f6)';
const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300';
const SECONDARY_BUTTON =
  'flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] font-semibold text-slate-200 transition hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-50';

const COMMON_CATEGORIES = [
  'Mercado',
  'Alimentação',
  'Transporte',
  'Saúde',
  'Moradia',
  'Internet',
  'Telefone',
  'Entretenimento',
  'Investimentos',
  'Entrada',
  'Outros',
];

const DEFAULT_RULES: Omit<CategoryRule, 'id'>[] = [
  { matchText: 'reserva por gastos emergências', category: 'Investimentos', enabled: true },
  { matchText: 'leka leleka', category: 'Mercado', enabled: true },
  { matchText: 'viezzer e cia', category: 'Mercado', enabled: true },
  { matchText: 'alsomartsupermerc', category: 'Mercado', enabled: true },
  { matchText: 'macromix', category: 'Mercado', enabled: true },
];

export function CategoryRules() {
  const { reapplyCategories, rules: contextRules, setRules: saveContextRules } = useFinance();
  const [rules, setRules] = useState<CategoryRule[]>(() => contextRules);
  // The saved rules this screen's copy started from. When they change elsewhere (e.g.
  // synced from another device), follow them unless this screen has unsaved edits.
  const [baseRules, setBaseRules] = useState<CategoryRule[]>(() => contextRules);
  const [savedMsg, setSavedMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const hasUnsavedEdits = rules !== baseRules;
  const changedElsewhere = contextRules !== baseRules;

  if (changedElsewhere && !hasUnsavedEdits) {
    setBaseRules(contextRules);
    setRules(contextRules);
  }

  function commitRules(next: CategoryRule[]) {
    saveContextRules(next);
    setRules(next);
    setBaseRules(next);
  }

  function discardEdits() {
    setRules(contextRules);
    setBaseRules(contextRules);
    setSavedMsg('');
    setErrorMsg('');
  }

  const hasInvalid = useMemo(
    () => rules.some(r => r.enabled && (!r.matchText.trim() || !r.category.trim())),
    [rules]
  );

  function addRule() {
    setRules(prev => [
      {
        id: newId(),
        matchText: '',
        category: 'Mercado',
        enabled: true,
      },
      ...prev,
    ]);
    setSavedMsg('');
    setErrorMsg('');
  }

  function removeRule(id: string) {
    setRules(prev => prev.filter(r => r.id !== id));
    setSavedMsg('');
    setErrorMsg('');
  }

  function updateRule(id: string, patch: Partial<CategoryRule>) {
    setRules(prev => prev.map(r => (r.id === id ? { ...r, ...patch } : r)));
    setSavedMsg('');
    setErrorMsg('');
  }

  function saveAll() {
    setSavedMsg('');
    setErrorMsg('');

    const cleaned = rules.map(r => ({
      ...r,
      matchText: r.matchText.trim(),
      category: r.category.trim(),
    }));

    if (cleaned.some(r => r.enabled && (!r.matchText || !r.category))) {
      setErrorMsg('Preencha “Texto para procurar” e “Categoria” nas regras ativas.');
      return;
    }

    commitRules(cleaned);
    setSavedMsg('Regras salvas no cofre.');
    setTimeout(() => setSavedMsg(''), 2500);
  }

  function importDefaultRules() {
    setSavedMsg('');
    setErrorMsg('');

    const existing = rules;
    const existingMatches = new Set(
      existing.map(r => (r.matchText || '').toLowerCase().trim()).filter(Boolean)
    );

    const toAdd: CategoryRule[] = DEFAULT_RULES
      .filter(r => !existingMatches.has(r.matchText.toLowerCase().trim()))
      .map(r => ({ ...r, id: newId() }));

    const merged = [...toAdd, ...existing];
    commitRules(merged);
    setSavedMsg(
      toAdd.length === 0
        ? 'As regras prontas já estavam cadastradas.'
        : `Regras prontas importadas (${toAdd.length}).`
    );
    setTimeout(() => setSavedMsg(''), 2500);
  }

  function applyRulesNow() {
    setSavedMsg('');
    setErrorMsg('');

    const cleaned = rules.map(r => ({
      ...r,
      matchText: r.matchText.trim(),
      category: r.category.trim(),
    }));

    if (cleaned.some(r => r.enabled && (!r.matchText || !r.category))) {
      setErrorMsg('Preencha "Texto para procurar" e "Categoria" nas regras ativas antes de aplicar.');
      return;
    }

    commitRules(cleaned);
    reapplyCategories();
    setSavedMsg('Regras salvas e aplicadas nas transações existentes.');
    setTimeout(() => setSavedMsg(''), 2500);
  }

  return (
    <div className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4 mb-4 sm:mb-6 animate-fade-in">
        <div>
          <h2 className="font-display text-xl font-semibold text-white sm:text-2xl">Regras de Categoria</h2>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-slate-400">
            Aqui você cadastra frases/palavras que, quando aparecem na descrição, definem a categoria automaticamente.
            Ex: <strong className="font-semibold text-slate-200">“macromix”</strong> →{' '}
            <strong className="font-semibold text-slate-200">Mercado</strong>.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={importDefaultRules}
            className={`${SECONDARY_BUTTON} px-3 py-2 text-sm sm:px-4 sm:py-2.5 ${FOCUS_RING}`}
            title="Importar regras prontas"
          >
            <Download className="h-4 w-4 text-slate-400" />
            <span className="hidden sm:inline">Regras prontas</span>
            <span className="sm:hidden">Prontas</span>
          </button>
          <button
            onClick={addRule}
            className={`flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold text-white shadow-[0_16px_36px_rgba(34,211,238,0.18)] transition hover:-translate-y-[1px] sm:px-4 sm:py-2.5 ${FOCUS_RING}`}
            style={{ background: CTA_GRADIENT }}
            title="Adicionar regra"
          >
            <Plus className="w-4 h-4" />
            <span className="hidden sm:inline">Nova regra</span>
            <span className="sm:hidden">Nova</span>
          </button>
          <button
            onClick={saveAll}
            disabled={rules.length === 0 || hasInvalid}
            className={`${SECONDARY_BUTTON} px-4 py-2.5 text-sm ${FOCUS_RING}`}
            title="Salvar regras"
          >
            <Save className="h-4 w-4 text-slate-400" />
            Salvar
          </button>
          <button
            onClick={applyRulesNow}
            disabled={rules.length === 0 || hasInvalid}
            className={`${SECONDARY_BUTTON} px-4 py-2.5 text-sm ${FOCUS_RING}`}
            title="Salvar e aplicar nas transações já importadas"
          >
            <RefreshCw className="h-4 w-4 text-slate-400" />
            Aplicar
          </button>
        </div>
      </div>

      {changedElsewhere && hasUnsavedEdits && (
        <div
          role="alert"
          className="animate-scale-in mb-5 flex flex-col gap-3 rounded-[20px] border border-amber-300/20 bg-amber-400/10 p-4 sm:flex-row sm:items-center"
        >
          <AlertTriangle className="hidden h-5 w-5 text-amber-200 sm:block" aria-hidden="true" />
          <p className="flex-1 text-sm font-semibold text-amber-100">
            As regras foram alteradas em outro aparelho. Salvar agora substitui essas alterações pelas desta tela.
          </p>
          <button
            type="button"
            onClick={discardEdits}
            className="rounded-xl border border-amber-200/25 bg-amber-300/10 px-3 py-2 text-xs font-bold text-amber-100 transition hover:bg-amber-300/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-200"
          >
            Descartar minhas mudanças e carregar
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="animate-scale-in mb-5 flex items-start gap-3 rounded-[20px] border border-rose-400/20 bg-rose-500/10 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 text-rose-300" />
          <p className="text-sm font-semibold text-rose-100">{errorMsg}</p>
        </div>
      )}

      {savedMsg && (
        <div className="animate-scale-in mb-5 flex items-start gap-3 rounded-[20px] border border-emerald-400/20 bg-emerald-500/10 p-4">
          <CheckCircle className="mt-0.5 h-5 w-5 text-emerald-300" />
          <p className="text-sm font-semibold text-emerald-100">{savedMsg}</p>
        </div>
      )}

      {AiCategorize && (
        <Suspense fallback={null}>
          <AiCategorize rulesDirty={hasUnsavedEdits} />
        </Suspense>
      )}

      <div className="dark-surface overflow-hidden rounded-[16px] sm:rounded-[24px]">
        {rules.length === 0 ? (
          <div className="p-6 text-center text-slate-400 sm:p-10">
            <p className="font-semibold text-slate-100">Nenhuma regra cadastrada ainda.</p>
            <p className="mt-1 text-sm">Clique em “Nova regra” para começar.</p>
          </div>
        ) : (
          <div className="divide-y divide-white/8">
            {rules.map((rule, idx) => (
              <div key={rule.id} className="p-3 transition-colors hover:bg-white/[0.04] sm:p-5">
                <div className="flex items-start gap-2 sm:gap-3">
                  <div className="flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-xl bg-white/[0.06] text-xs font-extrabold text-slate-300 sm:h-8 sm:w-8">
                    {idx + 1}
                  </div>
                  <div className="flex-1 grid grid-cols-1 md:grid-cols-12 gap-3">
                    <div className="md:col-span-6">
                      <label className="text-xs font-bold uppercase tracking-wide text-slate-400">
                        Texto para procurar
                      </label>
                      <input
                        value={rule.matchText}
                        onChange={e => updateRule(rule.id, { matchText: e.target.value })}
                        placeholder='Ex: "macromix"'
                        className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.06] px-4 py-2.5 text-sm text-slate-100 outline-none transition placeholder:text-slate-400 focus:border-cyan-200/40 focus:bg-white/[0.08]"
                      />
                      <p className="mt-1 text-[11px] text-slate-400">
                        Dica: não precisa ser igualzinho — basta ser um pedaço do texto.
                      </p>
                    </div>
                    <div className="md:col-span-4">
                      <label className="text-xs font-bold uppercase tracking-wide text-slate-400">
                        Categoria
                      </label>
                      <input
                        list="categories"
                        value={rule.category}
                        onChange={e => updateRule(rule.id, { category: e.target.value })}
                        placeholder="Ex: Mercado"
                        className="mt-1 w-full rounded-xl border border-white/10 bg-white/[0.06] px-4 py-2.5 text-sm text-slate-100 outline-none transition placeholder:text-slate-400 focus:border-cyan-200/40 focus:bg-white/[0.08]"
                      />
                      <datalist id="categories">
                        {COMMON_CATEGORIES.map(c => (
                          <option key={c} value={c} />
                        ))}
                      </datalist>
                    </div>
                    <div className="md:col-span-2 flex items-end gap-2">
                      <label className="flex cursor-pointer select-none items-center gap-2 text-sm font-semibold text-slate-200">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={e => updateRule(rule.id, { enabled: e.target.checked })}
                          className="h-4 w-4 rounded accent-cyan-400"
                        />
                        Ativa
                      </label>
                    </div>
                  </div>
                  <button
                    onClick={() => removeRule(rule.id)}
                    className={`cursor-pointer rounded-xl border border-white/10 bg-white/[0.04] p-2 text-slate-400 transition hover:bg-white/[0.08] hover:text-rose-200 ${FOCUS_RING}`}
                    title="Remover regra"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="mt-6 text-sm text-slate-400">
        <p className="font-semibold text-slate-200">Como funciona:</p>
        <ul className="mt-2 space-y-1">
          <li>- Se a descrição contiver o texto da regra (não diferencia maiúsculas/minúsculas), a categoria é aplicada.</li>
          <li>- As regras desta tela têm prioridade máxima, acima das regras automáticas.</li>
          <li>- Use “Aplicar” para recategorizar transações que já estão salvas.</li>
        </ul>
      </div>
    </div>
  );
}

