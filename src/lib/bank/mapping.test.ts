import { describe, expect, it } from 'vitest';
import type { BankLink, CardAccount, CardPurchase, Transaction } from '../../types';
import { describeAccount } from './describe';
import { IGNORE, NEW_CARD, accountsToMap, configureAccounts, resolveChoices, suggestCutoffFor } from './mapping';
import type { AccountChoice, Answers, MappingData } from './mapping';
import type { BankAccount } from './pluggy';
import { commitBankSync } from './sync';
import type { AccountReading, BankEntry, BankSyncData } from './sync';

const card = (extra: Partial<CardAccount> = {}) =>
  ({ id: 'card-1', name: 'Roxinho', bankId: 'nubank', bankName: 'Nubank', closingDay: 3, dueDay: 10, ...extra }) as CardAccount;
const cardAccount: BankAccount = { id: 'c1', kind: 'card', institution: 'MeuPluggy', name: 'Platinum', lastDigits: '1234', dueDay: 10, closingDay: null };
const bankAccount: BankAccount = { id: 'b1', kind: 'bank', institution: 'MeuPluggy', name: 'Conta', lastDigits: '9876', dueDay: null, closingDay: null, bankCode: '260' };
const link: BankLink = { id: 'c0', kind: 'card', institution: 'MeuPluggy', lastDigits: '1234', cardId: 'card-1', cutoff: '2026-10-05', lastSyncedAt: '2026-12-01T00:00:00Z', ignoredIds: ['x'] };
const data = (extra: Partial<MappingData> = {}): MappingData => ({ transactions: [], purchases: [], cards: [], links: [], today: '2026-12-15', ...extra });
const reading = (accountId: string, extra: Partial<AccountReading> = {}): AccountReading => ({
  accountId,
  from: '2025-12-15',
  upToDate: true,
  dataUntil: '2026-12-15T09:00:00.000Z',
  entries: [],
  bills: [],
  billsFailed: false,
  foreign: 0,
  ...extra,
});
const configure = (
  accounts: BankAccount[],
  from: MappingData,
  { answers = {}, readings = [], others = [] }: { answers?: Record<string, Answers>; readings?: AccountReading[]; others?: string[] } = {},
) =>
  configureAccounts({
    accounts,
    connections: [accounts],
    readings,
    data: from,
    answers,
    liveIds: new Set([...accounts.map(account => account.id), ...others]),
  });
const live = new Set(['c1', 'c2', 'b1']);
const resolve = (choices: AccountChoice[], from: MappingData) => resolveChoices(choices, from, live, id => `novo-${id}`);

describe('nada a preencher', () => {
  it('MeuPluggy sem data de fechamento: banco, cartão novo, dias e data saem sozinhos', () => {
    const [account, credit] = configure([bankAccount, cardAccount], data());
    expect(account).toMatchObject({ question: null, choice: { target: 'Nubank', cutoff: '2026-10-01' } });
    expect(credit).toMatchObject({
      question: null,
      choice: {
        target: NEW_CARD,
        cardName: 'Nubank final 1234',
        bankId: 'nubank',
        dueDay: '10',
        closingDay: '3',
        closingOrigin: 'estimate',
        dueOrigin: 'bank',
        cutoff: '2026-10-01',
      },
    });
    expect(resolve([account.choice, credit.choice], data())).toMatchObject({
      newCards: [{ id: 'novo-c1', name: 'Nubank final 1234', closingDay: 3, dueDay: 10, closingDayEstimated: true }],
      links: [{ id: 'b1', bankName: 'Nubank' }, { id: 'c1', cardId: 'novo-c1' }],
    });
  });

  it('o vencimento vem das faturas quando a conta não diz, e o fechamento também', () => {
    const bills = [
      { id: 'f1', dueDate: '2026-11-12', closeDate: '2026-11-05', total: 10, payments: [] },
      { id: 'f2', dueDate: '2026-10-12', closeDate: '2026-10-05', total: 10, payments: [] },
    ];
    const [credit] = configure([{ ...cardAccount, bankCode: '260', dueDay: null }], data(), {
      readings: [reading('c1', { bills })],
    });
    expect(credit.choice).toMatchObject({ dueDay: '12', dueOrigin: 'bills', closingDay: '5', closingOrigin: 'bills' });
  });
});

describe('só pergunta o que não dá para saber', () => {
  it('sem pista do banco, pergunta o banco; respondido, o resto sai', () => {
    const [first] = configure([cardAccount], data());
    expect(first).toMatchObject({ question: 'bank', bank: null, choice: { target: '' } });
    const [answered] = configure([cardAccount], data(), { answers: { c1: { bankId: 'itau' } } });
    expect(answered).toMatchObject({ question: null, choice: { target: NEW_CARD, cardName: 'Itaú final 1234' } });
  });

  it('sem vencimento em lugar nenhum, pergunta só o vencimento', () => {
    const account = { ...cardAccount, dueDay: null, bankCode: '260' };
    expect(configure([account], data())[0].question).toBe('due');
    const [answered] = configure([account], data(), { answers: { c1: { dueDay: '20' } } });
    expect(answered).toMatchObject({ question: null, choice: { dueDay: '20', closingDay: '13', dueOrigin: 'typed' } });
  });
});

describe('cartão que já existe', () => {
  const withBank = { ...cardAccount, bankCode: '260' };

  it('o único do banco, com vencimento compatível, é ligado sem perguntar', () => {
    const [credit] = configure([withBank], data({ cards: [card({ dueDay: 12 })] }));
    expect(credit).toMatchObject({ question: null, choice: { target: 'card-1', closingDay: '3', dueDay: '12' } });
  });

  it('com vencimento que não combina, pergunta qual é', () => {
    expect(configure([withBank], data({ cards: [card({ dueDay: 25 })] }))[0].question).toBe('card');
  });

  it('entre dois, o vencimento desempata; sem desempate, pergunta', () => {
    const other = card({ id: 'card-2', name: 'Outro', dueDay: 20 });
    expect(configure([withBank], data({ cards: [card(), other] }))[0].choice.target).toBe('card-1');
    const twins = [card(), card({ id: 'card-2', name: 'Outro' })];
    expect(configure([withBank], data({ cards: twins }))[0].question).toBe('card');
    const named = [card(), card({ id: 'card-2', name: 'Nubank final 1234' })];
    expect(configure([withBank], data({ cards: named }))[0].choice.target).toBe('card-2');
  });

  it('duas contas e um cartão: fica com a que combina; iguais, as duas perguntam', () => {
    const other = { ...withBank, id: 'c2', lastDigits: '5555', dueDay: 20 };
    const cards = [card()];
    expect(configure([other, withBank], data({ cards })).map(setup => setup.choice.target)).toEqual([NEW_CARD, 'card-1']);
    const same = { ...withBank, id: 'c2', lastDigits: '5555' };
    expect(configure([withBank, same], data({ cards })).map(setup => setup.question)).toEqual(['card', 'card']);
    // Answered one, the other follows on its own.
    const answered = configure([withBank, same], data({ cards }), { answers: { c1: { target: 'card-1' } } });
    expect(answered.map(setup => setup.choice.target)).toEqual(['card-1', NEW_CARD]);
  });

  it('cartão que já recebe outra conta não é oferecido sozinho', () => {
    const from = data({ cards: [card()], links: [{ ...link, id: 'b1', institution: 'x', lastDigits: null }] });
    expect(configure([withBank], from, { others: ['b1'] })[0].choice.target).toBe(NEW_CARD);
  });

  it('cartão cadastrado com outro banco, mas com as mesmas compras: pergunta em vez de criar outro', () => {
    const wrongBank = card({ bankId: 'neon', bankName: 'Neon' });
    const bought = [
      ['2026-11-02', 10],
      ['2026-11-05', 20],
      ['2026-11-09', 30],
    ] as const;
    const purchases = bought.map(([date, amount], index) => ({ id: `p${index}`, cardId: 'card-1', date, amount, description: 'x' }) as CardPurchase);
    const entries = bought.map(([date, amount], index) => ({ id: `t${index}`, date, amount, description: 'Y', searchText: 'Y', pending: false }));
    const [credit] = configure([withBank], data({ cards: [wrongBank], purchases }), { readings: [reading('c1', { entries })] });
    expect(credit).toMatchObject({ question: 'card', options: [{ id: 'card-1' }] });
    // Two in common are a coincidence: a new card.
    const few = configure([withBank], data({ cards: [wrongBank], purchases }), { readings: [reading('c1', { entries: entries.slice(0, 2) })] });
    expect(few[0]).toMatchObject({ question: null, choice: { target: NEW_CARD } });
  });

  it('vínculo de uma conexão que não existe mais não prende o cartão', () => {
    const dead = { ...link, lastDigits: '0000' };
    expect(configure([withBank], data({ cards: [card()], links: [dead] }))[0].choice.target).toBe('card-1');
  });

  it('o banco respondido na conta serve o cartão da mesma conexão, sem perguntar de novo', () => {
    const unknown = [{ ...bankAccount, bankCode: undefined }, cardAccount];
    expect(configure(unknown, data()).map(setup => setup.question)).toEqual(['bank', 'bank']);
    const answers = { b1: { bankId: 'nubank', target: 'Nubank' } };
    expect(configure(unknown, data(), { answers }).map(setup => [setup.question, setup.bank?.id])).toEqual([
      [null, 'nubank'],
      [null, 'nubank'],
    ]);
  });

  it('a data começa depois do último lançamento, nunca depois de hoje', () => {
    const purchases = [{ cardId: 'card-1', date: '2026-11-30' }] as CardPurchase[];
    expect(configure([withBank], data({ cards: [card()], purchases }))[0].choice.cutoff).toBe('2026-12-01');
    const today = [{ bank: 'Nubank', date: '2026-12-15' }] as Transaction[];
    expect(suggestCutoffFor(bankAccount, 'Nubank', data({ transactions: today }))).toBe('2026-12-15');
  });
});

describe('quem já tinha configurado', () => {
  it('conta reconectada retoma o cartão e a data da antiga', () => {
    const from = data({ cards: [card()], links: [link] });
    const [credit] = configure([cardAccount], from);
    expect(credit).toMatchObject({ question: null, choice: { target: 'card-1', cutoff: '2026-10-05' } });
    expect(resolve([credit.choice], from)).toMatchObject({
      links: [{ id: 'c1', cardId: 'card-1', replaces: ['c0'], lastSyncedAt: null }],
      newCards: [],
    });
  });

  it('abrir "Alterar" sem mudar continua de onde parou; mudar a data recomeça', () => {
    const own = { ...link, id: 'c1' };
    const from = data({ cards: [card({ dueDay: 25 })], links: [own] });
    const [same] = configure([cardAccount], from);
    expect(resolve([same.choice], from)).toEqual({ links: [own], newCards: [] });
    const [moved] = configure([cardAccount], from, { answers: { c1: { cutoff: '2026-09-01' } } });
    expect(resolve([moved.choice], from)).toMatchObject({ links: [{ lastSyncedAt: null, ignoredIds: ['x'] }] });
  });

  it('só pergunta pelas novas ou pelas que perderam o cartão', () => {
    const known = { ...link, id: 'c1' };
    expect(accountsToMap([cardAccount, bankAccount], data({ cards: [card()], links: [known] }))).toEqual([bankAccount]);
    expect(accountsToMap([cardAccount], data({ links: [known] }))).toEqual([cardAccount]);
    expect(accountsToMap([cardAccount], data({ links: [{ ...known, ignored: true }] }))).toEqual([]);
  });
});

describe('PicPay ligado errado, antes de estar na lista', () => {
  const account: BankAccount = { ...bankAccount, bankCode: '380' };
  const entry = (id: string, date: string, amount: number): BankEntry => ({
    id,
    date,
    amount,
    description: `LOJA ${id}`,
    searchText: `LOJA ${id}`,
    pending: false,
  });
  const readings = [
    reading('b1', { entries: [entry('t1', '2026-11-05', -10), entry('t2', '2026-12-01', -20)] }),
    reading('c1', { entries: [entry('p1', '2026-11-06', 30), entry('p2', '2026-12-02', 40)] }),
  ];
  const vault = (extra: Partial<BankSyncData> = {}): BankSyncData => ({
    transactions: [],
    purchases: [],
    cards: [],
    links: [],
    bills: [],
    rules: [],
    ...extra,
  });
  /** One sync: what the panel does with the answers, up to what is saved. */
  const syncWith = (from: BankSyncData, answers: Record<string, Answers>, only?: BankAccount[]) => {
    const { transactions, purchases, cards, links } = from;
    const current = data({ transactions, purchases, cards, links });
    const accounts = only ?? [account, cardAccount];
    const setups = configureAccounts({
      accounts,
      connections: [[account, cardAccount]],
      readings,
      data: current,
      answers,
      liveIds: live,
    });
    expect(setups.map(setup => setup.question)).toEqual(accounts.map(() => null));
    const resolved = resolveChoices(setups.map(setup => setup.choice), current, live, id => `novo-${cards.length}-${id}`);
    if ('error' in resolved) throw new Error(resolved.error);
    return commitBankSync(from, { ...resolved, readings, today: current.today }, new Set()).data;
  };

  it('sem nada ligado antes, a conta e o cartão entram sem perguntas', () => {
    const after = syncWith(vault(), {});
    expect(after.transactions.map(item => item.bank)).toEqual(['PicPay', 'PicPay']);
    expect(after.cards).toMatchObject([{ bankId: 'picpay', bankName: 'PicPay', name: 'PicPay final 1234' }]);
    expect(after.purchases).toHaveLength(2);
  });

  it('quem respondeu "Não trazer" troca para PicPay e os lançamentos passam a entrar', () => {
    const ignored = syncWith(vault(), { b1: { target: IGNORE }, c1: { target: IGNORE } });
    expect(ignored).toMatchObject({ transactions: [], purchases: [], links: [{ ignored: true }, { ignored: true }] });

    const after = syncWith(ignored, { b1: { target: 'PicPay' }, c1: { target: NEW_CARD } });
    expect(after.links.some(item => item.ignored)).toBe(false);
    expect(after.transactions.map(item => [item.externalId, item.bank])).toEqual([['t1', 'PicPay'], ['t2', 'PicPay']]);
    expect(after.cards).toMatchObject([{ bankName: 'PicPay' }]);
    expect(after.purchases.map(item => item.externalId)).toEqual(['p1', 'p2']);
  });

  it('do banco errado para PicPay: o que o banco traz de novo muda junto, sem repetir', () => {
    const typed = { id: 'm1', date: '2026-10-20', amount: -5, description: 'Digitado', bank: 'Mercado Pago', type: 'debito', category: 'Outros' } as Transaction;
    const wrong = syncWith(vault({ transactions: [typed] }), {
      b1: { bankId: 'mercado_pago', target: 'Mercado Pago', cutoff: '2026-10-01' },
      c1: { bankId: 'mercado_pago' },
    });
    expect(wrong.transactions.map(item => item.bank)).toEqual(['Mercado Pago', 'Mercado Pago', 'Mercado Pago']);
    expect(wrong.cards).toMatchObject([{ name: 'Mercado Pago final 1234', bankName: 'Mercado Pago' }]);

    const after = syncWith(wrong, { b1: { target: 'PicPay' }, c1: { target: NEW_CARD } });
    expect(after.transactions.map(item => [item.externalId, item.bank])).toEqual([
      [undefined, 'Mercado Pago'],
      ['t1', 'PicPay'],
      ['t2', 'PicPay'],
    ]);
    // A new PicPay card gets the purchases. The wrong one stays, empty, for the person to remove.
    const card = after.cards.find(item => item.bankName === 'PicPay');
    expect(card?.name).toBe('PicPay final 1234');
    expect(after.purchases.map(item => [item.externalId, item.cardId, item.bankName])).toEqual([
      ['p1', card?.id, 'PicPay'],
      ['p2', card?.id, 'PicPay'],
    ]);
  });

  it('a data que veio do banco errado não segura os lançamentos do PicPay', () => {
    const own: BankLink = { id: 'b1', kind: 'bank', institution: 'MeuPluggy', lastDigits: '9876', bankName: 'Mercado Pago', cutoff: '2026-12-10', lastSyncedAt: null, ignoredIds: [] };
    const from = data({ links: [own] });
    const cutoff = (target?: string) =>
      configure([account], from, { answers: target ? { b1: { target } } : {} })[0].choice.cutoff;
    expect(cutoff()).toBe('2026-12-10');
    expect(cutoff('PicPay')).toBe('2026-10-01');
    expect(cutoff(IGNORE)).toBe('2026-12-10');
    // An earlier start is kept.
    const early = configure([account], data({ links: [{ ...own, cutoff: '2026-03-01' }] }), { answers: { b1: { target: 'PicPay' } } });
    expect(early[0].choice.cutoff).toBe('2026-03-01');
  });
});

describe('conferência do que foi alterado', () => {
  const good = () => configure([cardAccount], data(), { answers: { c1: { bankId: 'nubank' } } })[0].choice;

  it.each([
    ['sem destino', { target: '' }, /escolha para onde/],
    ['sem fechamento', { closingDay: '' }, /fechamento/],
    ['dia impossível', { dueDay: '32' }, /entre 1 e 31/],
    ['sem banco emissor', { bankId: '' }, /emissor/],
    ['sem nome', { cardName: ' ' }, /nome/],
    ['data que não existe', { cutoff: '2026-02-30' }, /data de início/],
    ['data no futuro', { cutoff: '2026-12-16' }, /data de início/],
  ])('recusa %s', (_name, patch, message) => {
    expect(resolve([{ ...good(), ...patch }], data())).toMatchObject({ error: expect.stringMatching(message) });
  });

  it('um cartão recebe uma conta só', () => {
    const both = [good(), { ...good(), account: { ...cardAccount, id: 'c2' } }].map(choice => ({ ...choice, target: 'card-1' }));
    expect(resolve(both, data({ cards: [card()] }))).toMatchObject({ error: expect.stringContaining('já recebe outra') });
  });

  it('não trazer guarda a resposta, e o dia digitado não fica como estimado', () => {
    expect(resolve([{ ...good(), target: IGNORE, cutoff: '' }], data())).toMatchObject({ links: [{ id: 'c1', ignored: true }], newCards: [] });
    const [typed] = configure([cardAccount], data(), { answers: { c1: { bankId: 'nubank', closingDay: '2' } } });
    const resolved = resolve([typed.choice], data());
    expect('newCards' in resolved && resolved.newCards[0]).not.toHaveProperty('closingDayEstimated');
  });
});

describe('a linha de cada conta', () => {
  const to = { target: 'card-1', cutoff: '2026-12-01' };

  it('diz para onde vai, os dias e desde quando', () => {
    expect(describeAccount(to, card({ name: 'Nubank' }), '2026-12-15')).toEqual({
      line: 'Cartão Nubank · fecha dia 3 · vence dia 10 · a partir de 01/12',
      note: '',
    });
    expect(describeAccount({ target: 'Itaú', cutoff: '2025-11-01' }, undefined, '2026-12-15').line).toBe(
      'Vai para Itaú · a partir de 01/11/25',
    );
    expect(describeAccount({ target: IGNORE, cutoff: '' }, undefined, '2026-12-15').line).toBe('Não trazer');
  });

  it('no cartão novo, diz de onde vieram os dias', () => {
    const [credit] = configure([{ ...cardAccount, bankCode: '260' }], data());
    expect(describeAccount(credit.choice, undefined, '2026-12-15')).toEqual({
      line: 'Cartão novo "Nubank final 1234" · fecha dia 3 · vence dia 10 · a partir de 01/10',
      note: 'Fechamento estimado (o app corrige quando as compras mostrarem o dia) · vencimento do banco',
    });
  });
});
