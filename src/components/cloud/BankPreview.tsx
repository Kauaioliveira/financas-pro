import type { CardAccount, CardPurchase, Transaction } from '../../types';
import { PAYMENT_CATEGORY } from '../../lib/bank/sync';
import type { AccountPlan, BankSyncPlan, ClosingChange, SkippedCounts } from '../../lib/bank/sync';
import type { AccountLine } from '../../lib/bank/describe';
import type { AccountSetup, Answers } from '../../lib/bank/mapping';
import type { BankAccount } from '../../lib/bank/pluggy';
import { purchaseValue } from '../../utils/credit';
import { formatCurrency, formatDate } from '../../utils/parser';
import { AccountFields, BankQuestion } from './BankMapping';

const SKIPPED: Array<[keyof SkippedCounts, string, string]> = [
  ['known', 'já estava no app', 'já estavam no app'],
  ['cardPayments', 'pagamento de fatura reconhecido no cartão (não é compra)', 'pagamentos de fatura reconhecidos no cartão (não são compras)'],
  ['beforeCutoff', 'anterior à data de início', 'anteriores à data de início'],
  ['ignored', 'que você já tinha tirado', 'que você já tinha tirado'],
  ['scheduled', 'agendado, que ainda não aconteceu', 'agendados, que ainda não aconteceram'],
  ['foreign', 'em outra moeda sem o valor em reais', 'em outra moeda sem o valor em reais'],
];

const CLOSING_SOURCE: Record<ClosingChange['origin'], string> = {
  bank: 'Pelo banco',
  bills: 'Pelas faturas',
  purchases: 'Pelas compras',
  estimate: 'Pela estimativa',
};

const count = (total: number, one: string, many: string) => `${total} ${total === 1 ? one : many}`;
const movedText = (moved: number) => (moved > 0 ? ` ${count(moved, 'compra muda', 'compras mudam')} de fatura.` : '');

/** One account found at the bank: what will happen to it and what enters. */
export interface AccountRow {
  account: BankAccount;
  title: string;
  /** Null while the app still has a question about it. */
  summary: AccountLine | null;
  /** Present when it is being configured: new, or opened with "Alterar". */
  setup: AccountSetup | null;
  plan: AccountPlan | null;
  closing: ClosingChange | null;
  failed: boolean;
  open: boolean;
  /** First day read from the bank. */
  since: string;
}

interface Actions {
  onToggle: (id: string, checked: boolean) => void;
  onDistinct: (id: string, distinct: boolean) => void;
  onAcceptClosing: (cardId: string, accepted: boolean) => void;
  onEdit: (account: BankAccount) => void;
  onAnswer: (accountId: string, answers: Answers) => void;
}

interface Choices {
  unchecked: ReadonlySet<string>;
  distinct: ReadonlySet<string>;
}

/** Each account with where it goes and what would enter. Everything comes ticked. */
export function BankPreview({
  rows,
  cards,
  today,
  paymentMatches,
  ...props
}: {
  rows: AccountRow[];
  cards: CardAccount[];
  today: string;
  paymentMatches: BankSyncPlan['paymentMatches'];
} & Choices &
  Actions) {
  const groups = [
    { title: 'Conta', rows: rows.filter(row => row.account.kind === 'bank') },
    { title: 'Cartão', rows: rows.filter(row => row.account.kind === 'card') },
  ];
  return (
    <div className="mt-3 space-y-4">
      {groups.map(
        group =>
          group.rows.length > 0 && (
            <section key={group.title} aria-label={group.title}>
              <h5 className="text-xs font-bold uppercase tracking-wide text-slate-400">{group.title}</h5>
              <div className="mt-2 space-y-3">
                {group.rows.map(row => (
                  <AccountBox key={row.account.id} row={row} cards={cards} today={today} {...props} />
                ))}
              </div>
            </section>
          ),
      )}
      {paymentMatches.length > 0 && (
        <section aria-label="Pagamentos de fatura que já estavam no app">
          <h5 className="text-xs font-bold uppercase tracking-wide text-slate-400">Já no app: pagamento de fatura</h5>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            Estas saídas têm o mesmo valor e quase a mesma data do pagamento de uma fatura. Marcadas, deixam de contar
            como gasto, porque a fatura já conta. Desmarque se for outra coisa.
          </p>
          <ItemList
            label="Saídas que parecem pagamento de fatura"
            items={paymentMatches.map(item => ({ item, value: item.amount, marks: [] }))}
            unchecked={props.unchecked}
            onToggle={props.onToggle}
          />
        </section>
      )}
    </div>
  );
}

function AccountBox({
  row,
  cards,
  today,
  unchecked,
  distinct,
  onToggle,
  onDistinct,
  onAcceptClosing,
  onEdit,
  onAnswer,
}: { row: AccountRow; cards: CardAccount[]; today: string } & Choices & Actions) {
  const { account, title, summary, setup, plan, closing, failed, open } = row;
  const answer = (answers: Answers) => onAnswer(account.id, answers);

  return (
    <div role="group" aria-label={title} className="rounded-xl border border-white/8 bg-slate-950/35 p-3">
      <div className="flex items-start gap-2">
        <h6 className="min-w-0 flex-1 text-sm font-semibold text-slate-100 [overflow-wrap:anywhere]">{title}</h6>
        <button
          type="button"
          onClick={() => onEdit(account)}
          aria-expanded={open}
          className="flex-shrink-0 cursor-pointer rounded px-1 text-xs font-semibold text-cyan-200 underline underline-offset-4 hover:text-cyan-100"
        >
          Alterar
        </button>
      </div>
      {summary && (
        <>
          <p className="mt-1 text-sm leading-6 text-slate-200 [overflow-wrap:anywhere]">{summary.line}</p>
          {summary.note && <p className="text-xs leading-5 text-slate-400">{summary.note}</p>}
        </>
      )}
      {failed && <p className="mt-1 text-sm text-amber-100">Não foi lida agora. Sincronize de novo mais tarde.</p>}
      {setup && <BankQuestion setup={setup} onAnswer={answer} />}
      {setup && open && <AccountFields setup={setup} cards={cards} since={row.since} today={today} onAnswer={answer} />}

      {closing && !closing.suggestion && (
        <p className="mt-2 text-xs leading-5 text-cyan-100">
          {CLOSING_SOURCE[closing.origin]}, o fechamento é dia {closing.to}, e não dia {closing.from}: corrigido.
          {movedText(closing.moved)}
        </p>
      )}
      {closing?.suggestion && (
        <label className="mt-2 flex cursor-pointer items-start gap-3 text-xs leading-5 text-amber-100">
          <input
            type="checkbox"
            checked={closing.applied}
            onChange={event => onAcceptClosing(closing.cardId, event.target.checked)}
            className="mt-0.5 h-4 w-4 flex-shrink-0 rounded accent-cyan-400"
          />
          <span>
            {CLOSING_SOURCE[closing.origin]}, o fechamento é dia {closing.to}, e o cartão está com dia {closing.from}.
            Usar dia {closing.to}.{movedText(closing.moved)}
          </span>
        </label>
      )}

      {plan && (
        <AccountEntries
          title={title}
          plan={plan}
          unchecked={unchecked}
          distinct={distinct}
          onToggle={onToggle}
          onDistinct={onDistinct}
        />
      )}
    </div>
  );
}

function AccountEntries({
  title,
  plan,
  unchecked,
  distinct,
  onToggle,
  onDistinct,
}: { title: string; plan: AccountPlan } & Choices & Pick<Actions, 'onToggle' | 'onDistinct'>) {
  const { link, newTransactions, newPurchases, recognized, skipped, bills } = plan;
  const items: PreviewItem[] = [
    ...newTransactions.map(item => ({
      item,
      value: item.amount,
      marks: item.category === PAYMENT_CATEGORY && item.amount < 0 ? ['Pagamento de fatura'] : [],
    })),
    ...newPurchases.map(item => ({
      item,
      value: purchaseValue(item),
      marks: [...(item.refund ? ['Estorno'] : []), ...(item.provisional ? ['Provisória'] : [])],
    })),
  ].sort((a, b) => b.item.date.localeCompare(a.item.date));
  /** Recognized and then said to be something else: still listed, so it can be undone. */
  const separated = items.filter(({ item }) => distinct.has(item.id));

  const kept = items.filter(({ item }) => !unchecked.has(item.id));
  const positive = kept.filter(({ value }) => value > 0);
  const negative = kept.filter(({ value }) => value < 0);
  const sum = (list: PreviewItem[]) => formatCurrency(list.reduce((total, { value }) => total + Math.abs(value), 0));
  const totals =
    link.kind === 'bank'
      ? [`${count(positive.length, 'entrada', 'entradas')}: ${sum(positive)}`, `${count(negative.length, 'saída', 'saídas')}: ${sum(negative)}`]
      : [
          `${count(positive.length, 'compra', 'compras')}: ${sum(positive)}`,
          `${count(negative.length, 'estorno', 'estornos')}: ${sum(negative)}`,
          count(newPurchases.filter(item => item.provisional && !unchecked.has(item.id)).length, 'provisória', 'provisórias'),
        ];
  const valueOf = (item: Transaction | CardPurchase) => ('cardId' in item ? purchaseValue(item) : item.amount);

  return (
    <>
      <p className="mt-2 text-sm text-slate-300">{totals.join(' · ')}</p>
      {items.length > 0 && (
        <ItemList label={`Lançamentos novos de ${title}`} items={items} unchecked={unchecked} onToggle={onToggle} />
      )}
      {newPurchases.some(item => item.provisional) && (
        <p className="mt-2 text-xs leading-5 text-slate-400">
          Provisória é a compra da fatura aberta ou a parcela futura: o banco ainda pode mudá-la, e a próxima
          sincronização atualiza.
        </p>
      )}
      {(recognized.length > 0 || separated.length > 0) && (
        <div className="mt-3">
          <p className="text-xs font-semibold leading-5 text-emerald-100">
            {count(recognized.length, 'reconhecido no que já estava no app', 'reconhecidos no que já estava no app')}: não{' '}
            {recognized.length === 1 ? 'entra' : 'entram'} de novo
          </p>
          <ul
            aria-label={`Reconhecidos em ${title}`}
            className="mt-1 max-h-60 divide-y divide-white/8 overflow-y-auto rounded-xl border border-white/8"
          >
            {[
              ...recognized.map(({ item, match }) => ({ item, match })),
              ...separated.map(({ item }) => ({ item, match: null })),
            ]
              .sort((a, b) => b.item.date.localeCompare(a.item.date) || a.item.id.localeCompare(b.item.id))
              .map(({ item, match }) => (
                <li key={item.id} className="px-3 py-2 text-xs leading-5">
                  <p className="flex gap-3 text-slate-100">
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {formatDate(item.date)} · {item.description}
                    </span>
                    <span className="flex-shrink-0 font-mono tabular-nums">{formatCurrency(valueOf(item))}</span>
                  </p>
                  <p className="text-slate-400 [overflow-wrap:anywhere]">
                    {match ? `No app: ${formatDate(match.date)} · ${match.description}` : 'Vai entrar como outro'}
                  </p>
                  <label className="mt-1 inline-flex cursor-pointer items-center gap-2 text-slate-300">
                    <input
                      type="checkbox"
                      checked={!match}
                      onChange={event => onDistinct(item.id, event.target.checked)}
                      className="h-4 w-4 flex-shrink-0 rounded accent-cyan-400"
                    />
                    É outro lançamento
                  </label>
                </li>
              ))}
          </ul>
        </div>
      )}
      {bills.length > 0 && (
        <div className="mt-2 text-xs leading-5 text-slate-300">
          <p className="font-semibold">Faturas oficiais</p>
          <ul>
            {[...bills]
              .sort((a, b) => a.dueDate.localeCompare(b.dueDate))
              .map(bill => (
                <li key={bill.id}>
                  Vence em {formatDate(bill.dueDate)}: {formatCurrency(bill.total)}
                </li>
              ))}
          </ul>
        </div>
      )}
      <ul className="mt-2 text-xs leading-5 text-slate-400">
        {plan.updated > 0 && <li>{count(plan.updated, 'lançamento atualizado', 'lançamentos atualizados')} com os dados do banco</li>}
        {plan.replaced > 0 && <li>{count(plan.replaced, 'provisória que o banco não traz mais sai', 'provisórias que o banco não traz mais saem')}</li>}
        {plan.provisionalKept > 0 && (
          <li>
            {count(plan.provisionalKept, 'provisória que não veio fica', 'provisórias que não vieram ficam')}: esta leitura não é
            completa o bastante para tirar nada
          </li>
        )}
        {SKIPPED.map(([key, one, many]) => skipped[key] > 0 && <li key={key}>Fora: {count(skipped[key], one, many)}</li>)}
      </ul>
    </>
  );
}

interface PreviewItem {
  item: Transaction | CardPurchase;
  value: number;
  marks: string[];
}

function ItemList({
  label,
  items,
  unchecked,
  onToggle,
}: {
  label: string;
  items: PreviewItem[];
  unchecked: ReadonlySet<string>;
  onToggle: (id: string, checked: boolean) => void;
}) {
  return (
    <ul
      aria-label={label}
      className="mt-2 max-h-72 divide-y divide-white/8 overflow-y-auto rounded-xl border border-white/8 bg-slate-950/35"
    >
      {items.map(({ item, value, marks }) => (
        <li key={item.id}>
          <label className="flex cursor-pointer items-start gap-3 px-3 py-2 text-sm">
            <input
              type="checkbox"
              checked={!unchecked.has(item.id)}
              onChange={event => onToggle(item.id, event.target.checked)}
              className="mt-1 h-4 w-4 flex-shrink-0 rounded accent-cyan-400"
            />
            <span className="min-w-0 flex-1">
              <span className="block text-slate-100 [overflow-wrap:anywhere]">{item.description}</span>
              <span className="block text-xs text-slate-400">
                {formatDate(item.date)} · {item.category}
                {marks.map(mark => (
                  <span key={mark} className="ml-2 inline-block rounded-lg bg-amber-500/10 px-2 py-0.5 font-semibold text-amber-100">
                    {mark}
                  </span>
                ))}
              </span>
            </span>
            <span className="flex-shrink-0 font-mono tabular-nums text-slate-100">{formatCurrency(value)}</span>
          </label>
        </li>
      ))}
    </ul>
  );
}
