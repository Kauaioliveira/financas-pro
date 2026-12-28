import { describe, expect, it } from 'vitest';
import type { BankLink, CardAccount, CardInvoice, CardPurchase, Transaction } from '../../types';
import { categorizeTransaction, reapplyCategory } from '../../utils/categorize';
import { buildCardPurchase, placeOnOfficialBills, purchaseValue, recalculateInvoices } from '../../utils/credit';
import {
  commitBankSync,
  findReplacedAccounts,
  isCardPaymentText,
  planBankSync,
  readFrom,
  splitCardEntries,
  suggestCutoff,
  withIgnoredItem,
} from './sync';
import type { AccountReading, BankBillReading, BankEntry, BankSyncData, BankSyncInput } from './sync';

const TODAY = '2026-12-15';
const CARD: CardAccount = {
  id: 'card-1',
  name: 'Cartão Teste',
  bankId: 'nubank',
  bankName: 'Nubank',
  supportedFormats: ['csv', 'pdf'],
  closingDay: 10,
  dueDay: 17,
  active: true,
  color: '#000',
  letter: 'C',
};
const link = (extra: Partial<BankLink>): BankLink => ({
  id: 'acc-card',
  kind: 'card',
  institution: 'Banco Exemplo',
  lastDigits: '1234',
  cardId: CARD.id,
  cutoff: '2026-10-01',
  lastSyncedAt: null,
  ignoredIds: [],
  ...extra,
});
const CARD_LINK = link({});
const BANK_LINK = link({ id: 'acc-bank', kind: 'bank', cardId: undefined, bankName: 'Nubank' });

const entry = (id: string, date: string, amount: number, description = `LOJA ${id}`, extra: Partial<BankEntry> = {}): BankEntry => ({
  id,
  date,
  amount,
  description,
  searchText: description,
  pending: false,
  ...extra,
});
const bill = (id: string, dueDate: string, total: number, extra: Partial<BankBillReading> = {}): BankBillReading => ({
  id,
  dueDate,
  total,
  payments: [],
  ...extra,
});
const reading = (accountId: string, entries: BankEntry[], extra: Partial<AccountReading> = {}): AccountReading => ({
  accountId,
  from: '2026-10-01',
  upToDate: true,
  dataUntil: '2026-12-15T09:00:00.000Z',
  entries,
  bills: [],
  billsFailed: false,
  foreign: 0,
  ...extra,
});
const data = (extra: Partial<BankSyncData> = {}): BankSyncData => ({
  transactions: [],
  purchases: [],
  cards: [CARD],
  rules: [],
  links: [],
  bills: [],
  ...extra,
});
const input = (readings: AccountReading[], extra: Partial<BankSyncInput> = {}): BankSyncInput => ({
  links: [CARD_LINK, BANK_LINK],
  newCards: [],
  readings,
  today: TODAY,
  ...extra,
});
const NONE: ReadonlySet<string> = new Set();
const sync = (current: BankSyncData, readings: AccountReading[], unchecked = NONE, extra: Partial<BankSyncInput> = {}) =>
  commitBankSync(current, input(readings, extra), unchecked);
/** Later syncs do not choose links again. */
const again = (current: BankSyncData, readings: AccountReading[], unchecked = NONE) =>
  sync(current, readings, unchecked, { links: [] });

const purchase = (id: string, date: string, amount: number, description: string, extra: Partial<CardPurchase> = {}): CardPurchase =>
  buildCardPurchase(
    { id, cardId: CARD.id, cardName: CARD.name, bankName: CARD.bankName, date, amount, description, category: 'Mercado', sourceFormat: 'csv', sourceName: 'a.csv', ...extra },
    CARD,
  );
const transaction = (id: string, date: string, amount: number, description: string, extra: Partial<Transaction> = {}): Transaction => ({
  id,
  date,
  amount,
  description,
  type: 'debito',
  category: 'Outros',
  bank: 'Nubank',
  ...extra,
});
const invoicesOf = (vault: BankSyncData) =>
  recalculateInvoices(vault.cards, placeOnOfficialBills(vault.purchases, vault.cards, vault.bills), [], vault.bills);

describe('regra 1: estorno diminui a fatura', () => {
  it('entra como estorno, com sinal, e desconta do total', () => {
    const { data: vault, summary } = sync(data(), [
      reading('acc-card', [entry('t1', '2026-12-01', 100), entry('t2', '2026-12-03', -30, 'ESTORNO LOJA')]),
    ]);
    expect(vault.purchases).toMatchObject([
      { id: 'bank:t1', amount: 100, sourceFormat: 'bank' },
      { id: 'bank:t2', amount: -30, refund: true },
    ]);
    expect(purchaseValue(vault.purchases[1])).toBe(-30);
    expect(invoicesOf(vault)).toMatchObject([{ id: 'card-1:2026-12', total: 70 }]);
    expect(summary).toMatchObject({ purchases: 1, refunds: 1 });
  });
});

describe('regra 2: pagamento no cartão não é compra', () => {
  it.each([
    ['Pagamento recebido', true],
    ['PAGTO DEBITO AUTOMATICO', true],
    ['Estorno de pagamento', false],
    ['Devolução', false],
    ['PAG*LojaDoBairro', false],
    ['Cancelamento de pagamento', false],
  ])('%s -> %s', (text, expected) => {
    expect(isCardPaymentText(text)).toBe(expected);
  });

  it('reconhece pelo valor e pela data do pagamento da fatura, uma vez só', () => {
    const payments = [{ id: 'p', date: '2026-11-17', amount: 500 }];
    const result = splitCardEntries(
      [
        entry('a', '2026-11-19', -500, 'CREDITO EM CONTA'),
        entry('b', '2026-11-18', -500, 'AJUSTE'),
        entry('c', '2026-11-30', -500, 'LONGE DEMAIS'),
        entry('d', '2026-11-17', -499.99, 'OUTRO VALOR'),
      ],
      payments,
    );
    expect(result.payments.map(item => item.id)).toEqual(['a']);
    expect(result.purchases.map(item => item.id)).toEqual(['b', 'c', 'd']);
  });

  it('estorno do mesmo valor não toma o lugar do pagamento', () => {
    const result = splitCardEntries(
      [entry('a', '2026-11-17', -500, 'ESTORNO LOJA'), entry('b', '2026-11-17', -500, 'PAGAMENTO')],
      [{ id: 'p', date: '2026-11-17', amount: 500 }],
    );
    expect(result.payments.map(item => item.id)).toEqual(['b']);
  });

  it('conta os pagamentos e não cria compra', () => {
    const plan = planBankSync(data(), input([reading('acc-card', [entry('t1', '2026-11-17', -500, 'Pagamento recebido')])]));
    expect(plan.accounts[0].skipped.cardPayments).toBe(1);
    expect(plan.accounts[0].newPurchases).toEqual([]);
  });

  it('id repetido na resposta não deixa o segundo virar estorno', () => {
    const repeated = entry('t1', '2026-11-17', -500, 'CREDITO');
    const plan = planBankSync(
      data(),
      input([
        reading('acc-card', [repeated, { ...repeated }], {
          bills: [bill('f1', '2026-11-17', 500, { payments: [{ id: 'f1:0', date: '2026-11-17', amount: 500 }] })],
        }),
      ]),
    );
    expect(plan.accounts[0].newPurchases).toEqual([]);
  });
});

describe('regra 3: saída da conta que paga a fatura', () => {
  const paidBill = bill('f1', '2026-11-17', 500, { payments: [{ id: 'f1:0', date: '2026-11-17', amount: 500 }] });

  it('casa pelo valor e pela data, e cada pagamento explica uma saída só', () => {
    const { data: vault } = sync(data(), [
      reading('acc-bank', [
        entry('b1', '2026-11-16', -500, 'BOLETO 123'),
        entry('b2', '2026-11-17', -500, 'BOLETO 456'),
        entry('b3', '2026-11-25', -500, 'BOLETO 789'),
      ]),
      reading('acc-card', [], { bills: [paidBill] }),
    ]);
    expect(vault.transactions.map(item => [item.externalId, item.category === 'Pagamento de Fatura'])).toEqual([
      ['b1', false],
      ['b2', true],
      ['b3', false],
    ]);
    expect(vault.transactions[1]).toMatchObject({ type: 'transferencia', categoryConfirmed: true, typeConfirmed: true });
  });

  it('a saída reconhecida pelo texto usa o pagamento antes das outras', () => {
    const { data: vault } = sync(data(), [
      reading('acc-bank', [
        entry('b1', '2026-11-17', -500, 'ALUGUEL'),
        entry('b2', '2026-11-18', -500, 'Pagamento de fatura'),
      ]),
      reading('acc-card', [], { bills: [paidBill] }),
    ]);
    expect(vault.transactions[0].category).not.toBe('Pagamento de Fatura');
    expect(vault.transactions[1].category).toBe('Pagamento de Fatura');
  });

  it('o mesmo pagamento visto na fatura e no cartão vale uma vez', () => {
    const { data: vault } = sync(data(), [
      reading('acc-card', [entry('t1', '2026-11-18', -500, 'Pagamento recebido')], { bills: [paidBill] }),
      reading('acc-bank', [entry('b1', '2026-11-17', -500, 'BOLETO A'), entry('b2', '2026-11-18', -500, 'BOLETO B')]),
    ]);
    expect(vault.transactions.filter(item => item.category === 'Pagamento de Fatura')).toHaveLength(1);
  });

  it('pagamento sincronizado antes também casa, mesmo com o cartão fora desta vez', () => {
    const first = sync(data(), [reading('acc-card', [entry('t1', '2026-12-14', -200, 'Pagamento recebido')])]).data;
    const second = again(first, [reading('acc-bank', [entry('b1', '2026-12-15', -200, 'BOLETO')])]).data;
    expect(second.transactions).toMatchObject([{ externalId: 'b1', category: 'Pagamento de Fatura' }]);
  });

  it('oferece corrigir a saída que já estava no app, e a recusa não é perguntada de novo', () => {
    const current = data({ transactions: [transaction('csv-1', '2026-11-17', -500, 'BOLETO')] });
    const readings = [reading('acc-card', [], { bills: [paidBill] })];
    expect(planBankSync(current, input(readings)).paymentMatches.map(item => item.id)).toEqual(['csv-1']);
    expect(sync(current, readings).data.transactions[0]).toMatchObject({ category: 'Pagamento de Fatura' });

    const refused = sync(current, readings, new Set(['csv-1'])).data;
    expect(refused.transactions[0]).toMatchObject({ category: 'Outros', categoryConfirmed: true });
    expect(planBankSync(refused, input(readings, { links: [] })).paymentMatches).toEqual([]);
  });

  it('fatura anterior ao corte e que não está no app: o pagamento segue como gasto', () => {
    const old = bill('f0', '2026-09-17', 300, { payments: [{ id: 'f0:0', date: '2026-09-17', amount: 300 }] });
    const current = data({ transactions: [transaction('csv-1', '2026-09-17', -300, 'BOLETO')] });
    const readings = [reading('acc-card', [], { bills: [old] })];
    expect(planBankSync(current, input(readings)).paymentMatches).toEqual([]);

    const withInvoice = { ...current, purchases: [purchase('p', '2026-09-01', 300, 'LOJA')] };
    expect(planBankSync(withInvoice, input(readings)).paymentMatches).toHaveLength(1);
  });

  it('nem "Aplicar regras" devolve o pagamento para os gastos', () => {
    const paid = sync(data(), [
      reading('acc-bank', [entry('b1', '2026-11-17', -500, 'BOLETO MERCADO')]),
      reading('acc-card', [], { bills: [paidBill] }),
    ]).data.transactions[0];
    expect(reapplyCategory(paid, [{ id: 'r', matchText: 'boleto', category: 'Moradia', enabled: true }])).toBe('Pagamento de Fatura');
  });
});

describe('regra 4: fatura oficial', () => {
  it('usa total e datas do banco, com a diferença em "Ajustes da fatura"', () => {
    const { data: vault } = sync(data(), [
      reading('acc-card', [entry('t1', '2026-11-11', 100, 'LOJA', { billId: 'f1' })], {
        bills: [bill('f1', '2026-11-18', 112.34, { closeDate: '2026-11-11' })],
      }),
    ]);
    // By date it would be in the December cycle; the bank says it is in November's.
    expect(invoicesOf(vault)).toMatchObject([
      { id: 'card-1:2026-11', dueDate: '2026-11-18', closeDate: '2026-11-11', total: 112.34, adjustment: 12.34, official: true },
    ]);
  });

  it('fatura sem nenhuma compra aqui ainda conta pelo total', () => {
    const { data: vault } = sync(data(), [reading('acc-card', [], { bills: [bill('f1', '2026-11-17', 80)] })]);
    expect(invoicesOf(vault)).toMatchObject([{ id: 'card-1:2026-11', paymentMonth: '2026-11', total: 80, purchases: [] }]);
  });

  it('a mesma fatura com id novo toma o lugar da antiga e leva as compras', () => {
    const first = sync(data(), [
      reading('acc-card', [entry('t1', '2026-11-05', 100, 'LOJA', { billId: 'f1' })], { bills: [bill('f1', '2026-11-17', 100)] }),
    ]).data;
    const second = again(first, [reading('acc-card', [], { bills: [bill('f9', '2026-11-17', 100)] })]).data;
    expect(second.bills.map(item => item.id)).toEqual(['f9']);
    expect(second.purchases[0].billId).toBe('f9');
    expect(invoicesOf(second)).toHaveLength(1);
  });

  it('fatura antes do corte não entra, nem a aberta que ainda vem zerada', () => {
    const { data: vault } = sync(data(), [
      reading('acc-card', [], { bills: [bill('f0', '2026-09-17', 300), bill('f3', '2027-01-17', 0)] }),
    ]);
    expect(vault.bills).toEqual([]);
  });
});

describe('regra 5: conta', () => {
  it('nunca é crédito, e "Aplicar regras" não desfaz', () => {
    const text = 'COMPRA NO CARTAO DE CREDITO LOJA';
    expect(categorizeTransaction(text, -50)).toBe('credito');
    const { data: vault } = sync(data(), [reading('acc-bank', [entry('b1', '2026-12-01', -50, text)])]);
    expect(vault.transactions[0]).toMatchObject({ type: 'debito', typeConfirmed: true, bank: 'Nubank', amount: -50 });
  });

  it('entrada não vira gasto e agendado não entra', () => {
    const readings = [
      reading('acc-bank', [
        entry('b1', '2026-12-01', 3000, 'SALARIO'),
        entry('b2', '2026-12-28', -90, 'CONTA DE LUZ', { pending: true }),
        entry('b3', '2026-12-02', 500, 'PAGAMENTO FATURA RECEBIDO'),
      ]),
    ];
    const { data: vault, summary } = sync(data(), readings);
    expect(vault.transactions.map(item => item.amount)).toEqual([3000, 500]);
    expect(vault.transactions[1].categoryConfirmed).toBeUndefined();
    expect(summary.payments).toBe(0);
    expect(planBankSync(data(), input(readings)).accounts[0].skipped.scheduled).toBe(1);
  });
});

describe('regra 6: provisórias', () => {
  const pending = (id: string, date: string, amount: number, description: string) =>
    entry(id, date, amount, description, { pending: true });
  const first = () =>
    sync(data({ purchases: [purchase('csv', '2026-12-02', 9, 'DO ARQUIVO')] }), [
      reading('acc-card', [pending('t1', '2026-12-12', 100, 'LOJA A'), pending('t2', '2026-12-13', 50, 'LOJA B')]),
    ]).data;
  const ids = (vault: BankSyncData) => vault.purchases.map(item => item.externalId ?? item.id);

  it('mesmo id: atualiza os dados do banco e guarda a categoria escolhida', () => {
    const current = first();
    current.purchases = current.purchases.map(item =>
      item.externalId === 't1' ? { ...item, category: 'Presente', categoryConfirmed: true } : item,
    );
    const { data: vault, summary } = again(current, [
      reading('acc-card', [entry('t1', '2026-12-12', 101, 'LOJA A FINAL'), pending('t2', '2026-12-13', 50, 'LOJA B')]),
    ]);
    const updated = vault.purchases.find(item => item.externalId === 't1')!;
    expect(updated).toMatchObject({ amount: 101, description: 'LOJA A FINAL', category: 'Presente', categoryConfirmed: true });
    expect(updated.provisional).toBeUndefined();
    expect(summary).toMatchObject({ purchases: 0, updated: 1, replaced: 0 });
  });

  it('a que não voltou é trocada pelo que veio; o resto fica', () => {
    const { data: vault, summary } = again(first(), [
      reading('acc-card', [entry('t9', '2026-12-13', 102, 'LOJA A SP'), pending('t2', '2026-12-13', 50, 'LOJA B')]),
    ]);
    expect(ids(vault)).toEqual(['csv', 't2', 't9']);
    expect(summary).toMatchObject({ purchases: 1, replaced: 1 });
  });

  it.each([
    ['conexão desatualizada', { upToDate: false }],
    ['faturas que falharam', { billsFailed: true }],
    ['resposta vazia', { entries: [] }],
    ['provisória de antes do que foi lido', { from: '2026-12-14' }],
  ])('nada é removido com %s', (_name, extra) => {
    const { data: vault, summary } = again(first(), [
      reading('acc-card', [entry('t9', '2026-12-13', 102, 'LOJA A SP')], extra),
    ]);
    expect(ids(vault)).toEqual(expect.arrayContaining(['csv', 't1', 't2']));
    expect(summary.replaced).toBe(0);
  });

  it('nada é removido se a conta não foi lida, nem de outra conta', () => {
    const current = first();
    current.purchases.push(purchase('x', '2026-12-13', 7, 'OUTRA', { externalId: 'x', externalAccountId: 'outra', provisional: true }));
    expect(ids(again(current, []).data)).toEqual(ids(current));
    expect(ids(again(current, [reading('acc-card', [entry('t9', '2026-12-13', 1, 'NOVA')])]).data)).toEqual(['csv', 'x', 't9']);
  });

  it('definitiva não volta a ser provisória, para nunca ser removida', () => {
    const settled = sync(data(), [reading('acc-card', [entry('t1', '2026-12-12', 100, 'LOJA A')])]).data;
    const vault = again(settled, [reading('acc-card', [pending('t1', '2026-12-12', 100, 'LOJA A')])]).data;
    expect(vault.purchases[0].provisional).toBeUndefined();
    expect(again(vault, [reading('acc-card', [entry('t5', '2026-12-13', 5)])]).data.purchases).toHaveLength(2);
  });

  it('a última sincronização só avança com a conexão atualizada', () => {
    const current = first();
    const at = (vault: BankSyncData) => vault.links.find(item => item.id === 'acc-card')!.lastSyncedAt;
    expect(at(current)).toBe('2026-12-15T09:00:00.000Z');
    const later = { dataUntil: '2026-12-20T09:00:00.000Z' };
    expect(at(again(current, [reading('acc-card', [entry('t1', '2026-12-12', 100)], { ...later, upToDate: false })]).data)).toBe(at(current));
    expect(at(again(current, [reading('acc-card', [entry('t1', '2026-12-12', 100)], later)]).data)).toBe(later.dataUntil);
  });
});

describe('regra 7: data de corte', () => {
  it('sugere o dia seguinte ao último lançamento, sem olhar para parcelas futuras', () => {
    expect(suggestCutoff(['2026-11-30', '2026-10-02', '2027-03-01'], TODAY)).toBe('2026-12-01');
    expect(suggestCutoff([], TODAY)).toBe('2026-10-01');
    expect(suggestCutoff([], '2026-01-31')).toBe('2025-11-01');
  });

  it('nada de antes do corte entra', () => {
    const readings = [
      reading('acc-card', [entry('t1', '2026-09-30', 10), entry('t2', '2026-10-01', 20)]),
      reading('acc-bank', [entry('b1', '2026-09-30', -10), entry('b2', '2026-10-01', -20)]),
    ];
    const plan = planBankSync(data(), input(readings));
    expect(plan.accounts.map(account => account.skipped.beforeCutoff)).toEqual([1, 1]);
    const { data: vault } = sync(data(), readings);
    expect([...vault.purchases, ...vault.transactions].map(item => item.externalId)).toEqual(['t2', 'b2']);
  });

  it('parcela futura sem fatura cai no ciclo da própria data', () => {
    const { data: vault } = sync(data(), [reading('acc-card', [entry('t1', '2027-02-05', 40, 'LOJA 3/5', { pending: true })])]);
    expect(vault.purchases[0]).toMatchObject({ cycleMonth: '2027-02', paymentMonth: '2027-02', provisional: true });
  });
});

describe('regra 8: próximas sincronizações sem repetir', () => {
  it('lê 45 dias para trás, até a provisória mais antiga, nunca antes do corte', () => {
    expect(readFrom(CARD_LINK, [])).toBe('2026-10-01');
    const synced = link({ lastSyncedAt: '2026-12-15T09:00:00.000Z' });
    expect(readFrom(synced, [])).toBe('2026-10-31');
    const old = purchase('p', '2026-10-10', 5, 'X', { provisional: true, externalId: 'p', externalAccountId: 'acc-card' });
    expect(readFrom(synced, [old])).toBe('2026-10-10');
    expect(readFrom({ ...synced, cutoff: '2026-11-15' }, [old])).toBe('2026-11-15');
  });

  it('a mesma resposta de novo não muda nada', () => {
    const readings = [
      reading('acc-card', [entry('t1', '2026-12-01', 10), entry('t2', '2026-12-01', 10, 'LOJA t1'), entry('t3', '2026-12-02', -5, 'ESTORNO')]),
      reading('acc-bank', [entry('b1', '2026-12-01', -10, 'PADARIA'), entry('b2', '2026-12-01', -10, 'PADARIA')]),
    ];
    const first = sync(data(), readings).data;
    expect(first.purchases).toHaveLength(3);
    expect(first.transactions).toHaveLength(2);
    const { data: second, summary } = again(first, readings);
    expect(second).toEqual(first);
    expect(summary).toMatchObject({ transactions: 0, purchases: 0, refunds: 0, updated: 0, replaced: 0, bills: 0 });
  });

  it('o que veio de arquivo, no limite do corte, é reconhecido pelo conteúdo', () => {
    const current = data({ purchases: [purchase('csv', '2026-12-01', 10, 'LOJA t1', { category: 'Lazer' })] });
    const { data: vault } = sync(current, [
      reading('acc-card', [entry('t1', '2026-12-01', 10), entry('t2', '2026-12-01', 10, 'LOJA t1')]),
    ]);
    expect(vault.purchases).toMatchObject([
      { id: 'csv', externalId: 't1', category: 'Lazer', sourceFormat: 'csv' },
      { externalId: 't2' },
    ]);
  });

  it('conta reconectada, com todos os ids novos, não duplica', () => {
    const first = sync(data(), [reading('acc-card', [entry('t1', '2026-12-01', 10, 'LOJA A'), entry('t2', '2026-12-02', 20, 'LOJA B')])]).data;
    const fresh = link({ id: 'acc-new' });
    const replaces = findReplacedAccounts(fresh, first.links, new Set(['acc-new', 'acc-bank']));
    expect(replaces).toEqual(['acc-card']);
    const { data: vault } = sync(
      first,
      [reading('acc-new', [entry('n1', '2026-12-01', 10, 'LOJA A'), entry('n2', '2026-12-02', 20, 'LOJA B'), entry('n3', '2026-12-03', 30, 'LOJA C')])],
      NONE,
      { links: [{ ...fresh, replaces }] },
    );
    expect(vault.purchases.map(item => item.externalId)).toEqual(['n1', 'n2', 'n3']);
  });

  it('lançamentos iguais de duas contas vivas ficam os dois', () => {
    const other = link({ id: 'acc-bank-2', kind: 'bank', cardId: undefined, bankName: 'Nubank' });
    const { data: vault } = sync(
      data(),
      [reading('acc-bank', [entry('b1', '2026-12-01', -10, 'TARIFA')]), reading('acc-bank-2', [entry('c1', '2026-12-01', -10, 'TARIFA')])],
      NONE,
      { links: [BANK_LINK, other] },
    );
    expect(vault.transactions).toHaveLength(2);
    const readings = [reading('acc-bank-2', [entry('c1', '2026-12-01', -10, 'TARIFA')])];
    expect(again({ ...vault, transactions: vault.transactions.slice(0, 1) }, readings).data.transactions).toHaveLength(2);
  });
});

describe('regra 9: o que a pessoa tirou não volta', () => {
  it('desmarcado na pré-visualização', () => {
    const readings = [reading('acc-card', [entry('t1', '2026-12-01', 10), entry('t2', '2026-12-02', 20)])];
    const { data: vault } = sync(data(), readings, new Set(['bank:t1']));
    expect(vault.purchases.map(item => item.externalId)).toEqual(['t2']);
    const plan = planBankSync(vault, input(readings, { links: [] }));
    expect(plan.accounts[0]).toMatchObject({ newPurchases: [], skipped: { ignored: 1, known: 1 } });
  });

  it('apagado depois', () => {
    const readings = [reading('acc-bank', [entry('b1', '2026-12-01', -10)])];
    const first = sync(data(), readings).data;
    const after = { ...first, transactions: [], links: withIgnoredItem(first.links, first.transactions[0]) };
    expect(again(after, readings).data.transactions).toEqual([]);
    expect(withIgnoredItem(first.links, { externalId: undefined })).toBe(first.links);
  });
});

describe('gravação', () => {
  it('não altera o que recebeu, e o cofre antigo segue igual', () => {
    const old = data({ purchases: [purchase('csv', '2026-08-02', 90, 'LOJA')], transactions: [transaction('t', '2026-08-02', -5, 'PADARIA')] });
    const copy = structuredClone(old);
    const { data: vault } = sync(old, [reading('acc-card', [entry('t1', '2026-12-01', 10)])]);
    expect(old).toEqual(copy);
    expect(vault.purchases[0]).toEqual(copy.purchases[0]);
    expect(vault.transactions).toEqual(copy.transactions);
  });

  it('conta ignorada ou ligada a um cartão removido não grava nada', () => {
    const readings = [reading('acc-card', [entry('t1', '2026-12-01', 10)])];
    expect(sync(data(), readings, NONE, { links: [link({ ignored: true })] }).data.purchases).toEqual([]);
    expect(sync(data({ cards: [] }), readings).data.purchases).toEqual([]);
  });

  it('cria o cartão novo junto e conta o que sobrou em "Outros"', () => {
    const { data: vault, summary } = sync(data({ cards: [] }), [reading('acc-card', [entry('t1', '2026-12-01', 10, 'ZZXX')])], NONE, {
      newCards: [CARD],
    });
    expect(vault.cards).toEqual([CARD]);
    expect(summary).toMatchObject({ purchases: 1, uncategorized: 1 });
  });
});

describe('o que já estava no app é reconhecido', () => {
  const file = (id: string, date: string, amount: number, extra: Partial<CardPurchase> = {}) =>
    purchase(id, date, amount, 'Padaria do arquivo', { category: 'Lazer', ...extra });
  const readings = (entries: BankEntry[], extra: Partial<AccountReading> = {}) => [reading('acc-card', entries, extra)];

  it('mesmo cartão, mesmo valor e até 2 dias: não entra, e fica a descrição e a categoria de antes', () => {
    const current = data({ purchases: [file('csv', '2026-12-01', 10)] });
    const bank = readings([entry('t1', '2026-12-03', 10, 'PADARIA PAO LTDA')]);
    const plan = planBankSync(current, input(bank));
    expect(plan.accounts[0].newPurchases).toEqual([]);
    expect(plan.accounts[0].recognized).toMatchObject([{ item: { id: 'bank:t1' }, match: { id: 'csv' } }]);

    const { data: vault, summary } = sync(current, bank);
    expect(vault.purchases).toMatchObject([
      { id: 'csv', date: '2026-12-01', description: 'Padaria do arquivo', category: 'Lazer', externalId: 't1', keepsText: true },
    ]);
    expect(summary).toMatchObject({ recognized: 1, purchases: 0 });

    // The next syncs know it by the id and still do not overwrite what the person wrote.
    const second = again(vault, bank);
    expect(second.data).toEqual(vault);
    expect(second.summary).toMatchObject({ recognized: 0, purchases: 0, updated: 0 });
  });

  it.each([
    ['3 dias de distância', entry('t1', '2026-12-04', 10)],
    ['um centavo a mais', entry('t1', '2026-12-01', 10.01)],
    ['estorno do mesmo valor', entry('t1', '2026-12-01', -10, 'ESTORNO LOJA')],
  ])('não reconhece com %s', (_name, other) => {
    const current = data({ purchases: [file('csv', '2026-12-01', 10)] });
    expect(sync(current, readings([other])).data.purchases).toHaveLength(2);
  });

  it('um para um: duas compras iguais continuam duas, e a terceira entra', () => {
    const current = data({ purchases: [file('a', '2026-12-01', 10), file('b', '2026-12-01', 10)] });
    const bank = readings([entry('t1', '2026-12-01', 10, 'X'), entry('t2', '2026-12-01', 10, 'X'), entry('t3', '2026-12-02', 10, 'X')]);
    const { data: vault, summary } = sync(current, bank);
    expect(vault.purchases.map(item => item.externalId)).toEqual(['t1', 't2', 't3']);
    expect(summary).toMatchObject({ recognized: 2, purchases: 1 });
  });

  it('"é outro lançamento": os dois ficam', () => {
    const current = data({ purchases: [file('csv', '2026-12-01', 10)] });
    const bank = readings([entry('t1', '2026-12-02', 10, 'OUTRA')]);
    const { data: vault, summary } = sync(current, bank, NONE, { distinct: ['bank:t1'] });
    expect(vault.purchases.map(item => item.id)).toEqual(['csv', 'bank:t1']);
    expect(vault.purchases[0].externalId).toBeUndefined();
    expect(summary).toMatchObject({ recognized: 0, purchases: 1 });
  });

  it('lançamento digitado na conta, do mesmo banco; o de outro banco não conta', () => {
    const current = data({
      transactions: [
        transaction('manual', '2026-12-01', -45, 'pão', { category: 'Mercado' }),
        transaction('itau', '2026-12-01', -20, 'outro banco', { bank: 'Itaú' }),
      ],
    });
    const { data: vault } = sync(current, [
      reading('acc-bank', [entry('b1', '2026-12-02', -45, 'COMPRA PADARIA'), entry('b2', '2026-12-01', -20, 'FARMACIA')]),
    ]);
    expect(vault.transactions).toMatchObject([
      { id: 'manual', date: '2026-12-01', description: 'pão', category: 'Mercado', externalId: 'b1' },
      { id: 'itau' },
      { id: 'bank:b2' },
    ]);
    expect(vault.transactions).toHaveLength(3);
  });

  it('o banco troca o id do que já tinha sido reconhecido: continua um só', () => {
    const current = data({ purchases: [file('csv', '2026-12-12', 10)] });
    const first = sync(current, readings([entry('t1', '2026-12-12', 10, 'LOJA', { pending: true })])).data;
    expect(first.purchases[0].provisional).toBeUndefined();
    const second = again(first, readings([entry('t9', '2026-12-13', 10, 'LOJA SP')])).data;
    expect(second.purchases).toMatchObject([{ id: 'csv', externalId: 't9', description: 'Padaria do arquivo' }]);
    expect(second.purchases).toHaveLength(1);
  });

  it('duas contas do mesmo banco não pegam o mesmo lançamento', () => {
    const other = link({ id: 'acc-bank-2', kind: 'bank', cardId: undefined, bankName: 'Nubank' });
    const current = data({ transactions: [transaction('manual', '2026-12-01', -10, 'taxa')] });
    const { data: vault } = sync(
      current,
      [reading('acc-bank', [entry('b1', '2026-12-01', -10, 'TARIFA')]), reading('acc-bank-2', [entry('c1', '2026-12-01', -10, 'TARIFA')])],
      NONE,
      { links: [BANK_LINK, other] },
    );
    expect(vault.transactions).toHaveLength(2);
  });

  describe('parcelas', () => {
    // Printed by the file with the date of the purchase: it belongs to the December invoice.
    const installment = () => file('csv', '2026-10-05', 40, { description: 'Loja 3/10', installmentShift: 2 });

    it.each([
      ['com a data da compra original', entry('t1', '2026-10-05', 40, 'LOJA PARC 3/10')],
      ['com a data do lançamento', entry('t1', '2026-12-03', 40, 'LOJA 3/10')],
      ['numerada só nos dados do banco', entry('t1', '2026-10-05', 40, 'LOJA', { installment: { number: 3, total: 10 } })],
    ])('a do arquivo não dobra com a do banco %s', (_name, bank) => {
      const current = data({ purchases: [installment()] });
      const { data: vault, summary } = sync(current, readings([bank], {}), NONE, {
        links: [{ ...CARD_LINK, cutoff: '2026-10-01' }],
      });
      expect(vault.purchases).toHaveLength(1);
      expect(vault.purchases[0]).toMatchObject({ id: 'csv', cycleMonth: '2026-12' });
      expect(summary.recognized).toBe(1);
    });

    it('a parcela seguinte não é a mesma, ainda que com a mesma data e o mesmo valor', () => {
      const current = data({ purchases: [installment()] });
      const { data: vault } = sync(current, readings([entry('t1', '2026-10-05', 40, 'LOJA 4/10')]));
      expect(vault.purchases).toHaveLength(2);
    });

    it('com fatura oficial, a parcela reconhecida passa para ela e não conta em outra', () => {
      const current = data({ purchases: [installment()] });
      const { data: vault } = sync(current, [
        reading('acc-card', [entry('t1', '2026-10-05', 40, 'LOJA 3/10', { billId: 'f' })], {
          bills: [bill('f', '2026-12-17', 40)],
        }),
      ]);
      expect(invoicesOf(vault)).toMatchObject([{ id: 'card-1:2026-12', total: 40, official: true }]);
      expect(invoicesOf(vault)).toHaveLength(1);
      expect(invoicesOf(vault)[0].adjustment).toBeUndefined();
    });
  });
});

describe('dia de fechamento', () => {
  const estimated: CardAccount = { ...CARD, closingDay: 10, closingDayEstimated: true };
  const bills = [bill('f10', '2026-10-17', 100), bill('f11', '2026-11-17', 100)];
  // Purchases up to the 5th fall in that month's invoice; from the 6th on, in the next one.
  const entries = [
    entry('a', '2026-09-20', 10, 'A', { billId: 'f10' }),
    entry('b', '2026-10-05', 10, 'B', { billId: 'f10' }),
    entry('c', '2026-10-06', 10, 'C', { billId: 'f11' }),
    entry('d', '2026-11-05', 10, 'D', { billId: 'f11' }),
  ];
  // Typed by hand on the 7th, with no official invoice: it moves when the day changes.
  const old = () => buildCardPurchase(
    { id: 'm', cardId: CARD.id, cardName: CARD.name, bankName: CARD.bankName, date: '2026-12-07', amount: 33, description: 'M', category: 'Outros', sourceFormat: 'csv', sourceName: 'a' },
    estimated,
  );
  const readings = [reading('acc-card', entries, { bills })];

  it('estimado é corrigido sozinho, e as compras mudam de fatura', () => {
    const current = data({ cards: [estimated], purchases: [old()] });
    expect(current.purchases[0].cycleMonth).toBe('2026-12');
    const plan = planBankSync(current, input(readings));
    expect(plan.closing).toMatchObject([{ from: 10, to: 5, origin: 'purchases', suggestion: false, applied: true, moved: 1 }]);

    const { data: vault } = sync(current, readings);
    expect(vault.cards[0]).toEqual({ ...CARD, closingDay: 5 });
    expect(vault.purchases.find(item => item.id === 'm')!.cycleMonth).toBe('2027-01');
  });

  it('não toca em fatura paga', () => {
    const paid = { id: 'card-1:2026-12', cardId: CARD.id, cycleMonth: '2026-12', paid: true } as CardInvoice;
    const current = data({ cards: [estimated], purchases: [old()], invoices: [paid] });
    const { data: vault } = sync(current, readings);
    expect(vault.purchases.find(item => item.id === 'm')!.cycleMonth).toBe('2026-12');
    expect(vault.invoices).toMatchObject([{ id: 'card-1:2026-12', paid: true }]);
  });

  it('dia da pessoa só muda se ela aceitar a sugestão', () => {
    const typed: CardAccount = { ...CARD, closingDay: 10 };
    const current = data({ cards: [typed], purchases: [old()] });
    const plan = planBankSync(current, input(readings));
    expect(plan.closing).toMatchObject([{ from: 10, to: 5, suggestion: true, applied: false, moved: 0 }]);
    expect(sync(current, readings).data.cards[0].closingDay).toBe(10);
    expect(sync(current, readings).data.purchases.find(item => item.id === 'm')!.cycleMonth).toBe('2026-12');

    const accepted = sync(current, readings, NONE, { acceptedClosing: ['card-1'] }).data;
    expect(accepted.cards[0].closingDay).toBe(5);
    expect(accepted.purchases.find(item => item.id === 'm')!.cycleMonth).toBe('2027-01');
  });

  it('sem como deduzir, o estimado continua estimado e nada é sugerido', () => {
    const current = data({ cards: [estimated] });
    const only = [reading('acc-card', [entries[0]], { bills })];
    expect(planBankSync(current, input(only)).closing).toEqual([]);
    expect(sync(current, only).data.cards[0]).toEqual(estimated);
  });

  it('o dia informado pelo banco também corrige o estimado', () => {
    const current = data({ cards: [estimated] });
    const { data: vault } = sync(current, [reading('acc-card', [], { closingDay: 8 })]);
    expect(vault.cards[0]).toMatchObject({ closingDay: 8 });
    expect(vault.cards[0].closingDayEstimated).toBeUndefined();
  });

  it('cartão estimado é lido mais para trás, sem trazer nada de antes do corte', () => {
    const synced = link({ lastSyncedAt: '2026-12-15T09:00:00.000Z', cutoff: '2026-11-01' });
    expect(readFrom(synced, [], '2026-08-17')).toBe('2026-08-17');
    expect(readFrom({ ...synced, lastSyncedAt: null }, [], '2026-08-17')).toBe('2026-08-17');
    expect(readFrom(synced, [], '2026-12-01')).toBe('2026-11-01');
  });
});
