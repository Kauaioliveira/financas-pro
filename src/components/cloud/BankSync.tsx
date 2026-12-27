import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Landmark, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { useFinance } from '../../context/useFinance';
import { BankError, fetchBankStatus, fetchConnections, readAccounts } from '../../lib/bank/client';
import type { AccountsRead, ConnectionFailure } from '../../lib/bank/client';
import type { BankStatus } from '../../lib/bank/contract';
import { accountLabel, accountsToMap, initialChoice, resolveChoices } from '../../lib/bank/mapping';
import type { AccountChoice, MappingData } from '../../lib/bank/mapping';
import { brazilDay } from '../../lib/bank/pluggy';
import type { BankConnection } from '../../lib/bank/pluggy';
import { planBankSync, readFrom } from '../../lib/bank/sync';
import type { BankSyncInput, BankSyncSummary } from '../../lib/bank/sync';
import { LEGAL_VERSION } from '../../lib/legal/documents';
import { legalHash } from '../../lib/legal/routes';
import { BankMapping } from './BankMapping';
import { BankPreview } from './BankPreview';
import { CTA_GRADIENT, ErrorMessage, PANEL_PRIMARY, PANEL_SECONDARY } from './CloudUi';
import { errorText } from './errorText';

interface Found {
  connections: BankConnection[];
  failures: ConnectionFailure[];
}

type Step =
  | { name: 'idle' }
  | { name: 'mapping'; found: Found; choices: AccountChoice[] }
  | { name: 'preview'; input: BankSyncInput; warnings: string[]; unchecked: ReadonlySet<string> }
  | { name: 'done'; summary: BankSyncSummary; warnings: string[] };

const PROBLEMS = {
  expired:
    'a autorização venceu ou foi recusada pelo banco. Conecte de novo no site da Pluggy e troque o id da conexão na Cloudflare. O que já está aqui não muda.',
  'not-updated': 'a Pluggy ainda não atualizou os dados do banco. O que veio pode estar incompleto, e nada será removido.',
};

function newCardId(): string {
  return `card-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function connectionWarnings({ connections, failures }: Found): string[] {
  return [
    ...failures.map(({ position, message }) => `Conexão ${position}: ${message}`),
    ...connections.flatMap(({ institution, problem, consentExpiresAt }) => {
      if (problem === 'expiring') {
        const day = new Date(consentExpiresAt!).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        return [`${institution}: a autorização vence em ${day}. Renove no site da Pluggy antes disso.`];
      }
      return problem ? [`${institution}: ${PROBLEMS[problem]}`] : [];
    }),
  ];
}

function readingWarnings({ failures, billsProblems }: AccountsRead): string[] {
  return [
    ...failures.map(({ account, message }) => `${accountLabel(account)} não foi lido. ${message}`),
    ...billsProblems.map(({ account, problem }) =>
      problem === 'incomplete'
        ? `${accountLabel(account)}: há fatura sem vencimento ou total, que ficou de fora.`
        : `${accountLabel(account)}: as faturas oficiais não vieram. As compras entram pela data e pelo fechamento do cartão.`,
    ),
  ];
}

function summaryText(summary: BankSyncSummary): string {
  const parts = [
    [summary.transactions, 'lançamento da conta', 'lançamentos da conta'],
    [summary.purchases, 'compra no cartão', 'compras no cartão'],
    [summary.refunds, 'estorno', 'estornos'],
    [summary.bills, 'fatura oficial', 'faturas oficiais'],
    [summary.updated, 'atualizado', 'atualizados'],
    [summary.replaced, 'provisória retirada', 'provisórias retiradas'],
  ] as const;
  const text = parts.filter(([total]) => total > 0).map(([total, one, many]) => `${total} ${total === 1 ? one : many}`);
  return text.length > 0 ? `Sincronizado: ${text.join(', ')}.` : 'Sincronizado: nada novo desde a última vez.';
}

/**
 * Brings the accounts and cards of the site owner from the bank (cloud builds only). Nobody
 * else sees the panel: the server says who the owner is. Nothing is saved before the preview
 * is confirmed.
 */
export default function BankSync({ onOpenRules }: { onOpenRules: () => void }) {
  const { provider } = useAuth();
  const bank = provider.bank;
  const { transactions, cardPurchases, cardAccounts, rules, bankLinks, bankBills, deletions, applyBankSync } =
    useFinance();
  const titleId = useId();
  const [status, setStatus] = useState<BankStatus | 'offline' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [accepted, setAccepted] = useState(false);
  const [step, setStep] = useState<Step>({ name: 'idle' });
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (!bank) return;
    let cancelled = false;
    fetchBankStatus(bank).then(
      result => { if (!cancelled) setStatus(result); },
      err => { if (!cancelled) setStatus(err instanceof BankError && err.code === 'network' ? 'offline' : null); },
    );
    return () => { cancelled = true; };
  }, [bank, attempt]);

  const vault = useMemo(
    () => ({
      transactions,
      purchases: cardPurchases,
      cards: cardAccounts,
      rules,
      links: bankLinks,
      bills: bankBills,
      deletions,
    }),
    [transactions, cardPurchases, cardAccounts, rules, bankLinks, bankBills, deletions],
  );
  const previewInput = step.name === 'preview' ? step.input : null;
  const plan = useMemo(() => (previewInput ? planBankSync(vault, previewInput) : null), [vault, previewInput]);

  // Offline there is no way to know who the owner is, but only the owner has links.
  if (!bank || status === null || (status === 'offline' && bankLinks.length === 0)) return null;

  function mappingData(): MappingData {
    const today = brazilDay(new Date().toISOString())!;
    return { transactions, purchases: cardPurchases, cards: cardAccounts, links: bankLinks, today };
  }

  async function run(label: string, action: () => Promise<void>, fallback: string) {
    setError('');
    setBusy(label);
    try {
      await action();
    } catch (err) {
      if (err instanceof BankError && err.code === 'consent-required') {
        setStatus({ configured: true, consented: false });
        setStep({ name: 'idle' });
      }
      setError(errorText(err, fallback));
    } finally {
      setBusy('');
    }
  }

  function turnOn() {
    void run('Ligando...', async () => {
      await bank!.enable();
      setStatus({ configured: true, consented: true });
      setAccepted(false);
    }, 'Não foi possível ligar a sincronização. Tente de novo.');
  }

  function turnOff() {
    void run('Desligando...', async () => {
      await bank!.disable();
      setStatus(current => (current && current !== 'offline' ? { ...current, consented: false } : current));
      setStep({ name: 'idle' });
    }, 'Não foi possível desligar a sincronização. Tente de novo.');
  }

  function start(reviewAll: boolean) {
    setStep({ name: 'idle' });
    void run('Procurando as suas contas...', async () => {
      const found = await fetchConnections(bank!);
      const accounts = found.connections.flatMap(connection => connection.accounts);
      const data = mappingData();
      const pending = reviewAll ? accounts : accountsToMap(accounts, data);
      if (pending.length > 0) {
        setStep({ name: 'mapping', found, choices: pending.map(account => initialChoice(account, data)) });
      } else {
        await read(found, { links: [], newCards: [] });
      }
    }, 'Não foi possível sincronizar.');
  }

  function confirmMapping(found: Found, choices: AccountChoice[]) {
    const liveIds = new Set(found.connections.flatMap(connection => connection.accounts).map(account => account.id));
    // With a connection out of reach, an account that is missing is not proof that it is gone.
    if (found.failures.length > 0) for (const link of bankLinks) liveIds.add(link.id);
    const resolved = resolveChoices(choices, mappingData(), liveIds, newCardId);
    if ('error' in resolved) {
      setError(resolved.error);
      return;
    }
    void run('Lendo as contas...', () => read(found, resolved), 'Não foi possível sincronizar.');
  }

  async function read(found: Found, chosen: Pick<BankSyncInput, 'links' | 'newCards'>) {
    const links = new Map([...bankLinks, ...chosen.links].map(link => [link.id, link]));
    const jobs = found.connections.flatMap(connection =>
      connection.accounts.flatMap(account => {
        const link = links.get(account.id);
        return link && !link.ignored ? [{ account, connection, from: readFrom(link, cardPurchases) }] : [];
      }),
    );
    const result = await readAccounts(bank!, jobs, ({ account }, index) =>
      setBusy(`Lendo ${accountLabel(account)} (${index + 1} de ${jobs.length})...`),
    );
    setStep({
      name: 'preview',
      input: { ...chosen, readings: result.readings, today: mappingData().today },
      warnings: [...connectionWarnings(found), ...readingWarnings(result)],
      unchecked: new Set(),
    });
  }

  function toggle(id: string, checked: boolean) {
    setStep(current => {
      if (current.name !== 'preview') return current;
      const unchecked = new Set(current.unchecked);
      if (checked) unchecked.delete(id);
      else unchecked.add(id);
      return { ...current, unchecked };
    });
  }

  function apply() {
    if (step.name !== 'preview') return;
    setStep({ name: 'done', summary: applyBankSync(step.input, step.unchecked), warnings: step.warnings });
  }

  const cancel = () => {
    setError('');
    setStep({ name: 'idle' });
  };
  const on = status !== 'offline' && status.configured && status.consented;
  const lastSync = bankLinks.flatMap(link => link.lastSyncedAt ?? []).sort().at(-1);
  const adding = plan
    ? plan.accounts
        .flatMap(account => [...account.newTransactions, ...account.newPurchases])
        .filter(item => step.name === 'preview' && !step.unchecked.has(item.id)).length
    : 0;

  return (
    <section aria-labelledby={titleId} className="dark-surface mb-4 rounded-[16px] p-4 sm:mb-6 sm:rounded-[24px] sm:p-6">
      <div className="flex flex-wrap items-center gap-3">
        <Landmark className="h-5 w-5 text-cyan-200" aria-hidden="true" />
        <h3 id={titleId} className="text-base font-bold text-white sm:text-lg">
          Sincronizar com o banco
        </h3>
        {status !== 'offline' && status.consented && (
          <button type="button" onClick={turnOff} disabled={busy !== ''} className={`${PANEL_SECONDARY} ml-auto`}>
            Desligar
          </button>
        )}
      </div>

      {status === 'offline' && (
        <div className="mt-3 text-sm leading-6 text-slate-400">
          <p>Sem conexão. A sincronização precisa de internet; o que já está no app continua aqui.</p>
          <button type="button" onClick={() => setAttempt(current => current + 1)} className={`${PANEL_SECONDARY} mt-3`}>
            Tentar de novo
          </button>
        </div>
      )}

      {status !== 'offline' && !status.configured && (
        <p className="mt-3 text-sm leading-6 text-slate-400">
          Falta configurar este recurso no servidor do site. O passo a passo está em{' '}
          <code className="text-slate-200">docs/deploy/cloudflare.md</code>, na seção da sincronização com o banco.
        </p>
      )}

      {status !== 'offline' && status.configured && !status.consented && (
        <div className="mt-3 text-sm leading-6 text-slate-400">
          <p>
            Desligado. Se você ligar, a <strong className="text-slate-200">Pluggy</strong>, empresa que presta o serviço
            de Open Finance, vê e guarda o seu extrato e as suas faturas. A cada sincronização, eles passam em claro pelo
            servidor do app na Cloudflare, que não os guarda. Aqui, continuam cifrados. É uma exceção à regra de que o
            servidor não vê os seus dados.{' '}
            <a href={legalHash('privacidade')} className="underline underline-offset-4 hover:text-cyan-200">
              Política de privacidade
            </a>
          </p>
          <label className="mt-3 flex cursor-pointer items-start gap-3 text-slate-200">
            <input
              type="checkbox"
              checked={accepted}
              onChange={event => setAccepted(event.target.checked)}
              className="mt-1.5 h-4 w-4 flex-shrink-0 rounded accent-cyan-400"
            />
            <span>
              Li e concordo em buscar o meu extrato e as minhas faturas pela Pluggy (política versão {LEGAL_VERSION}).
            </span>
          </label>
          <button
            type="button"
            onClick={turnOn}
            disabled={!accepted || busy !== ''}
            className={`${PANEL_PRIMARY} mt-3`}
            style={{ background: CTA_GRADIENT }}
          >
            Ligar a sincronização
          </button>
        </div>
      )}

      {on && (step.name === 'idle' || step.name === 'done') && (
        <div className="mt-3">
          {step.name === 'done' && (
            <>
              <StepText>
                <span className="flex items-start gap-2 font-semibold text-emerald-100">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 flex-shrink-0" aria-hidden="true" />
                  {summaryText(step.summary)}
                </span>
              </StepText>
              <Warnings items={step.warnings} />
              {step.summary.uncategorized > 0 && (
                <div className="mb-3 mt-3 text-sm leading-6 text-slate-300">
                  <p>
                    {step.summary.uncategorized === 1
                      ? '1 lançamento novo ficou em "Outros".'
                      : `${step.summary.uncategorized} lançamentos novos ficaram em "Outros".`}
                  </p>
                  <button type="button" onClick={onOpenRules} className={`${PANEL_SECONDARY} mt-2`}>
                    Organizar com IA
                  </button>
                </div>
              )}
            </>
          )}
          {step.name === 'idle' && (
            <p className="text-sm leading-6 text-slate-400">
              Busca o extrato e as faturas do banco. Você confere tudo antes de entrar.
              {lastSync && ` Dados do banco até ${new Date(lastSync).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}.`}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => start(false)}
              disabled={busy !== ''}
              className={PANEL_PRIMARY}
              style={{ background: CTA_GRADIENT }}
            >
              Sincronizar
            </button>
            {bankLinks.length > 0 && (
              <button type="button" onClick={() => start(true)} disabled={busy !== ''} className={PANEL_SECONDARY}>
                Rever contas
              </button>
            )}
          </div>
        </div>
      )}

      {on && step.name === 'mapping' && (
        <div className="mt-3">
          <StepText>Diga para onde vai cada conta. A resposta fica guardada para as próximas vezes.</StepText>
          <Warnings items={connectionWarnings(step.found)} />
          <BankMapping
            choices={step.choices}
            data={mappingData()}
            onChange={(index, choice) =>
              setStep({ ...step, choices: step.choices.map((item, i) => (i === index ? choice : item)) })
            }
          />
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => confirmMapping(step.found, step.choices)}
              disabled={busy !== ''}
              className={PANEL_PRIMARY}
              style={{ background: CTA_GRADIENT }}
            >
              Ver o que vai entrar
            </button>
            <button type="button" onClick={cancel} disabled={busy !== ''} className={PANEL_SECONDARY}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      {on && step.name === 'preview' && plan && (
        <div className="mt-3">
          <StepText>
            {plan.accounts.length === 0
              ? 'Nenhuma conta foi lida.'
              : 'Confira o que vai entrar. Nada foi gravado ainda, e o que você desmarcar não volta nas próximas vezes.'}
          </StepText>
          <Warnings items={step.warnings} />
          <BankPreview plan={plan} unchecked={step.unchecked} onToggle={toggle} />
          <div className="mt-3 flex flex-wrap gap-2">
            {(plan.accounts.length > 0 || step.input.links.length > 0) && (
              <button type="button" onClick={apply} className={PANEL_PRIMARY} style={{ background: CTA_GRADIENT }}>
                {adding === 0 ? 'Concluir' : adding === 1 ? 'Adicionar 1 lançamento' : `Adicionar ${adding} lançamentos`}
              </button>
            )}
            <button type="button" onClick={cancel} className={PANEL_SECONDARY}>
              Cancelar
            </button>
          </div>
        </div>
      )}

      <p role="status" className={busy ? 'mt-3 flex items-center gap-2 text-sm text-slate-300' : 'sr-only'}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
        {busy}
      </p>
      <ErrorMessage message={error} />
    </section>
  );
}

/** First line of a step. Takes the focus, so keyboard and screen reader follow the change. */
function StepText({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <div ref={ref} tabIndex={-1} className="text-sm leading-6 text-slate-300 outline-none">
      {children}
    </div>
  );
}

function Warnings({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul aria-label="Avisos" className="mt-3 space-y-2 rounded-xl bg-amber-500/10 px-4 py-3 text-sm leading-6 text-amber-100">
      {items.map(item => (
        <li key={item} className="flex items-start gap-2 [overflow-wrap:anywhere]">
          <AlertTriangle className="mt-1 h-4 w-4 flex-shrink-0" aria-hidden="true" />
          <span className="min-w-0">{item}</span>
        </li>
      ))}
    </ul>
  );
}
