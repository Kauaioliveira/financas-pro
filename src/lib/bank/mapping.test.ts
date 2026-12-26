import { describe, expect, it } from 'vitest';
import type { BankLink, CardAccount, CardPurchase, Transaction } from '../../types';
import { IGNORE, NEW_CARD, accountsToMap, initialChoice, resolveChoices } from './mapping';
import type { AccountChoice, MappingData } from './mapping';
import type { BankAccount } from './pluggy';

const CARD = { id: 'card-1', name: 'Cartão', bankId: 'nubank', bankName: 'Nubank' } as CardAccount;
const cardAccount: BankAccount = { id: 'c1', kind: 'card', institution: 'Nubank', name: 'Ultravioleta', lastDigits: '1234', dueDay: 17, closingDay: null };
const bankAccount: BankAccount = { id: 'b1', kind: 'bank', institution: 'Nubank S.A.', name: 'Conta', lastDigits: '9876', dueDay: null, closingDay: null };
const link: BankLink = { id: 'c0', kind: 'card', institution: 'Nubank', lastDigits: '1234', cardId: 'card-1', cutoff: '2026-10-05', lastSyncedAt: '2026-12-01T00:00:00Z', ignoredIds: ['x'] };
const data = (extra: Partial<MappingData> = {}): MappingData => ({ transactions: [], purchases: [], cards: [], links: [], today: '2026-12-15', ...extra });
const live = new Set(['c1', 'b1']);
const resolve = (choices: AccountChoice[], from: MappingData) => resolveChoices(choices, from, live, () => 'card-new');

describe('primeira escolha', () => {
  it('sugere cartão novo com o vencimento que veio, e o banco pelo nome', () => {
    expect(initialChoice(cardAccount, data())).toMatchObject({
      target: NEW_CARD,
      cardName: 'Ultravioleta',
      bankId: 'nubank',
      dueDay: '17',
      closingDay: '',
      cutoff: '2026-10-01',
    });
    const transactions = [{ bank: 'Nubank', date: '2026-11-30' }, { bank: 'Neon', date: '2026-12-10' }] as Transaction[];
    expect(initialChoice(bankAccount, data({ transactions }))).toMatchObject({ target: 'Nubank', cutoff: '2026-12-01' });
  });

  it('com cartões já cadastrados, deixa a pessoa escolher', () => {
    expect(initialChoice(cardAccount, data({ cards: [CARD] })).target).toBe('');
  });

  it('conta reconectada retoma a escolha e a data da antiga', () => {
    const from = data({ cards: [CARD], links: [link], purchases: [{ cardId: 'card-1', date: '2026-12-01' }] as CardPurchase[] });
    const choice = initialChoice(cardAccount, from);
    expect(choice).toMatchObject({ target: 'card-1', cutoff: '2026-10-05' });
    expect(resolve([choice], from)).toMatchObject({
      links: [{ id: 'c1', cardId: 'card-1', replaces: ['c0'], lastSyncedAt: null }],
      newCards: [],
    });
  });
});

describe('contas que faltam ligar', () => {
  it('só pergunta pelas novas ou pelas que perderam o cartão', () => {
    const known = { ...link, id: 'c1' };
    expect(accountsToMap([cardAccount, bankAccount], data({ cards: [CARD], links: [known] }))).toEqual([bankAccount]);
    expect(accountsToMap([cardAccount], data({ links: [known] }))).toEqual([cardAccount]);
    expect(accountsToMap([cardAccount], data({ links: [{ ...known, ignored: true }] }))).toEqual([]);
  });
});

describe('conferência das respostas', () => {
  const good = { ...initialChoice(cardAccount, data()), closingDay: '10' };

  it('cria o cartão e a ligação', () => {
    expect(resolve([good, initialChoice(bankAccount, data())], data())).toMatchObject({
      newCards: [{ id: 'card-new', name: 'Ultravioleta', closingDay: 10, dueDay: 17, supportedFormats: ['csv', 'pdf'] }],
      links: [{ id: 'c1', cardId: 'card-new' }, { id: 'b1', bankName: 'Nubank' }],
    });
  });

  it.each([
    ['sem destino', { target: '' }, /escolha para onde/],
    ['sem fechamento', { closingDay: '' }, /fechamento/],
    ['dia impossível', { dueDay: '32' }, /entre 1 e 31/],
    ['sem banco emissor', { bankId: '' }, /emissor/],
    ['data que não existe', { cutoff: '2026-02-30' }, /data de início/],
    ['data no futuro', { cutoff: '2026-12-16' }, /data de início/],
  ])('recusa %s', (_name, patch, message) => {
    expect(resolve([{ ...good, ...patch }], data())).toMatchObject({ error: expect.stringMatching(message) });
  });

  it('um cartão recebe uma conta só', () => {
    const from = data({ cards: [CARD] });
    const other = { ...cardAccount, id: 'c2' };
    const both = [cardAccount, other].map(account => ({ ...initialChoice(account, from), target: 'card-1' }));
    expect(resolve(both, from)).toMatchObject({ error: expect.stringContaining('já recebe outra') });
  });

  it('não trazer guarda a resposta, sem exigir o resto', () => {
    expect(resolve([{ ...good, target: IGNORE, cutoff: '' }], data())).toMatchObject({ links: [{ id: 'c1', ignored: true }], newCards: [] });
  });

  it('rever sem mudar continua de onde parou; mudar a data recomeça', () => {
    const from = data({ cards: [CARD], links: [{ ...link, id: 'c1' }] });
    const choice = initialChoice(cardAccount, from);
    expect(resolve([choice], from)).toMatchObject({ links: [{ lastSyncedAt: link.lastSyncedAt, ignoredIds: ['x'] }] });
    expect(resolve([{ ...choice, cutoff: '2026-09-01' }], from)).toMatchObject({ links: [{ lastSyncedAt: null, ignoredIds: ['x'] }] });
  });
});
