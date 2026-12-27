import { describe, expect, it } from 'vitest';
import { commitBankSync } from '../lib/bank/sync';
import type { AccountReading, BankEntry, BankSyncData } from '../lib/bank/sync';
import { mergeVaults } from '../lib/cloud/mergeVault';
import type { VaultData } from '../lib/vault';
import type { BankLink, CardAccount, CardInvoice, CardPurchase } from '../types';
import { backupToVaultData, importPlainBackup } from './backup';
import { removeCard, removeCardPurchase } from './cardDeletion';
import type { CardData } from './cardDeletion';
import { buildCardPurchase, recalculateInvoices } from './credit';

const CARD: CardAccount = {
  id: 'card-1',
  name: 'Cartão',
  bankId: 'nubank',
  bankName: 'Nubank',
  supportedFormats: ['csv', 'pdf'],
  closingDay: 10,
  dueDay: 17,
  active: true,
  color: '#000',
  letter: 'C',
};
const OTHER: CardAccount = { ...CARD, id: 'card-2', name: 'Outro' };

const purchase = (id: string, amount: number, extra: Partial<CardPurchase> = {}, card = CARD): CardPurchase =>
  buildCardPurchase(
    {
      id,
      cardId: card.id,
      cardName: card.name,
      bankName: card.bankName,
      date: '2026-12-05',
      description: `LOJA ${id}`,
      amount,
      category: 'Outros',
      sourceFormat: 'csv',
      sourceName: 'fatura.csv',
      ...extra,
    },
    card,
  );

const link: BankLink = {
  id: 'acc-card',
  kind: 'card',
  institution: 'Banco',
  lastDigits: '1234',
  cardId: CARD.id,
  cutoff: '2026-12-01',
  lastSyncedAt: null,
  ignoredIds: [],
};
const synced = purchase('bank:t1', 40, {
  description: 'LOJA A',
  sourceFormat: 'bank',
  externalId: 't1',
  externalAccountId: 'acc-card',
});
const data = (): CardData => ({
  cards: [CARD, OTHER],
  purchases: [purchase('p1', 100), purchase('p2', 30), synced, purchase('x', 7, {}, OTHER)],
  invoices: [{ id: 'card-1:2026-12', cardId: CARD.id, paid: true } as CardInvoice],
  bills: [{ id: 'f1', cardId: CARD.id, dueDate: '2026-12-17', total: 170, payments: [] }],
  links: [link],
  deletions: [],
});

const totals = (state: CardData) =>
  recalculateInvoices(state.cards, state.purchases, state.invoices).map(invoice => [invoice.cardId, invoice.total]);
const ids = (items: Array<{ id: string }>) => items.map(item => item.id);

/** O mesmo lançamento do banco, como a próxima sincronização o traz. */
function sync(state: CardData, entryId = 't1', accountId = 'acc-card', links = state.links) {
  const entry: BankEntry = {
    id: entryId,
    date: '2026-12-05',
    description: 'LOJA A',
    searchText: 'LOJA A',
    amount: 40,
    pending: false,
  };
  const reading: AccountReading = {
    accountId,
    from: '2026-12-01',
    upToDate: true,
    dataUntil: '2026-12-15T09:00:00.000Z',
    entries: [entry],
    bills: [],
    billsFailed: false,
    foreign: 0,
  };
  const current: BankSyncData = { transactions: [], rules: [], ...state, links };
  return commitBankSync(current, { links: [], newCards: [], readings: [reading], today: '2026-12-15' }, new Set()).data;
}

const vault = (state: CardData): VaultData => ({
  transactions: [],
  cards: state.cards,
  card_purchases: state.purchases,
  invoices: state.invoices,
  rules: [],
  budgets: [],
  bank_links: state.links,
  bank_bills: state.bills,
  deletions: state.deletions,
});

describe('excluir compra', () => {
  it('tira a compra, recalcula a fatura e mantém a marca de paga', () => {
    const next = removeCardPurchase(data(), 'p1');
    expect(totals(next)).toEqual([['card-1', 70], ['card-2', 7]]);
    expect(recalculateInvoices(next.cards, next.purchases, next.invoices)[0].paid).toBe(true);
    expect(removeCardPurchase(next, 'não existe')).toBe(next);
  });

  it('não volta na próxima sincronização, nem com o banco reconectado e id novo', () => {
    const next = removeCardPurchase(data(), 'bank:t1');
    expect(next.links[0].ignoredIds).toEqual(['t1']);
    expect(ids(sync(next).purchases)).toEqual(['p1', 'p2', 'x']);

    const reconnected = [{ ...link, id: 'acc-new', replaces: ['acc-card'] }];
    expect(ids(sync(next, 'n1', 'acc-new', reconnected).purchases)).toEqual(['p1', 'p2', 'x']);
  });

  it('a marca não segura uma segunda compra igual que o banco já manda bloqueada pelo id', () => {
    const next = removeCardPurchase(data(), 'bank:t1');
    const both = commitBankSync(
      { transactions: [], rules: [], ...next },
      {
        links: [],
        newCards: [],
        today: '2026-12-15',
        readings: [
          {
            accountId: 'acc-card',
            from: '2026-12-01',
            upToDate: true,
            dataUntil: '2026-12-15T09:00:00.000Z',
            entries: ['t1', 't2'].map(id => ({
              id,
              date: '2026-12-05',
              description: 'LOJA A',
              searchText: 'LOJA A',
              amount: 40,
              pending: false,
            })),
            bills: [],
            billsFailed: false,
            foreign: 0,
          },
        ],
      },
      new Set(),
    ).data;
    expect(ids(both.purchases)).toContain('bank:t2');
  });
});

describe('excluir cartão', () => {
  it('leva compras, faturas e faturas do banco, e não mexe no outro cartão', () => {
    const next = removeCard(data(), CARD.id);
    expect(ids(next.cards)).toEqual(['card-2']);
    expect(totals(next)).toEqual([['card-2', 7]]);
    expect(next.invoices).toEqual([]);
    expect(next.bills).toEqual([]);
    expect(next.links[0]).toMatchObject({ ignored: true, ignoredIds: ['t1'] });
    expect(next.links[0].cardId).toBeUndefined();
  });

  it('a sincronização não o traz de volta', () => {
    const next = removeCard(data(), CARD.id);
    expect(ids(sync(next).purchases)).toEqual(['x']);
  });
});

describe('fusão entre aparelhos', () => {
  const base = data();

  it('compra excluída aqui e editada lá não volta', () => {
    const here = removeCardPurchase(base, 'p1');
    const there = { ...base, purchases: base.purchases.map(item => ({ ...item, category: 'Lazer' })) };
    for (const [local, remote] of [[here, there], [there, here]]) {
      const merged = mergeVaults(vault(base), vault(local), vault(remote))!;
      expect(ids(merged.data.card_purchases as CardPurchase[])).toEqual(['p2', 'bank:t1', 'x']);
    }
  });

  it('cartão excluído aqui não volta com a edição nem com compras novas de lá', () => {
    const here = removeCard(base, CARD.id);
    const there: CardData = {
      ...base,
      cards: [{ ...CARD, dueDay: 20 }, OTHER],
      purchases: [...base.purchases, purchase('novo', 5)],
      links: [{ ...link, lastSyncedAt: '2026-12-15T09:00:00.000Z' }],
    };
    for (const [local, remote] of [[here, there], [there, here]]) {
      const merged = mergeVaults(vault(base), vault(local), vault(remote))!.data;
      expect(ids(merged.cards as CardAccount[])).toEqual(['card-2']);
      expect(ids(merged.card_purchases as CardPurchase[])).toEqual(['x']);
      expect(merged.invoices).toEqual([]);
      expect(merged.bank_bills).toEqual([]);
      expect(merged.bank_links).toMatchObject([{ ignored: true }]);
      expect((merged.bank_links as BankLink[])[0].cardId).toBeUndefined();
    }
  });

  it('restaurar um backup de antes da exclusão traz de volta, também no outro aparelho', () => {
    const deleted = removeCard(base, CARD.id);
    const merged = mergeVaults(vault(deleted), vault(base), vault(deleted))!.data;
    expect(ids(merged.cards as CardAccount[])).toEqual(['card-1', 'card-2']);
    expect(merged.card_purchases).toHaveLength(4);
    expect(merged.deletions).toEqual([]);
  });

  it('o backup leva as marcas de exclusão, e um backup antigo entra sem elas', () => {
    const { deletions } = removeCardPurchase(base, 'p1');
    const restored = backupToVaultData(importPlainBackup(JSON.stringify({ transactions: [], deletions })));
    expect(restored.deletions).toEqual(deletions);
    expect(backupToVaultData(importPlainBackup('{"transactions":[]}')).deletions).toEqual([]);
  });
});
