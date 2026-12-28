import { describe, expect, it } from 'vitest';
import { BANKS, BANKS_BY_NAME, OTHER_BANK_ID } from './banks';

/** Contrast of white text over the color (WCAG). */
function contrastWithWhite(color: string): number {
  const [r, g, b] = [1, 3, 5]
    .map(start => parseInt(color.slice(start, start + 2), 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}

describe('lista de bancos', () => {
  it('ids e nomes não se repetem', () => {
    expect(new Set(BANKS.map(bank => bank.id)).size).toBe(BANKS.length);
    expect(new Set(BANKS.map(bank => bank.name.toLowerCase())).size).toBe(BANKS.length);
  });

  it('os que já existiam continuam iguais e na frente: o nome está gravado nos dados', () => {
    expect(BANKS.slice(0, 10).map(({ id, name, color, letter }) => [id, name, color, letter])).toEqual([
      ['neon', 'Neon', '#00c8ff', 'N'],
      ['mercado_pago', 'Mercado Pago', '#009ee3', 'MP'],
      ['banrisul', 'Banrisul', '#004a93', 'B'],
      ['nubank', 'Nubank', '#8a05be', 'Nu'],
      ['itau', 'Itaú', '#ff6a00', 'I'],
      ['bradesco', 'Bradesco', '#cc092f', 'Br'],
      ['santander', 'Santander', '#ec0000', 'S'],
      ['caixa', 'Caixa', '#005ca9', 'CX'],
      ['bb', 'Banco do Brasil', '#f2d600', 'BB'],
      ['inter', 'Inter', '#ff7a00', 'In'],
    ]);
  });

  it('nos novos, a letra branca se lê sobre a cor', () => {
    for (const bank of BANKS.slice(10)) expect(contrastWithWhite(bank.color), bank.name).toBeGreaterThanOrEqual(4.5);
  });

  it('na tela, em ordem alfabética, com "Outro banco" no fim', () => {
    const names = BANKS_BY_NAME.map(bank => bank.name);
    expect(names).toHaveLength(BANKS.length);
    expect(BANKS_BY_NAME.at(-1)?.id).toBe(OTHER_BANK_ID);
    expect(names.indexOf('Efí Bank')).toBeLessThan(names.indexOf('InfinitePay'));
    expect(names.indexOf('Itaú')).toBeLessThan(names.indexOf('MagaluPay'));
    expect(names.indexOf('meutudo')).toBeLessThan(names.indexOf('Neon'));
  });
});
