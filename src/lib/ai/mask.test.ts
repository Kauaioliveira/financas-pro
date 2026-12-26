import { describe, expect, it } from 'vitest';
import { maskSensitive, prepareDescription } from './mask';
import { MAX_DESCRIPTION_LENGTH } from './contract';

/** Every value here is made up. */
const CASES: Array<[string, string, string]> = [
  ['CPF formatado', 'PIX JOAO 123.456.789-09', 'PIX JOAO [CPF]'],
  ['CPF escondido pelo banco', 'Pix - ANA - •••.456.789-•• - banco', 'Pix - ANA - [CPF] - banco'],
  ['CPF com asteriscos', 'TED ***.456.789-**', 'TED [CPF]'],
  ['CPF com espaços', 'DOC 123 456 789 09', 'DOC [CPF]'],
  ['CPF sem pontuação', 'PIX 12345678909', 'PIX [NÚMERO]'],
  ['CNPJ formatado', 'PAG LOJA 12.345.678/0001-90', 'PAG LOJA [CNPJ]'],
  ['CNPJ sem pontuação', 'PAG 12345678000190 LOJA', 'PAG [CNPJ] LOJA'],
  ['CNPJ alfanumérico', 'PAG 12.ABC.345/01DE-35', 'PAG [CNPJ]'],
  ['CNPJ alfanumérico sem pontuação', 'PAG 12ABC34501DE35', 'PAG [CNPJ]'],
  ['e-mail', 'PIX fulano.de-tal+x@exemplo.com.br', 'PIX [E-MAIL]'],
  ['e-mail cortado pelo banco', 'PIX fulano@exem', 'PIX [E-MAIL]'],
  ['telefone com DDD', 'RECARGA (51) 99999-8888', 'RECARGA [TELEFONE]'],
  ['telefone com país', 'PIX +55 51 99999 8888', 'PIX [TELEFONE]'],
  ['telefone sem DDD', 'RECARGA 99999-8888', 'RECARGA [TELEFONE]'],
  ['telefone só dígitos', 'PIX 51999998888', 'PIX [NÚMERO]'],
  ['número de cartão', 'COMPRA 4111 1111 1111 1111', 'COMPRA [NÚMERO]'],
  ['final do cartão', 'COMPRA CARTAO FINAL 4321', 'COMPRA CARTAO FINAL [NÚMERO]'],
  ['cartão mascarado', 'COMPRA **** 4321', 'COMPRA [NÚMERO]'],
  ['agência e conta', 'TRANSF Agência: 1234 Conta: 56789-0', 'TRANSF Agência: [NÚMERO] Conta: [NÚMERO]'],
  ['chave aleatória', 'PIX 123e4567-e89b-12d3-a456-426614174000', 'PIX [CHAVE]'],
  ['identificador longo', 'PGTO BOLETO AUT000123456', 'PGTO BOLETO AUT[NÚMERO]'],
];

/** What says who was paid must survive: it is all the model has. */
const KEPT = [
  'PADARIA PAO QUENTE',
  'UBER *TRIP',
  '99 APP',
  'SUPERMERCADO24',
  'LOJA XPTO PARC 03/10',
  'MERCADO 12/08 LOJA 123',
  'CONTA DE LUZ 08/2026',
  'CAFE 3 CORACOES',
];

describe('maskSensitive', () => {
  it.each(CASES)('esconde %s', (_name, input, expected) => {
    expect(maskSensitive(input)).toBe(expected);
  });

  it.each(KEPT)('mantém "%s"', text => {
    expect(maskSensitive(text)).toBe(text);
  });

  it('dá o mesmo texto quando aplicado de novo (o servidor repete a máscara)', () => {
    for (const [, input] of CASES) {
      const once = maskSensitive(input);
      expect(maskSensitive(once)).toBe(once);
    }
  });
});

describe('prepareDescription', () => {
  it('junta espaços e quebras de linha', () => {
    expect(prepareDescription('  PADARIA\n\tPAO   QUENTE ')).toBe('PADARIA PAO QUENTE');
  });

  it('corta no limite depois de mascarar, sem deixar metade de um documento', () => {
    const text = prepareDescription(`${'A'.repeat(MAX_DESCRIPTION_LENGTH - 8)} 123.456.789-09 FIM`);
    expect(text.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH);
    expect(text).not.toMatch(/\d/);
  });

  it('devolve vazio para descrição vazia', () => {
    expect(prepareDescription('   ')).toBe('');
    expect(prepareDescription(undefined as unknown as string)).toBe('');
  });
});
