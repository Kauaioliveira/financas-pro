import { beforeEach, describe, expect, it, vi } from 'vitest';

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

import { recalculateInvoices, purchaseValue } from './credit';
import { describeCardImportResult, describeHeldRefunds } from './cardImport';
import { mergeImportedCardPurchases } from './importMerge';
import { parseCardStatementFile } from './parser';
import type { CardAccount, CardPurchase } from '../types';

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

const csv = (...rows: string[]) =>
  parseCardStatementFile(new File([['data;descricao;valor', ...rows].join('\n')], 'fatura.csv'), CARD);
const pdf = (...lines: string[]) => {
  pdfState.lines = lines;
  return parseCardStatementFile(new File(['%PDF'], 'fatura.pdf'), CARD);
};
const total = (purchases: CardPurchase[]) =>
  recalculateInvoices([CARD], purchases, []).reduce((sum, invoice) => sum + invoice.total, 0);
const values = (purchases: CardPurchase[]) =>
  Object.fromEntries(purchases.map(purchase => [purchase.description, purchaseValue(purchase)]));

describe('estorno e crédito na fatura importada', () => {
  beforeEach(() => {
    pdfState.lines = [];
  });

  it('CSV: a linha negativa diminui o total da fatura, no mesmo modelo do banco', async () => {
    const purchases = await csv('01/07/2026;Mercado;300,00', '02/07/2026;Loja X;100,00', '03/07/2026;Estorno Loja X;-100,00');
    expect(total(purchases)).toBe(300);
    expect(purchases.find(item => item.description === 'Estorno Loja X')).toMatchObject({ amount: -100, refund: true });
  });

  it('CSV: crédito sem a palavra estorno também diminui', async () => {
    const purchases = await csv('01/07/2026;Mercado;300,00', '02/07/2026;Desconto antecipado;-20,00');
    expect(total(purchases)).toBe(280);
  });

  it('CSV: a palavra estorno vale mesmo sem o sinal de menos, mas taxa de cancelamento é cobrança', async () => {
    const purchases = await csv(
      '01/07/2026;Mercado;300,00',
      '02/07/2026;Estorno de compra Loja;50,00',
      '03/07/2026;Taxa de cancelamento hotel;40,00',
    );
    expect(total(purchases)).toBe(290);
  });

  it.each(['Pagamento recebido', 'Pagto de fatura', 'PGTO DEBITO EM CONTA', 'Pag boleto', 'Deb autom em conta'])(
    'o pagamento "%s" não vira estorno nem compra',
    async description => {
      const purchases = await csv('01/07/2026;Mercado;300,00', `02/07/2026;${description};-300,00`);
      expect(values(purchases)).toEqual({ Mercado: 300 });
    },
  );

  it('estorno de cobrança ignorada continua ignorado, para não descontar o que nunca somou', async () => {
    const purchases = await csv('01/07/2026;Mercado;300,00', '02/07/2026;Estorno anuidade;-30,00');
    expect(total(purchases)).toBe(300);
  });

  it('banco que escreve compra com sinal negativo: as compras seguem somando e o contrário é estorno', async () => {
    const purchases = await csv(
      '01/07/2026;Mercado;-300,00',
      '02/07/2026;Farmacia;-40,00',
      '03/07/2026;Loja X;25,00',
      '04/07/2026;Pagamento recebido;500,00',
    );
    expect(values(purchases)).toEqual({ Mercado: 300, Farmacia: 40, 'Loja X': -25 });
    expect(total(purchases)).toBe(315);
  });

  it('pagamento negativo prova que compra é positiva, mesmo com mais créditos que compras', async () => {
    const purchases = await csv(
      '01/07/2026;Mercado;300,00',
      '02/07/2026;Loja A;-10,00',
      '03/07/2026;Loja B;-20,00',
      '04/07/2026;Pagamento recebido;-500,00',
    );
    expect(total(purchases)).toBe(270);
  });

  it('PDF: menos antes do R$, depois do R$, colado e no fim', async () => {
    const purchases = await pdf(
      '01/07/2026 Mercado 500,00',
      '02/07/2026 Loja A - R$ 10,00',
      '03/07/2026 Loja B R$ -20,00',
      '04/07/2026 Loja C -30,00',
      '05/07/2026 Loja D 40,00-',
      '06/07/2026 Pagamento recebido -500,00',
    );
    expect(total(purchases)).toBe(400);
    expect(purchases.filter(item => item.refund)).toHaveLength(4);
  });

  it('PDF: traço separando a descrição do valor não é sinal de menos', async () => {
    const purchases = await pdf('01/07/2026 Uber - 25,00', '02/07/2026 Mercado 100,00');
    expect(total(purchases)).toBe(125);
  });
});

describe('estorno que uma leitura antiga gravou como compra', () => {
  /** Como a versão anterior gravava: valor positivo e sem a marca. */
  const legacy = (purchases: CardPurchase[]) =>
    purchases.map(item => ({ ...item, id: `old-${item.id}`, amount: Math.abs(item.amount), refund: undefined }));
  const file = () => csv('01/07/2026;Mercado;300,00', '02/07/2026;Loja X;100,00', '02/07/2026;Loja X;-100,00');

  it('reimportar não muda o total nem o que está gravado, e avisa', async () => {
    const stored = legacy(await file());
    const before = structuredClone(stored);
    const result = mergeImportedCardPurchases(stored, await file());

    expect(result.added).toEqual([]);
    expect(result.skipped).toHaveLength(2);
    expect(result.heldRefunds).toMatchObject([{ description: 'Loja X', amount: -100 }]);
    expect(stored).toEqual(before);
    expect(describeCardImportResult(result)).toBe('Nada novo para importar.');
    expect(describeHeldRefunds(1)).toContain('exclua essa compra');
  });

  it('depois de excluir a compra errada, o estorno entra e o total fica certo', async () => {
    const stored = legacy(await file());
    const kept = stored.filter((_, index) => index !== stored.findLastIndex(other => other.description === 'Loja X'));
    const result = mergeImportedCardPurchases(kept, await file());
    expect(result.heldRefunds).toBeUndefined();
    expect(total([...kept, ...result.added])).toBe(300);
  });

  it('compra e estorno iguais, ainda não gravados, entram os dois e reimportar não repete', async () => {
    const first = mergeImportedCardPurchases([], await file());
    expect(total(first.added)).toBe(300);
    const second = mergeImportedCardPurchases(first.added, await file());
    expect(second).toMatchObject({ added: [] });
    expect(second.heldRefunds).toBeUndefined();
  });
});
