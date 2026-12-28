import { describe, expect, it } from 'vitest';
import { deriveClosingDay, deriveDueDay, estimateClosingDay } from './days';
import type { BankBillReading, BankEntry } from './sync';

const bill = (id: string, dueDate: string, extra: Partial<BankBillReading> = {}): BankBillReading => ({
  id,
  dueDate,
  total: 100,
  payments: [],
  ...extra,
});
const entry = (date: string, billId: string, extra: Partial<BankEntry> = {}): BankEntry => ({
  id: `${date}-${billId}-${extra.description ?? ''}`,
  date,
  billId,
  amount: 10,
  description: 'LOJA',
  searchText: 'LOJA',
  pending: false,
  ...extra,
});
const BILLS = [bill('set', '2026-09-10'), bill('out', '2026-10-10'), bill('nov', '2026-11-10')];

describe('vencimento', () => {
  it('o da conta; senão o das faturas, sem deixar um fim de semana mandar', () => {
    expect(deriveDueDay(5, BILLS)).toEqual({ day: 5, origin: 'bank' });
    const shifted = [bill('a', '2026-10-10'), bill('b', '2026-09-10'), bill('c', '2026-11-12')];
    expect(deriveDueDay(null, shifted)).toEqual({ day: 10, origin: 'bills' });
    expect(deriveDueDay(null, [bill('a', '2026-10-09')])).toEqual({ day: 9, origin: 'bills' });
    expect(deriveDueDay(null, [])).toBeNull();
  });
});

describe('fechamento', () => {
  it('a data do banco vale primeiro, depois a das faturas', () => {
    expect(deriveClosingDay(4, BILLS, [], 10)).toMatchObject({ day: 4, origin: 'bank' });
    const closed = [bill('a', '2026-11-10', { closeDate: '2026-11-02' })];
    expect(deriveClosingDay(null, closed, [], 10)).toMatchObject({ day: 2, origin: 'bills' });
  });

  it('é deduzido do corte entre a última compra de uma fatura e a primeira da seguinte', () => {
    const entries = [
      entry('2026-08-10', 'set'),
      entry('2026-09-01', 'set'),
      entry('2026-09-02', 'out'),
      entry('2026-10-01', 'out'),
      entry('2026-10-02', 'nov'),
    ];
    const closing = deriveClosingDay(null, BILLS, entries, 10);
    expect(closing).toMatchObject({ day: 1, origin: 'purchases' });
    expect(closing.accepts(1)).toBe(true);
    expect(closing.accepts(3)).toBe(false);
  });

  it('usa várias faturas quando nenhuma sozinha basta', () => {
    const entries = [entry('2026-09-03', 'set'), entry('2026-09-08', 'out'), entry('2026-10-05', 'out'), entry('2026-10-07', 'nov')];
    const closing = deriveClosingDay(null, BILLS, entries, 12);
    // Between the 5th (still in October's) and the 6th: the two cuts together.
    expect(closing.origin).toBe('purchases');
    expect([5, 6]).toContain(closing.day);
  });

  it('ignora parcelas, que carregam a data da compra original, e créditos', () => {
    const entries = [
      entry('2026-09-01', 'set'),
      entry('2026-09-02', 'out'),
      entry('2026-05-20', 'nov', { description: 'LOJA 6/10' }),
      entry('2026-05-21', 'nov', { installment: { number: 6, total: 10 }, description: 'OUTRA' }),
      entry('2026-10-30', 'set', { amount: -50 }),
    ];
    expect(deriveClosingDay(null, BILLS, entries, 10)).toMatchObject({ day: 1, origin: 'purchases' });
  });

  it('uma compra lançada com atraso não muda o dia', () => {
    const entries = [
      ...['2026-08-05', '2026-08-20', '2026-09-01'].map(date => entry(date, 'set')),
      ...['2026-09-02', '2026-09-15', '2026-10-01'].map(date => entry(date, 'out')),
      ...['2026-10-02', '2026-10-20'].map(date => entry(date, 'nov')),
      entry('2026-08-30', 'out', { description: 'ATRASADA' }),
    ];
    expect(deriveClosingDay(null, BILLS, entries, 10)).toMatchObject({ day: 1, origin: 'purchases' });
  });

  it('com compras espalhadas demais, ou uma fatura só, fica a estimativa', () => {
    expect(deriveClosingDay(null, BILLS, [], 10)).toMatchObject({ day: 3, origin: 'estimate' });
    expect(deriveClosingDay(null, BILLS, [entry('2026-09-01', 'set')], 10)).toMatchObject({ day: 3, origin: 'estimate' });
    // Anywhere from the 20th to the 4th: a week before the due day, inside that range.
    const loose = deriveClosingDay(null, BILLS, [entry('2026-08-20', 'set'), entry('2026-09-05', 'out')], 10);
    expect(loose).toMatchObject({ day: 3, origin: 'estimate' });
  });

  it('a estimativa é uma semana antes, atravessando o começo do mês', () => {
    expect(estimateClosingDay(17)).toBe(10);
    expect(estimateClosingDay(5)).toBe(28);
    expect(estimateClosingDay(7)).toBe(30);
  });
});
