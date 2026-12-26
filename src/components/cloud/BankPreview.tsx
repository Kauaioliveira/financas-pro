import type { CardPurchase, Transaction } from '../../types';
import { accountLabel } from '../../lib/bank/mapping';
import { PAYMENT_CATEGORY } from '../../lib/bank/sync';
import type { AccountPlan, BankSyncPlan, SkippedCounts } from '../../lib/bank/sync';
import { purchaseValue } from '../../utils/credit';
import { formatCurrency, formatDate } from '../../utils/parser';

const SKIPPED: Array<[keyof SkippedCounts, string, string]> = [
  ['known', 'já estava no app', 'já estavam no app'],
  ['cardPayments', 'pagamento de fatura reconhecido no cartão (não é compra)', 'pagamentos de fatura reconhecidos no cartão (não são compras)'],
  ['beforeCutoff', 'anterior à data de início', 'anteriores à data de início'],
  ['ignored', 'que você já tinha tirado', 'que você já tinha tirado'],
  ['scheduled', 'agendado, que ainda não aconteceu', 'agendados, que ainda não aconteceram'],
  ['foreign', 'em outra moeda sem o valor em reais', 'em outra moeda sem o valor em reais'],
];

const count = (total: number, one: string, many: string) => `${total} ${total === 1 ? one : many}`;

/** What would enter, account by account. Everything comes ticked. */
export function BankPreview({
  plan,
  unchecked,
  onToggle,
}: {
  plan: BankSyncPlan;
  unchecked: ReadonlySet<string>;
  onToggle: (id: string, checked: boolean) => void;
}) {
  const groups = [
    { title: 'Conta', accounts: plan.accounts.filter(account => account.link.kind === 'bank') },
    { title: 'Cartão', accounts: plan.accounts.filter(account => account.link.kind === 'card') },
  ];
  return (
    <div className="mt-3 space-y-4">
      {groups.map(
        ({ title, accounts }) =>
          accounts.length > 0 && (
            <section key={title} aria-label={title}>
              <h5 className="text-xs font-bold uppercase tracking-wide text-slate-400">{title}</h5>
              <div className="mt-2 space-y-3">
                {accounts.map(account => (
                  <AccountPreview key={account.link.id} account={account} unchecked={unchecked} onToggle={onToggle} />
                ))}
              </div>
            </section>
          ),
      )}
      {plan.paymentMatches.length > 0 && (
        <section aria-label="Pagamentos de fatura que já estavam no app">
          <h5 className="text-xs font-bold uppercase tracking-wide text-slate-400">Já no app: pagamento de fatura</h5>
          <p className="mt-1 text-sm leading-6 text-slate-400">
            Estas saídas têm o mesmo valor e quase a mesma data do pagamento de uma fatura. Marcadas, deixam de contar
            como gasto, porque a fatura já conta. Desmarque se for outra coisa.
          </p>
          <ItemList
            label="Saídas que parecem pagamento de fatura"
            items={plan.paymentMatches.map(item => ({ item, value: item.amount, marks: [] }))}
            unchecked={unchecked}
            onToggle={onToggle}
          />
        </section>
      )}
    </div>
  );
}

function AccountPreview({
  account,
  unchecked,
  onToggle,
}: {
  account: AccountPlan;
  unchecked: ReadonlySet<string>;
  onToggle: (id: string, checked: boolean) => void;
}) {
  const { link, newTransactions, newPurchases, skipped, bills } = account;
  const label = accountLabel(link);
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

  return (
    <div className="rounded-xl border border-white/8 bg-slate-950/35 p-3">
      <h6 className="text-sm font-semibold text-slate-100">{label}</h6>
      <p className="mt-1 text-sm text-slate-300">{totals.join(' · ')}</p>
      {items.length > 0 && (
        <ItemList label={`Lançamentos novos de ${label}`} items={items} unchecked={unchecked} onToggle={onToggle} />
      )}
      {newPurchases.some(item => item.provisional) && (
        <p className="mt-2 text-xs leading-5 text-slate-400">
          Provisória é a compra da fatura aberta ou a parcela futura: o banco ainda pode mudá-la, e a próxima
          sincronização atualiza.
        </p>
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
        {account.updated > 0 && <li>{count(account.updated, 'lançamento atualizado', 'lançamentos atualizados')} com os dados do banco</li>}
        {account.replaced > 0 && <li>{count(account.replaced, 'provisória que o banco não traz mais sai', 'provisórias que o banco não traz mais saem')}</li>}
        {account.provisionalKept > 0 && (
          <li>
            {count(account.provisionalKept, 'provisória que não veio fica', 'provisórias que não vieram ficam')}: esta leitura não é
            completa o bastante para tirar nada
          </li>
        )}
        {SKIPPED.map(([key, one, many]) => skipped[key] > 0 && <li key={key}>Fora: {count(skipped[key], one, many)}</li>)}
      </ul>
    </div>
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
