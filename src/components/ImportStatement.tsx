import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { useFinance } from '../context/useFinance';
import { useImportDraft } from '../context/useImportDraft';
import { parseBankStatementFile, formatCurrency, formatDate } from '../utils/parser';
import { getTypeLabel, getTypeColor } from '../utils/categorize';
import { mergeImportedTransactions } from '../utils/importMerge';
import type { ImportMergeResult } from '../utils/importMerge';
import {
  Upload,
  FileText,
  CheckCircle,
  AlertTriangle,
  Info,
  X,
  Plus,
  Building2,
  Loader2,
} from 'lucide-react';
import { BANKS, BANKS_BY_NAME } from '../data/banks';
import { BankPickerModal } from './BankPickerModal';
import { RecognizedList } from './RecognizedList';

// Só existe nas versões com nuvem: na versão local, nem o código vai no pacote.
const BankSync = __FINANCASPRO_CLOUD__ ? lazy(() => import('./cloud/BankSync')) : null;

const LAST_BANK_KEY = 'financaspro_last_bank';
const FAVORITE_BANKS_KEY = 'financaspro_favorite_banks';

type ImportError = { message: string; needsBank?: boolean };

const CTA_GRADIENT = 'linear-gradient(135deg, #22d3ee, #3b82f6)';
const FOCUS_RING =
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cyan-300';

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

function describeParseError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  if (name === 'PasswordException') {
    return 'Esse PDF está protegido por senha. Exporte o extrato de novo no app do banco sem senha, ou use OFX/CSV.';
  }
  if (name === 'InvalidPDFException' || name === 'MissingPDFException') {
    return 'Esse arquivo não abriu como PDF — pode estar corrompido ou incompleto. Baixe o extrato de novo e tente outra vez.';
  }
  if (err instanceof Error && err.message) return err.message;
  return 'Confira se o arquivo é CSV, OFX, QFX ou PDF com texto selecionável.';
}

function describeImportResult({ added, skipped: repeated, recognized = [] }: ImportMergeResult): string {
  const skipped = [...repeated, ...recognized.map(pair => pair.item)];
  if (added.length === 0) {
    return skipped.length === 1
      ? 'Nada novo para importar: a transação deste arquivo já estava no app.'
      : `Nada novo para importar: as ${skipped.length} transações deste arquivo já estavam no app.`;
  }
  const addedText = `${added.length} ${plural(added.length, 'transação importada', 'transações importadas')}`;
  if (skipped.length === 0) return `${addedText}.`;
  return `${addedText} · ${skipped.length} ${plural(
    skipped.length,
    'já existia e foi ignorada',
    'já existiam e foram ignoradas'
  )}.`;
}

export function ImportStatement({ onOpenRules }: { onOpenRules: () => void }) {
  const { transactions: saved, addTransactions } = useFinance();
  /** Reconhecidos no que veio do banco que a pessoa mandou entrar assim mesmo. */
  const [include, setInclude] = useState<ReadonlySet<string>>(new Set());
  const { draft, setDraft } = useImportDraft();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const pendingFileRef = useRef<File | null>(null);
  const [isBankOpen, setIsBankOpen] = useState(false);
  const [bankId, setBankId] = useState<string | null>(() => {
    try {
      return (localStorage.getItem(LAST_BANK_KEY) || '').trim() || null;
    } catch {
      return null;
    }
  });
  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try {
      const raw = localStorage.getItem(FAVORITE_BANKS_KEY);
      if (!raw) return new Set();
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.filter(x => typeof x === 'string'));
      return new Set();
    } catch {
      return new Set();
    }
  });
  const [error, setError] = useState<ImportError | null>(null);
  const [importResult, setImportResult] = useState<ImportMergeResult | null>(null);
  const [fileName, setFileName] = useState(() => draft?.fileName ?? '');
  const [isDragging, setIsDragging] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  const preview = draft?.preview ?? [];
  const importMeta = draft?.meta ?? null;
  // Todos os reconhecidos, inclusive os já marcados, para a escolha poder ser desfeita.
  const recognized = mergeImportedTransactions(saved, preview).recognized ?? [];

  const selectedBank = useMemo(() => {
    if (!bankId) return null;
    return BANKS.find(b => b.id === bankId) || null;
  }, [bankId]);

  const bankName = selectedBank?.name || '';

  useEffect(() => {
    if (!bankId) return;
    try {
      localStorage.setItem(LAST_BANK_KEY, bankId);
    } catch {
      // ignore
    }
  }, [bankId]);

  useEffect(() => {
    try {
      localStorage.setItem(FAVORITE_BANKS_KEY, JSON.stringify(Array.from(favorites)));
    } catch {
      // ignore
    }
  }, [favorites]);

  function toggleFavorite(id: string) {
    setFavorites(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handleSelectBank(id: string) {
    setBankId(id);
    setIsBankOpen(false);
    setError(null);
    setImportResult(null);

    // O arquivo que esperava pelo banco é lido agora, sem pedir de novo.
    const pendingFile = pendingFileRef.current;
    pendingFileRef.current = null;
    const pickedBankName = BANKS.find(b => b.id === id)?.name;
    if (pendingFile && pickedBankName) void handleFile(pendingFile, pickedBankName);
  }

  async function handleFile(file: File, bank = bankName) {
    if (isLoading) return;
    setError(null);
    setImportResult(null);
    setFileName(file.name);

    if (!bank) {
      pendingFileRef.current = file;
      setError({ message: 'Selecione o banco antes de importar o arquivo.', needsBank: true });
      return;
    }

    setIsLoading(true);
    setInclude(new Set());
    try {
      const { transactions, meta } = await parseBankStatementFile(file, bank);

      if (transactions.length === 0) {
        setError({
          message:
            'Nenhuma transação encontrada. Verifique se o arquivo está no formato correto (CSV, OFX, QFX ou PDF com texto selecionável).',
        });
        return;
      }

      setDraft({ preview: transactions, meta, fileName: file.name });
    } catch (err) {
      setError({ message: describeParseError(err) });
    } finally {
      setIsLoading(false);
    }
  }

  function openFilePicker() {
    if (!isLoading) fileInputRef.current?.click();
  }

  function handleDrop(e: React.DragEvent) {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) void handleFile(file);
  }

  function handleFileInput(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Limpa já, para que escolher o mesmo arquivo de novo dispare onChange.
    e.target.value = '';
    if (file) void handleFile(file);
  }

  function confirmImport() {
    setImportResult(addTransactions(preview, include));
    setDraft(null);
    setFileName('');
  }

  function cancelPreview() {
    setDraft(null);
    setFileName('');
  }

  return (
    <div className="flex-1 p-4 sm:p-6 lg:p-8 overflow-y-auto">
      {BankSync && (
        <Suspense fallback={null}>
          <BankSync onOpenRules={onOpenRules} />
        </Suspense>
      )}

      {/* Step 1: Bank selection */}
      <div className="dark-surface animate-fade-in mb-4 rounded-[16px] p-4 sm:mb-6 sm:rounded-[24px] sm:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-3 sm:mb-5">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold text-white"
            style={{ background: CTA_GRADIENT }}
          >
            1
          </div>
          <h3 className="text-base font-bold text-white sm:text-lg">Selecione o Banco</h3>
          <button
            type="button"
            onClick={() => setIsBankOpen(true)}
            className={`ml-auto flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08] sm:px-4 ${FOCUS_RING}`}
            title="Escolher banco"
          >
            <Building2 className="h-4 w-4 text-slate-400" />
            {selectedBank ? 'Trocar' : 'Escolher'}
          </button>
        </div>
        {selectedBank ? (
          <div className="flex items-center gap-3 rounded-2xl border border-white/8 bg-slate-950/35 px-3 py-3 sm:gap-4 sm:px-5 sm:py-4">
            <div
              className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white shadow-md sm:h-12 sm:w-12"
              style={{ backgroundColor: selectedBank.color }}
            >
              {selectedBank.letter}
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold uppercase tracking-wide text-slate-400">Banco selecionado</p>
              <p className="truncate text-sm font-extrabold text-white sm:text-base">{selectedBank.name}</p>
            </div>
            <button
              type="button"
              onClick={() => setIsBankOpen(true)}
              className={`flex-shrink-0 cursor-pointer rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08] sm:px-4 ${FOCUS_RING}`}
            >
              Trocar
            </button>
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-white/10 bg-slate-950/25 p-6">
            <p className="font-semibold text-slate-100">Nenhum banco selecionado.</p>
            <p className="mt-1 text-sm text-slate-400">
              Clique em <strong className="font-semibold text-slate-200">Escolher</strong> para selecionar o banco
              antes de importar.
            </p>
          </div>
        )}
      </div>

      {/* Step 2: File upload */}
      <div className="dark-surface animate-fade-in stagger-2 mb-4 rounded-[16px] p-4 sm:mb-6 sm:rounded-[24px] sm:p-6">
        <div className="mb-4 flex flex-wrap items-center gap-3 sm:mb-5">
          <div
            className="flex h-8 w-8 items-center justify-center rounded-lg text-sm font-bold text-white"
            style={{ background: CTA_GRADIENT }}
          >
            2
          </div>
          <h3 className="text-base font-bold text-white sm:text-lg">Envie o Arquivo</h3>
          <span className="ml-auto text-xs font-medium text-slate-400">CSV, OFX, QFX, PDF</span>
        </div>

        <div
          onDragOver={e => { if (!isLoading) { e.preventDefault(); setIsDragging(true); } }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={isLoading ? undefined : handleDrop}
          onClick={openFilePicker}
          className={`relative rounded-2xl border-2 border-dashed p-8 text-center transition-all duration-300 sm:p-16 ${
            isLoading
              ? 'cursor-wait border-white/10 bg-slate-950/25 opacity-70'
              : isDragging
                ? 'cursor-pointer border-cyan-300/60 bg-cyan-400/[0.08] scale-[1.01]'
                : 'cursor-pointer border-white/12 bg-slate-950/25 hover:border-cyan-300/40 hover:bg-cyan-400/[0.05]'
          }`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.ofx,.qfx,.txt,.pdf"
            onChange={handleFileInput}
            disabled={isLoading}
            aria-label="Selecionar arquivo para importar"
            className="hidden"
          />
          {isLoading ? (
            <>
              <div className="mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl bg-cyan-400/10">
                <Loader2 className="h-8 w-8 animate-spin text-cyan-200" />
              </div>
              <p className="mb-1 text-lg font-semibold text-slate-100 [overflow-wrap:anywhere]">
                Processando {fileName}...
              </p>
              <p className="text-sm text-slate-400">Aguarde enquanto o arquivo é lido.</p>
            </>
          ) : (
            <>
              <div
                className={`mx-auto mb-5 flex h-16 w-16 items-center justify-center rounded-2xl transition-all ${
                  isDragging ? 'bg-cyan-400/15 scale-110' : 'bg-white/[0.06]'
                }`}
              >
                <Upload className={`h-8 w-8 ${isDragging ? 'text-cyan-200' : 'text-slate-400'}`} />
              </div>
              <p className="mb-1 text-lg font-semibold text-slate-100 [overflow-wrap:anywhere]">
                {fileName ? `📄 ${fileName}` : 'Arraste o arquivo aqui'}
              </p>
              <p className="text-sm text-slate-400">
                ou clique para selecionar do seu computador
              </p>
            </>
          )}
        </div>
      </div>

      {/* Messages */}
      {error && (
        <div
          role="alert"
          className="animate-scale-in mb-6 flex items-start gap-3 rounded-[20px] border border-rose-400/20 bg-rose-500/10 p-4"
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-rose-300" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-rose-100 [overflow-wrap:anywhere]">
              {fileName ? `Não foi possível importar ${fileName}` : 'Não foi possível importar'}
            </p>
            <p className="mt-1 text-sm leading-6 text-rose-100/85 [overflow-wrap:anywhere]">{error.message}</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {error.needsBank ? (
                <button
                  type="button"
                  onClick={() => setIsBankOpen(true)}
                  className={`inline-flex items-center gap-1.5 rounded-xl border border-rose-300/25 bg-rose-400/10 px-3 py-1.5 text-xs font-semibold text-rose-100 transition hover:bg-rose-400/20 ${FOCUS_RING}`}
                >
                  <Building2 className="h-3.5 w-3.5" />
                  Escolher banco
                </button>
              ) : (
                <button
                  type="button"
                  onClick={openFilePicker}
                  className={`inline-flex items-center gap-1.5 rounded-xl border border-rose-300/25 bg-rose-400/10 px-3 py-1.5 text-xs font-semibold text-rose-100 transition hover:bg-rose-400/20 ${FOCUS_RING}`}
                >
                  <Upload className="h-3.5 w-3.5" />
                  Escolher outro arquivo
                </button>
              )}
            </div>
          </div>
          <button
            onClick={() => setError(null)}
            title="Fechar mensagem de erro"
            aria-label="Fechar mensagem de erro"
            className={`cursor-pointer rounded-lg p-1 text-rose-200/70 transition hover:text-rose-100 ${FOCUS_RING}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {importResult && (
        <div
          role="status"
          className={`animate-scale-in mb-6 flex items-start gap-3 rounded-[20px] border p-4 ${
            importResult.added.length > 0
              ? 'border-emerald-400/20 bg-emerald-500/10'
              : 'border-white/10 bg-white/[0.04]'
          }`}
        >
          {importResult.added.length > 0 ? (
            <CheckCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-emerald-300" />
          ) : (
            <Info className="mt-0.5 h-5 w-5 flex-shrink-0 text-cyan-200" />
          )}
          <div className="min-w-0 flex-1">
            <p
              className={`text-sm font-semibold ${
                importResult.added.length > 0 ? 'text-emerald-100' : 'text-slate-100'
              }`}
            >
              {describeImportResult(importResult)}
            </p>
            {importResult.skipped.length > 0 && (
              <details className="mt-2">
                <summary
                  className={`cursor-pointer rounded text-xs font-semibold text-slate-300 hover:text-white ${FOCUS_RING}`}
                >
                  {importResult.skipped.length === 1
                    ? 'Ver a transação ignorada'
                    : `Ver as ${importResult.skipped.length} transações ignoradas`}
                </summary>
                <p className="mt-2 text-xs text-slate-400">
                  Já havia no app um lançamento com a mesma data, descrição, valor e banco.
                </p>
                <ul className="mt-2 max-h-60 divide-y divide-white/8 overflow-y-auto rounded-xl border border-white/8 bg-slate-950/35 text-xs">
                  {importResult.skipped.map(tx => (
                    <li key={tx.id} className="flex items-baseline gap-3 px-3 py-2">
                      <span className="shrink-0 tabular-nums text-slate-400">{formatDate(tx.date)}</span>
                      <span className="min-w-0 flex-1 truncate text-slate-200">{tx.description}</span>
                      <span
                        className={`shrink-0 font-mono tabular-nums ${
                          tx.amount >= 0 ? 'text-emerald-200' : 'text-rose-200'
                        }`}
                      >
                        {formatCurrency(tx.amount)}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </div>
          <button
            onClick={() => setImportResult(null)}
            title="Fechar mensagem"
            aria-label="Fechar mensagem"
            className={`cursor-pointer rounded-lg p-1 text-slate-400 transition hover:text-slate-200 ${FOCUS_RING}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      <BankPickerModal
        open={isBankOpen}
        onClose={() => setIsBankOpen(false)}
        banks={BANKS_BY_NAME}
        selectedId={bankId}
        favorites={favorites}
        onToggleFavorite={toggleFavorite}
        onSelect={handleSelectBank}
      />

      {/* Preview */}
      {preview.length > 0 && (
        <div className="dark-surface animate-scale-in overflow-hidden rounded-[16px] sm:rounded-[24px]">
          <div className="flex flex-col gap-3 border-b border-white/8 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-cyan-400/10 text-cyan-100">
                <FileText className="h-5 w-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white sm:text-base">
                  Pré-visualização
                </h3>
                <p className="text-xs text-slate-400">{preview.length} transações encontradas</p>
                {importMeta && (
                  <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
                    <span className="font-semibold text-slate-200">Leitura do arquivo:</span>{' '}
                    período detectado: {importMeta.periodLabel ?? 'não identificado no texto'} · ~{importMeta.inputLinesApprox}{' '}
                    linha(s) · {preview.length} lançamento(s).
                    {importMeta.inputLinesApprox > preview.length + 25 && (
                      <span className="font-medium text-amber-200">
                        {' '}
                        Atenção: muitas linhas do arquivo não viraram lançamentos (layout diferente ou cabeçalhos).
                      </span>
                    )}
                  </p>
                )}
              </div>
            </div>
            <div className="flex w-full gap-2 sm:w-auto">
              <button
                onClick={cancelPreview}
                className={`flex-1 cursor-pointer rounded-xl border border-white/10 bg-white/[0.04] px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-white/[0.08] sm:flex-initial sm:px-5 ${FOCUS_RING}`}
              >
                Cancelar
              </button>
              <button
                onClick={confirmImport}
                className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white shadow-[0_16px_36px_rgba(34,211,238,0.18)] transition hover:-translate-y-[1px] sm:flex-initial sm:px-5 ${FOCUS_RING}`}
                style={{ background: CTA_GRADIENT }}
              >
                <Plus className="w-4 h-4" />
                Importar
              </button>
            </div>
          </div>

          <RecognizedList
            items={recognized.map(({ item, match }) => ({ item, match, value: item.amount }))}
            include={include}
            onChange={setInclude}
          />

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-950/35">
                  <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">Data</th>
                  <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">Descrição</th>
                  <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">Tipo</th>
                  <th className="px-5 py-3 text-left text-xs font-semibold uppercase tracking-wide text-slate-400">Categoria</th>
                  <th className="px-5 py-3 text-right text-xs font-semibold uppercase tracking-wide text-slate-400">Valor</th>
                </tr>
              </thead>
              <tbody>
                {preview.slice(0, 50).map(tx => (
                  <tr key={tx.id} className="border-t border-white/8 transition-colors hover:bg-white/[0.04]">
                    <td className="whitespace-nowrap px-5 py-3 text-slate-300">{formatDate(tx.date)}</td>
                    <td className="max-w-xs truncate px-5 py-3 font-medium text-white">{tx.description}</td>
                    <td className="px-5 py-3">
                      <span
                        className="px-2.5 py-1 rounded-lg text-[11px] font-bold text-white"
                        style={{ backgroundColor: getTypeColor(tx.type) }}
                      >
                        {getTypeLabel(tx.type)}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-slate-400">{tx.category}</td>
                    <td
                      className={`px-5 py-3 text-right font-mono font-bold ${
                        tx.amount >= 0 ? 'text-emerald-200' : 'text-rose-200'
                      }`}
                    >
                      {formatCurrency(tx.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {preview.length > 50 && (
              <p className="border-t border-white/8 py-4 text-center text-sm text-slate-400">
                Mostrando 50 de {preview.length} transações
              </p>
            )}
          </div>
        </div>
      )}

      {/* Tips */}
      <div className="dark-surface-soft animate-fade-in stagger-3 mt-4 rounded-[16px] p-4 sm:mt-6 sm:rounded-[24px] sm:p-6">
        <h3 className="mb-3 flex items-center gap-2 text-sm font-bold text-cyan-100">
          <Building2 className="h-4 w-4" />
          Dicas para exportar o extrato
        </h3>
        <ul className="space-y-2 text-sm text-slate-400">
          <li className="flex items-start gap-2">
            <span className="font-bold text-cyan-200">Armazenamento:</span>
            os dados ficam criptografados no cofre da sua conta. Use Backup nas Configurações para exportar ou restaurar.
          </li>
          <li className="flex items-start gap-2">
            <span className="font-bold text-cyan-200">Neon:</span>
            App → Extrato → PDF (ou Compartilhar → CSV). PDF precisa ter texto selecionável, não foto.
          </li>
          <li className="flex items-start gap-2">
            <span className="font-bold text-cyan-200">Mercado Pago:</span>
            App → Atividade → Exportar relatório
          </li>
          <li className="flex items-start gap-2">
            <span className="font-bold text-cyan-200">Banrisul:</span>
            Internet Banking → Extrato → PDF ou OFX. Se o PDF for só imagem, use OFX ou CSV.
          </li>
        </ul>
      </div>
    </div>
  );
}
