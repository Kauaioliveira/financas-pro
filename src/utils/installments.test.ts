import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const pdfState = vi.hoisted(() => ({ lines: [] as string[] }));

vi.mock('pdfjs-dist', () => ({
  getDocument: vi.fn(() => ({
    promise: Promise.resolve({
      numPages: 1,
      getPage: async () => ({
        getTextContent: async () => ({
          items: pdfState.lines.map((str, row) => ({ str, transform: [1, 0, 0, 1, 0, 800 - row * 20] })),
        }),
      }),
    }),
  })),
  GlobalWorkerOptions: {},
}));

import { buildCardPurchase } from './credit';
import { mergeImportedCardPurchases } from './importMerge';
import { parseInstallment, resolveInstallmentDate } from './installments';
import { readCardStatementFile } from './parser';
import type { CardAccount } from '../types';

// Fecha dia 3, vence dia 10, como no exemplo do guia de cálculos.
const CARD: CardAccount = {
  id: 'card-1',
  name: 'Cartão',
  bankId: 'nubank',
  bankName: 'Nubank',
  supportedFormats: ['csv', 'pdf'],
  closingDay: 3,
  dueDay: 10,
  active: true,
  color: '#000',
  letter: 'C',
};

const csv = (...rows: string[]) =>
  readCardStatementFile(new File([['data;descricao;valor', ...rows].join('\n')], 'fatura.csv'), CARD);
const pdf = (...lines: string[]) => {
  pdfState.lines = lines;
  return readCardStatementFile(new File(['%PDF'], 'fatura.pdf'), CARD);
};
const placed = async (statement: ReturnType<typeof csv>) =>
  Object.fromEntries((await statement).purchases.map(item => [item.description, `${item.date} ${item.paymentMonth}`]));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-09-05T12:00:00'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('parseInstallment', () => {
  it.each([
    ['APPLE PARC 03/10', 3, 10],
    ['Loja - Parcela 3/10', 3, 10],
    ['Loja parcela 3 de 10', 3, 10],
    ['Loja (03/10)', 3, 10],
    ['LOJA 03/10', 3, 10],
  ])('%s', (text, number, total) => {
    expect(parseInstallment(text)).toEqual({ number, total });
  });

  it.each(['Posto 24/7', 'Mercado', 'Loja 12/09/2026', 'Parc 11/10'])('%s não é parcela', text => {
    expect(parseInstallment(text)).toBeNull();
  });
});

describe('resolveInstallmentDate', () => {
  it('usa a última vez que o dia aconteceu, e o número da parcela acima de 12 meses', () => {
    expect(resolveInstallmentDate('15/11', '2026-09-03', { number: 11, total: 12 })).toBe('2025-11-15');
    expect(resolveInstallmentDate('15/06', '2026-09-03', { number: 15, total: 24 })).toBe('2025-06-15');
    expect(resolveInstallmentDate('31/02', '2026-09-03', { number: 2, total: 3 })).toBeNull();
  });
});

describe('parcela com a data da compra original', () => {
  const period = 'Periodo 04/08/2026 a 03/09/2026';

  it('PDF sem ano e fora do período: entra na fatura do arquivo, em vez de sumir', async () => {
    const statement = await pdf(period, '15/06 APPLE PARC 03/10 20,00', '10/08 Mercado 100,00');
    expect(await placed(Promise.resolve(statement))).toEqual({
      'APPLE PARC 03/10': '2026-06-15 2026-09',
      Mercado: '2026-08-10 2026-09',
    });
    expect(statement.warnings).toEqual([]);
    expect(statement.purchases.find(item => item.installmentShift)?.installmentShift).toBe(2);
  });

  it('CSV com ano: a parcela vai para a fatura atual, e não para a do mês da compra', async () => {
    expect(await placed(csv('15/06/2026;APPLE PARC 03/10;20,00', '10/08/2026;Mercado;100,00'))).toEqual({
      'APPLE PARC 03/10': '2026-06-15 2026-09',
      Mercado: '2026-08-10 2026-09',
    });
  });

  it('o vencimento escrito no PDF manda, mesmo sem compra à vista', async () => {
    const statement = await pdf('Vencimento: 10/09/2026', '15/06/2026 APPLE PARC 03/10 20,00');
    expect(statement.purchases[0].paymentMonth).toBe('2026-09');
    expect(statement.warnings).toEqual([]);
  });

  it('banco que escreve o dia do lançamento: a parcela fica onde a data manda', async () => {
    const statement = await csv('15/08/2026;Loja - Parcela 3/10;20,00', '10/08/2026;Mercado;100,00');
    expect(statement.purchases.map(item => item.installmentShift)).toEqual([undefined, undefined]);
    expect(statement.purchases.every(item => item.paymentMonth === '2026-09')).toBe(true);
  });

  it('só parcelas no arquivo: coloca pela numeração e pede para conferir', async () => {
    const statement = await csv('15/06/2026;APPLE PARC 03/10;20,00');
    expect(statement.purchases[0].paymentMonth).toBe('2026-09');
    expect(statement.warnings).toMatchObject([{ reason: 'parcela-estimada', description: 'APPLE PARC 03/10' }]);
  });

  it('arquivo de vários meses: não adivinha, deixa na data e avisa', async () => {
    const statement = await csv(
      '10/06/2026;Mercado;10,00',
      '10/07/2026;Padaria;10,00',
      '10/08/2026;Farmacia;10,00',
      '15/06/2026;APPLE PARC 03/10;20,00',
    );
    expect(statement.purchases.find(item => item.description.startsWith('APPLE'))?.paymentMonth).toBe('2026-07');
    expect(statement.warnings).toMatchObject([{ reason: 'parcela-incerta' }]);
  });

  it('parcelas seguintes da mesma compra vão para as próximas faturas, com aviso', async () => {
    const statement = await pdf(
      period,
      '10/08 Mercado 100,00',
      '15/06 LOJA PARC 03/10 20,00',
      '15/06 LOJA PARC 04/10 20,00',
    );
    expect(await placed(Promise.resolve(statement))).toMatchObject({
      'LOJA PARC 03/10': '2026-06-15 2026-09',
      'LOJA PARC 04/10': '2026-06-15 2026-10',
    });
    expect(statement.warnings).toMatchObject([{ reason: 'parcela-repetida', description: 'LOJA PARC 04/10' }]);
  });

  it('linha sem data legível é avisada, e não descartada em silêncio', async () => {
    const statement = await pdf(period, '10/08 Mercado 100,00', '20/07 Padaria 8,00', '01/07 Pagamento recebido 500,00');
    expect(statement.purchases.map(item => item.description)).toEqual(['Mercado']);
    expect(statement.warnings).toEqual([{ reason: 'sem-data', date: '20/07', description: 'Padaria', amount: 8 }]);
  });

  it('arquivo só com linhas sem data devolve os avisos, sem lançar erro', async () => {
    const statement = await csv('ontem;Padaria;8,00');
    expect(statement).toMatchObject({ purchases: [], warnings: [{ reason: 'sem-data', date: 'ontem' }] });
  });

  it('parcela já gravada na fatura antiga não muda sozinha, e o app avisa', async () => {
    const { purchases } = await csv('15/06/2026;APPLE PARC 03/10;20,00', '10/08/2026;Mercado;100,00');
    const legacy = purchases.map(item => buildCardPurchase({ ...item, id: `old-${item.id}`, installmentShift: undefined }, CARD));
    const result = mergeImportedCardPurchases(legacy, purchases);
    expect(result.added).toEqual([]);
    expect(result.misplaced?.map(item => item.description)).toEqual(['APPLE PARC 03/10']);
    expect(mergeImportedCardPurchases(purchases, purchases).misplaced).toBeUndefined();
  });
});
