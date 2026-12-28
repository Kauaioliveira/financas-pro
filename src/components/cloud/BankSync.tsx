import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Landmark, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/useAuth';
import { useFinance } from '../../context/useFinance';
import { BankError, fetchBankStatus, fetchConnections, readAccounts } from '../../lib/bank/client';
import type { AccountsRead, ConnectionFailure } from '../../lib/bank/client';
import type { BankStatus } from '../../lib/bank/contract';
import { describeAccount } from '../../lib/bank/describe';
import { identifyBank } from '../../lib/bank/identify';
import {
  IGNORE,
  accountLabel,
  accountsToMap,
  configureAccounts,
  previousLink,
  resolveChoices,
} from '../../lib/bank/mapping';
import type { Answers, MappingData } from '../../lib/bank/mapping';
import { brazilDay } from '../../lib/bank/pluggy';
import type { BankAccount, BankConnection } from '../../lib/bank/pluggy';
import { ESTIMATE_DAYS, HISTORY_DAYS, addDays, planBankSync, readFrom } from '../../lib/bank/sync';
import type { AccountReading, BankSyncInput, BankSyncSummary } from '../../lib/bank/sync';
import { LEGAL_VERSION } from '../../lib/legal/documents';
import { legalHash } from '../../lib/legal/routes';
import { BankPreview } from './BankPreview';
import type { AccountRow } from './BankPreview';
import { CTA_GRADIENT, ErrorMessage, PANEL_PRIMARY, PANEL_SECONDARY } from './CloudUi';
import { errorText } from './errorText';

interface Found {
  connections: BankConnection[];
  failures: ConnectionFailure[];
}

/** What was read and what the person changed on the screen; the rest is worked out from it. */
interface Review {
  name: 'review';
  found: Found;
  readings: AccountReading[];
  warnings: string[];
  /** Accounts being configured: new ones, and those opened with "Alterar". */
  configuring: ReadonlySet<string>;
  failed: ReadonlySet<string>;
  /** Id of the card each account would create, fixed so the preview does not change. */
  cardIds: Record<string, string>;
  answers: Record<string, Answers>;
  open: ReadonlySet<string>;
  unchecked: ReadonlySet<string>;
  distinct: ReadonlySet<string>;
  acceptedClosing: ReadonlySet<string>;
}

type Step = { name: 'idle' } | Review | { name: 'done'; summary: BankSyncSummary; warnings: string[] };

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

const accountsOf = (found: Found) => found.connections.flatMap(connection => connection.accounts);

/** With a connection out of reach, an account that is missing is not proof that it is gone. */
function liveAccounts({ connections, failures }: Found, data: MappingData): Set<string> {
  const ids = new Set(connections.flatMap(connection => connection.accounts).map(account => account.id));
  if (failures.length > 0) for (const link of data.links) ids.add(link.id);
  return ids;
}

/** The bank the app recognizes for the account, or the name of the connection. */
function titleOf(account: BankAccount, found: Found, data: MappingData, chosen?: string): string {
  const neighbors = found.connections.find(item => item.accounts.includes(account))?.accounts ?? [];
  const link = data.links.find(item => item.id === account.id);
  const institution =
    chosen ??
    link?.bankName ??
    data.cards.find(card => card.id === link?.cardId)?.bankName ??
    identifyBank(account, neighbors, data.cards)?.name;
  return accountLabel({ ...account, institution: institution ?? account.institution });
}

/** Accounts that will be read, each one from the day its situation asks for. */
function readingJobs(found: Found, data: MappingData, configuring: ReadonlySet<string>) {
  const history = addDays(data.today, -HISTORY_DAYS);
  const ids = new Set(accountsOf(found).map(account => account.id));
  return found.connections.flatMap(connection =>
    connection.accounts.flatMap(account => {
      if (configuring.has(account.id)) {
        const cutoff = previousLink(account, null, data, ids)?.cutoff;
        return [{ account, connection, from: cutoff && cutoff < history ? cutoff : history }];
      }
      const link = data.links.find(item => item.id === account.id);
      if (!link || link.ignored) return [];
      const estimated = data.cards.some(card => card.id === link.cardId && card.closingDayEstimated);
      const from = readFrom(link, data.purchases, estimated ? addDays(data.today, -ESTIMATE_DAYS) : undefined);
      return [{ account, connection, from }];
    }),
  );
}

function toggled(set: ReadonlySet<string>, id: string, present: boolean): Set<string> {
  const next = new Set(set);
  if (present) next.add(id);
  else next.delete(id);
  return next;
}

function summaryText(summary: BankSyncSummary): string {
  const parts = [
    [summary.transactions, 'lançamento da conta', 'lançamentos da conta'],
    [summary.purchases, 'compra no cartão', 'compras no cartão'],
    [summary.refunds, 'estorno', 'estornos'],
    [summary.recognized, 'reconhecido no que já estava no app', 'reconhecidos no que já estava no app'],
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
  const {
    transactions,
    cardPurchases,
    cardAccounts,
    cardInvoices,
    rules,
    bankLinks,
    bankBills,
    deletions,
    applyBankSync,
  } = useFinance();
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
      // Only the paid marks matter here, and they are in the invoices on screen.
      invoices: cardInvoices,
      deletions,
    }),
    [transactions, cardPurchases, cardAccounts, rules, bankLinks, bankBills, cardInvoices, deletions],
  );
  const review = step.name === 'review' ? step : null;
  const view = review ? buildReview(review) : null;

  // Offline there is no way to know who the owner is, but only the owner has links.
  if (!bank || status === null || (status === 'offline' && bankLinks.length === 0)) return null;

  function mappingData(): MappingData {
    const today = brazilDay(new Date().toISOString())!;
    return { transactions, purchases: cardPurchases, cards: cardAccounts, links: bankLinks, today };
  }

  /** Everything the screen shows, from what was read and what the person answered. */
  function buildReview(current: Review) {
    const { found, readings, answers, cardIds } = current;
    const data = mappingData();
    const accounts = accountsOf(found);
    const liveIds = liveAccounts(found, data);
    const setups = configureAccounts({
      accounts: accounts.filter(account => current.configuring.has(account.id) && !current.failed.has(account.id)),
      connections: found.connections.map(connection => connection.accounts),
      readings,
      data,
      answers,
      liveIds,
    });
    const resolved = resolveChoices(
      setups.filter(setup => !setup.question).map(setup => setup.choice),
      data,
      liveIds,
      accountId => cardIds[accountId],
    );
    const chosen = 'error' in resolved ? { links: [], newCards: [] } : resolved;
    const input: BankSyncInput = {
      ...chosen,
      readings,
      today: data.today,
      distinct: [...current.distinct],
      acceptedClosing: [...current.acceptedClosing],
    };
    const plan = planBankSync(vault, input);

    const rows: AccountRow[] = accounts.map(account => {
      const setup = setups.find(item => item.choice.account.id === account.id) ?? null;
      const link = bankLinks.find(item => item.id === account.id);
      const to = setup
        ? setup.choice
        : link && { target: link.ignored ? IGNORE : (link.cardId ?? link.bankName ?? ''), cutoff: link.cutoff };
      const card = plan.data.cards.find(item => item.id === to?.target);
      const accountPlan = plan.accounts.find(item => item.link.id === account.id) ?? null;
      return {
        account,
        title: titleOf(account, found, data, setup?.bank?.name),
        summary: to && !setup?.question ? describeAccount(to, card, data.today) : null,
        setup,
        plan: accountPlan,
        closing: plan.closing.find(change => change.cardId === accountPlan?.link.cardId) ?? null,
        failed: current.failed.has(account.id),
        open: current.open.has(account.id),
        since: readings.find(item => item.accountId === account.id)?.from ?? addDays(data.today, -HISTORY_DAYS),
      };
    });
    const adding = plan.accounts
      .flatMap(account => [...account.newTransactions, ...account.newPurchases])
      .filter(item => !current.unchecked.has(item.id)).length;

    return {
      data,
      input,
      plan,
      rows,
      adding,
      asking: setups.some(setup => setup.question),
      problem: 'error' in resolved ? resolved.error : '',
    };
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

  async function readJobs(jobs: ReturnType<typeof readingJobs>) {
    const result = await readAccounts(bank!, jobs, ({ account }, index) =>
      setBusy(`Lendo ${accountLabel(account)} (${index + 1} de ${jobs.length})...`),
    );
    return { ...result, warnings: readingWarnings(result) };
  }

  function start() {
    setStep({ name: 'idle' });
    void run('Procurando as suas contas...', async () => {
      const found = await fetchConnections(bank!);
      const data = mappingData();
      const configuring = new Set(accountsToMap(accountsOf(found), data).map(account => account.id));
      const result = await readJobs(readingJobs(found, data, configuring));
      setStep({
        name: 'review',
        found,
        readings: result.readings,
        warnings: [...connectionWarnings(found), ...result.warnings],
        configuring,
        failed: new Set(result.failures.map(item => item.account.id)),
        cardIds: Object.fromEntries(accountsOf(found).map(account => [account.id, newCardId()])),
        answers: {},
        open: new Set(),
        unchecked: new Set(),
        distinct: new Set(),
        acceptedClosing: new Set(),
      });
    }, 'Não foi possível sincronizar.');
  }

  function change(update: (current: Review) => Partial<Review>) {
    setError('');
    setStep(current => (current.name === 'review' ? { ...current, ...update(current) } : current));
  }

  /** "Alterar": shows the fields. An account already linked is read farther back first. */
  function edit(account: BankAccount) {
    if (!review) return;
    const open = !review.open.has(account.id);
    if (review.configuring.has(account.id) && !review.failed.has(account.id)) {
      change(current => ({ open: toggled(current.open, account.id, open) }));
      return;
    }
    void run(`Lendo ${accountLabel(account)}...`, async () => {
      const configuring = new Set([account.id]);
      const jobs = readingJobs(review.found, mappingData(), configuring).filter(job => job.account.id === account.id);
      const result = await readJobs(jobs);
      if (result.failures.length > 0) {
        setError(result.failures[0].message);
        return;
      }
      change(current => ({
        readings: [...current.readings.filter(item => item.accountId !== account.id), ...result.readings],
        configuring: toggled(current.configuring, account.id, true),
        failed: toggled(current.failed, account.id, false),
        open: toggled(current.open, account.id, true),
      }));
    }, 'Não foi possível ler essa conta.');
  }

  function apply() {
    if (!review || !view) return;
    setStep({ name: 'done', summary: applyBankSync(view.input, review.unchecked), warnings: review.warnings });
  }

  const cancel = () => {
    setError('');
    setStep({ name: 'idle' });
  };
  const on = status !== 'offline' && status.configured && status.consented;
  const lastSync = bankLinks.flatMap(link => link.lastSyncedAt ?? []).sort().at(-1);
  const blocked = Boolean(view && (view.asking || view.problem));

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
          <button
            type="button"
            onClick={start}
            disabled={busy !== ''}
            className={`${PANEL_PRIMARY} mt-3`}
            style={{ background: CTA_GRADIENT }}
          >
            Sincronizar
          </button>
        </div>
      )}

      {on && review && view && (
        <div className="mt-3">
          <StepText>
            {view.rows.length === 0
              ? 'Nenhuma conta foi encontrada.'
              : 'Confira e confirme. Nada foi gravado ainda, e o que você desmarcar não volta nas próximas vezes.'}
          </StepText>
          <Warnings items={review.warnings} />
          <BankPreview
            rows={view.rows}
            cards={cardAccounts}
            today={view.data.today}
            paymentMatches={view.plan.paymentMatches}
            unchecked={review.unchecked}
            distinct={review.distinct}
            onToggle={(id, checked) => change(current => ({ unchecked: toggled(current.unchecked, id, !checked) }))}
            onDistinct={(id, distinct) => change(current => ({ distinct: toggled(current.distinct, id, distinct) }))}
            onAcceptClosing={(id, accepted) =>
              change(current => ({ acceptedClosing: toggled(current.acceptedClosing, id, accepted) }))
            }
            onEdit={edit}
            onAnswer={(id, answers) =>
              change(current => ({ answers: { ...current.answers, [id]: { ...current.answers[id], ...answers } } }))
            }
          />
          <ErrorMessage message={view.problem} />
          {view.asking && <p className="mt-3 text-sm text-amber-100">Responda o que falta acima para continuar.</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            {(view.plan.accounts.length > 0 || view.input.links.length > 0) && (
              <button
                type="button"
                onClick={apply}
                disabled={blocked || busy !== ''}
                className={PANEL_PRIMARY}
                style={{ background: CTA_GRADIENT }}
              >
                {view.adding === 0 ? 'Concluir' : view.adding === 1 ? 'Adicionar 1 lançamento' : `Adicionar ${view.adding} lançamentos`}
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
