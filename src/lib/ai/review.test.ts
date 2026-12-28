import { describe, expect, it } from 'vitest';
import type { CardPurchase, CategoryRule, Transaction } from '../../types';
import { guessCategory, reapplyCategory } from '../../utils/categorize';
import { MAX_ITEMS } from './contract';
import {
  applyReview,
  buildCandidates,
  buildRequest,
  buildReviewRows,
  collectCategories,
  countRuleMatches,
  defaultSelection,
  isUsableRuleText,
  suggestRuleText,
} from './review';
import type { ReviewData, ReviewRow } from './review';

let next = 0;
function tx(description: string, extra: Partial<Transaction> = {}): Transaction {
  next += 1;
  return {
    id: `t${next}`,
    date: '2026-12-10',
    description,
    amount: -10,
    type: 'debito',
    category: 'Outros',
    bank: 'Neon',
    ...extra,
  };
}

function purchase(description: string, extra: Partial<CardPurchase> = {}): CardPurchase {
  next += 1;
  return {
    id: `p${next}`,
    cardId: 'c1',
    cardName: 'Meu cartão',
    bankName: 'Neon',
    date: '2026-12-10',
    description,
    amount: 20,
    category: 'Outros',
    cycleMonth: '2026-12',
    paymentMonth: '2027-01',
    status: 'aberta',
    sourceFormat: 'csv',
    sourceName: 'fatura.csv',
    ...extra,
  };
}

const data = (over: Partial<ReviewData> = {}): ReviewData => ({ transactions: [], purchases: [], rules: [], ...over });
const rule = (matchText: string, category: string, enabled = true): CategoryRule => ({
  id: `r-${matchText}`,
  matchText,
  category,
  enabled,
});

let ruleSeq = 0;
const newId = () => `regra-${(ruleSeq += 1)}`;

/** Rows as they come back from the model, with the given category for every item. */
function rowsFor(input: ReviewData, category: string, type: 'credito' | 'debito' | 'nao_sei' = 'nao_sei'): ReviewRow[] {
  const candidates = buildCandidates(input);
  return buildReviewRows(
    candidates,
    candidates.map((_, i) => ({ id: String(i + 1), category, type })),
    input.transactions,
  );
}

describe('o que é oferecido para envio', () => {
  it('só o que as regras deixaram em "Outros"', () => {
    const input = data({
      transactions: [
        tx('XPTO SERVICOS'),
        tx('NETFLIX.COM', { category: 'Entretenimento' }),
        tx('ZZZ GYM'),
        tx('POSTO SHELL'), // gravado em "Outros", mas as regras de hoje já resolvem
      ],
      rules: [rule('zzz gym', 'Saúde')],
    });
    expect(buildCandidates(input).map(c => c.text)).toEqual(['XPTO SERVICOS']);
  });

  it('não manda de volta o que uma regra do usuário deixou em "Outros" de propósito', () => {
    expect(buildCandidates(data({ transactions: [tx('XPTO')], rules: [rule('xpto', 'Outros')] }))).toEqual([]);
  });

  it('junta textos iguais e deixa PIX e transferência por último e desmarcados', () => {
    const input = data({
      transactions: [
        tx('PIX ENVIADO JOAO DA SILVA', { type: 'pix' }),
        tx('XPTO SERVICOS'),
        tx('XPTO  SERVICOS'),
        tx('TED MARIA', { type: 'transferencia' }),
      ],
      purchases: [purchase('XPTO SERVICOS'), purchase('PIX NO CREDITO ANA')],
    });
    const candidates = buildCandidates(input);
    expect(candidates.map(c => [c.text, c.count, c.sensitive])).toEqual([
      ['XPTO SERVICOS', 3, false],
      ['PIX ENVIADO JOAO DA SILVA', 1, true],
      ['TED MARIA', 1, true],
      ['PIX NO CREDITO ANA', 1, true],
    ]);
    expect([...defaultSelection(candidates)]).toEqual(['XPTO SERVICOS']);
    expect([...defaultSelection(candidates, new Set(['XPTO SERVICOS']))]).toEqual([]);
  });

  it('preseleciona no máximo um pedido', () => {
    const input = data({
      transactions: Array.from({ length: MAX_ITEMS + 5 }, (_, i) => tx(`LOJA ${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`)),
    });
    expect(defaultSelection(buildCandidates(input)).size).toBe(MAX_ITEMS);
  });

  it('o pedido leva só posição, texto mascarado e nomes de categoria', () => {
    const input = data({ transactions: [tx('XPTO 123.456.789-09', { amount: -9876.54, bank: 'Banrisul' })] });
    const request = buildRequest(buildCandidates(input), ['Mercado']);
    expect(request).toEqual({ items: [{ id: '1', text: 'XPTO [CPF]' }], categories: ['Mercado'] });
    expect(JSON.stringify(request)).not.toMatch(/9876|Banrisul|2026|123\.456|t\d/);
  });

  it('oferece as categorias da pessoa e as do app, sem "Outros" e sem nomes com número pessoal', () => {
    const categories = collectCategories({
      ...data({
        transactions: [tx('A', { category: 'Pets' })],
        rules: [rule('a', 'Academia'), rule('b', 'PIX 51999998888')],
      }),
      budgets: [{ id: 'budget:viagem', category: 'Viagem', limit: 100 }],
    });
    expect(categories.slice(0, 3)).toEqual(['Academia', 'Viagem', 'Pets']);
    expect(categories).toContain('Mercado');
    expect(categories).not.toContain('Outros');
    expect(categories.join()).not.toContain('999');
  });
});

describe('texto da regra', () => {
  it.each([
    ['PADARIA PAO QUENTE', 'PADARIA PAO QUENTE'],
    ['COMPRA NO DEBITO 12/08 PADARIA PAO QUENTE', 'PADARIA PAO QUENTE'],
    ['LOJA XPTO PARC 03/10', 'LOJA XPTO'],
    ['Transferência enviada pelo Pix - JOAO DA SILVA - •••.123.456-•• - BANCO X', 'JOAO DA SILVA'],
    ['UBER *TRIP 0012345', 'UBER *TRIP'],
    ['99 APP', '99 APP'],
  ])('de "%s" tira "%s"', (description, expected) => {
    const text = suggestRuleText(description);
    expect(text).toBe(expected);
    expect(description).toContain(text);
  });

  it.each(['PIX ENVIADO', 'COMPRA CARTAO DEBITO', 'TED 123456', 'BAR', ''])(
    'não cria regra genérica para "%s"',
    description => {
      expect(suggestRuleText(description)).toBe('');
    },
  );

  it('recusa o que a pessoa digitar de curto, genérico ou que não está na descrição', () => {
    expect(isUsableRuleText('pix', 'PIX ENVIADO ANA')).toBe(false);
    expect(isUsableRuleText('pix enviado', 'PIX ENVIADO ANA')).toBe(false);
    expect(isUsableRuleText('padaria', 'PIX ENVIADO ANA')).toBe(false);
    expect(isUsableRuleText('enviado ana', 'PIX ENVIADO ANA')).toBe(true);
  });

  it('conta quantos lançamentos em "Outros" a regra alcança', () => {
    const input = data({ transactions: [tx('LOJA XPTO 1'), tx('LOJA XPTO 2')], purchases: [purchase('OUTRA')] });
    expect(countRuleMatches('loja xpto', input)).toBe(2);
    expect(countRuleMatches('', input)).toBe(0);
  });
});

describe('revisão antes de aplicar', () => {
  it('marca a categoria sugerida, mas nunca a troca de tipo nem o pagamento de fatura', () => {
    const input = data({ transactions: [tx('LOJA XPTO')] });
    expect(rowsFor(input, 'Mercado', 'credito')[0]).toMatchObject({
      applyCategory: true,
      typeChange: 'credito',
      applyType: false,
      ruleText: 'LOJA XPTO',
    });
    expect(rowsFor(input, 'Pagamento de Fatura')[0].applyCategory).toBe(false);
    expect(rowsFor(input, 'Outros')[0].applyCategory).toBe(false);
  });

  it('não sugere troca de tipo para entrada, PIX, tipo igual ou compra de cartão', () => {
    for (const input of [
      data({ transactions: [tx('LOJA XPTO', { amount: 50, type: 'entrada' })] }),
      data({ transactions: [tx('LOJA XPTO', { type: 'pix' })] }),
      data({ transactions: [tx('LOJA XPTO', { type: 'credito' })] }),
      data({ purchases: [purchase('LOJA XPTO')] }),
    ]) {
      expect(rowsFor(input, 'Mercado', 'credito')[0].typeChange).toBeNull();
    }
  });

  it('um item que ficou sem resposta volta como "Outros"', () => {
    const input = data({ transactions: [tx('LOJA XPTO')] });
    expect(buildReviewRows(buildCandidates(input), [], input.transactions)[0]).toMatchObject({
      category: 'Outros',
      applyCategory: false,
      typeChange: null,
    });
  });
});

describe('aplicar', () => {
  it('categoriza, cria a regra e alcança o mesmo lugar em outros lançamentos', () => {
    const input = data({
      transactions: [tx('COMPRA LOJA XPTO 12/08'), tx('NETFLIX.COM', { category: 'Entretenimento' })],
      purchases: [purchase('LOJA XPTO PARC 01/03')],
      rules: [rule('outra coisa', 'Moradia')],
    });
    const rows = rowsFor(input, 'Mercado').slice(0, 1);
    const result = applyReview(input, rows, newId);

    expect(result.transactions.map(t => t.category)).toEqual(['Mercado', 'Entretenimento']);
    expect(result.purchases[0].category).toBe('Mercado');
    expect(result).toMatchObject({ categorized: 2, rulesSaved: 1, retyped: 0 });
    expect(result.rules.map(r => [r.matchText, r.category, r.enabled])).toEqual([
      ['outra coisa', 'Moradia', true],
      ['LOJA XPTO', 'Mercado', true],
    ]);
    // O mesmo estabelecimento, numa próxima importação, já não é pergunta.
    expect(guessCategory('LOJA XPTO 30/01', result.rules)).toBe('Mercado');
    expect(buildCandidates({ ...result, transactions: [tx('LOJA XPTO 30/01')], purchases: [] })).toEqual([]);
  });

  it('não muda nada do que não foi marcado', () => {
    const input = data({ transactions: [tx('LOJA XPTO')] });
    const rows = rowsFor(input, 'Mercado', 'credito').map(row => ({ ...row, applyCategory: false }));
    const result = applyReview(input, rows, newId);
    expect(result.transactions).toEqual(input.transactions);
    expect(result.rules).toEqual([]);
    expect(result).toMatchObject({ categorized: 0, retyped: 0 });
  });

  it('troca o tipo só quando marcado e guarda que foi escolha da pessoa', () => {
    const input = data({ transactions: [tx('LOJA XPTO')] });
    const rows = rowsFor(input, 'Outros', 'credito').map(row => ({ ...row, applyType: true }));
    const result = applyReview(input, rows, newId);
    expect(result.transactions[0]).toMatchObject({ type: 'credito', typeConfirmed: true, category: 'Outros' });
    expect(result.retyped).toBe(1);
  });

  it('não cria regra sem texto utilizável, mas aplica a categoria', () => {
    const input = data({ transactions: [tx('PIX ENVIADO')] });
    const result = applyReview(input, rowsFor(input, 'Moradia'), newId);
    expect(result.transactions[0].category).toBe('Moradia');
    expect(result.rules).toEqual([]);
  });

  it('reaplicar as regras não devolve para "Outros" o que foi confirmado sem regra', () => {
    const input = data({ transactions: [tx('PIX ENVIADO'), tx('LOJA XPTO')] });
    const result = applyReview(input, rowsFor(input, 'Moradia'), newId);
    const [withoutRule, withRule] = [...result.transactions].sort((a, b) => b.description.localeCompare(a.description));

    expect(withoutRule.categoryConfirmed).toBe(true);
    expect(reapplyCategory(withoutRule, result.rules)).toBe('Moradia');
    // Uma regra que case depois ainda vence.
    expect(reapplyCategory(withoutRule, [rule('pix enviado', 'Pets')])).toBe('Pets');
    // Com regra, vale a regra: apagá-la devolve o item para "Outros", como sempre.
    expect(withRule.categoryConfirmed).toBeUndefined();
    expect(reapplyCategory(withRule, [])).toBe('Outros');
  });

  it('não passa por cima de um item que mudou enquanto as sugestões eram revisadas', () => {
    const input = data({ transactions: [tx('LOJA XPTO')] });
    const rows = rowsFor(input, 'Mercado');
    const changed = { ...input, transactions: [{ ...input.transactions[0], category: 'Saúde' }] };
    expect(applyReview(changed, rows, newId).transactions[0].category).toBe('Saúde');
  });

  it('a regra ampla de uma linha não toma o item listado em outra', () => {
    const input = data({ transactions: [tx('QUITANDA SOL'), tx('QUITANDA SOL NASCENTE')] });
    const [first, second] = rowsFor(input, 'Mercado');
    const result = applyReview(input, [first, { ...second, category: 'Saúde' }], newId);
    expect(result.transactions.map(t => t.category)).toEqual(['Mercado', 'Saúde']);
    // A regra mais específica vem antes: a primeira que casa vale.
    expect(result.rules.map(r => r.matchText)).toEqual(['QUITANDA SOL NASCENTE', 'QUITANDA SOL']);
  });

  it('troca a regra desativada com o mesmo texto em vez de duplicar', () => {
    const input = data({ transactions: [tx('LOJA XPTO')], rules: [rule('loja xpto', 'Moradia', false)] });
    const result = applyReview(input, rowsFor(input, 'Mercado'), newId);
    expect(result.rules).toHaveLength(1);
    expect(result.rules[0]).toMatchObject({ category: 'Mercado', enabled: true });
  });
});
