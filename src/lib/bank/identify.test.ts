import { describe, expect, it } from 'vitest';
import { BANKS } from '../../data/banks';
import type { CardAccount } from '../../types';
import { COMPE, bankByText, identifyBank } from './identify';
import type { BankAccount } from './pluggy';

const account = (extra: Partial<BankAccount> = {}): BankAccount => ({
  id: 'a',
  kind: 'card',
  institution: 'MeuPluggy',
  name: 'Cartão',
  lastDigits: '1234',
  dueDay: null,
  closingDay: null,
  ...extra,
});
const card = (name: string, bankId: string) => ({ id: name, name, bankId }) as CardAccount;

describe('de qual banco é a conta', () => {
  it.each([
    ['260', 'nubank'],
    ['341', 'itau'],
    ['237', 'bradesco'],
    ['033', 'santander'],
    ['104', 'caixa'],
    ['001', 'bb'],
    ['041', 'banrisul'],
    ['735', 'neon'],
    ['536', 'neon'],
    ['323', 'mercado_pago'],
    ['077', 'inter'],
    ['380', 'picpay'],
    ['079', 'picpay'],
    ['336', 'c6'],
    ['756', 'sicoob'],
  ])('pelo código %s', (bankCode, id) => {
    expect(identifyBank(account({ kind: 'bank', bankCode }), [], [])?.id).toBe(id);
  });

  it('o código vale mais que o nome da conexão', () => {
    expect(identifyBank(account({ kind: 'bank', bankCode: '341', institution: 'Nubank' }), [], [])?.id).toBe('itau');
  });

  it('pelo nome da conexão e pelos nomes da conta', () => {
    expect(identifyBank(account({ institution: 'Itaú' }), [], [])?.id).toBe('itau');
    expect(identifyBank(account({ name: 'Nu Pagamentos' }), [], [])?.id).toBe('nubank');
    expect(identifyBank(account({ altName: 'Ourocard Visa' }), [], [])?.id).toBe('bb');
    expect(bankByText('MeuPluggy', 'connection')).toBeUndefined();
    expect(bankByText('Cartão Internacional', 'account')).toBeUndefined();
  });

  it('todo código aponta para um banco da lista', () => {
    const ids = BANKS.map(bank => bank.id);
    for (const [code, id] of Object.entries(COMPE)) {
      expect(code).toMatch(/^\d{3}$/);
      expect(ids).toContain(id);
    }
  });

  it('PicPay: a conta pelo código ou pelo nome, e o cartão vizinho sem código', () => {
    const own = account({ id: 'x', kind: 'bank', bankCode: '380' });
    expect(identifyBank(account(), [own, account()], [])?.name).toBe('PicPay');
    const named = { institution: 'PicPay' };
    expect(identifyBank(account({ ...named, kind: 'bank' }), [], [])?.name).toBe('PicPay');
    expect(identifyBank(account(named), [], [])?.name).toBe('PicPay');
  });

  // Names as the provider writes its connections.
  it.each([
    ['Next', 'next'],
    ['Banco PAN', 'pan'],
    ['XP Banking', 'xp'],
    ['BTGPactual', 'btg'],
    ['BV - Pessoa Física - APP', 'bv'],
    ['Stone Pagamentos', 'stone'],
    ['Porto Bank', 'porto'],
    ['Porto Seguro', 'porto'],
    ['Cartão Carrefour', 'carrefour'],
    ['Midway', 'riachuelo'],
    ['Safra', 'safra'],
    ['Itaú', 'itau'],
    ['Inter', 'inter'],
    ['Caixa Econômica Federal', 'caixa'],
    ['Banco do Brasil', 'bb'],
    ['Banco do Nordeste do Brasil', 'bnb'],
    ['Banco Mercantil do Brasil', 'mercantil'],
  ])('conexão chamada %s', (name, id) => {
    expect(bankByText(name, 'connection')?.id).toBe(id);
  });

  it.each([
    ['Conta Original', undefined],
    ['Conta Next Level', undefined],
    ['Cartão Pan-americano', undefined],
    ['Conta Rendimento', undefined],
    ['Cartão Stone Black', undefined],
    ['Cartão Porto Seguro Itaú', 'itau'],
    ['Bradesco Next', 'bradesco'],
    ['Santander Safra Rural', 'santander'],
    ['Conta Banco Original', 'original'],
    ['Cartão Banco Pan', 'pan'],
    ['Will Bank Visa', 'will'],
    ['XP Visa Infinite', 'xp'],
  ])('nome de conta com palavra comum: %s', (name, id) => {
    expect(bankByText(name, 'account')?.id).toBe(id);
  });

  it('a conexão Next usa o código do Bradesco e continua Next; as outras seguem o código', () => {
    const bradesco = { kind: 'bank' as const, bankCode: '237' };
    expect(identifyBank(account({ ...bradesco, institution: 'Next' }), [], [])?.id).toBe('next');
    expect(identifyBank(account({ ...bradesco, institution: 'Itaú' }), [], [])?.id).toBe('bradesco');
    expect(identifyBank(account({ ...bradesco, bankCode: '341', institution: 'Next' }), [], [])?.id).toBe('itau');
  });

  it('"Outro banco" nunca é reconhecido', () => {
    for (const source of ['connection', 'account'] as const) {
      expect(bankByText('Outro banco', source)).toBeUndefined();
      expect(bankByText('Outro', source)).toBeUndefined();
    }
    expect(Object.values(COMPE)).not.toContain('outro');
  });

  it('pelo cartão que já está no app com o mesmo final ou nome', () => {
    expect(identifyBank(account(), [], [card('Meu 1234', 'neon')])?.id).toBe('neon');
    expect(identifyBank(account({ name: 'Black' }), [], [card('black', 'itau')])?.id).toBe('itau');
    expect(identifyBank(account(), [], [card('12345', 'neon')])).toBeNull();
  });

  it('o cartão segue a conta corrente da mesma conexão, se for um banco só', () => {
    const neighbor = (bankCode: string, id: string) => account({ id, kind: 'bank', bankCode });
    expect(identifyBank(account(), [neighbor('237', 'x'), neighbor('237', 'y')], [])?.id).toBe('bradesco');
    expect(identifyBank(account(), [neighbor('237', 'x'), neighbor('341', 'y')], [])).toBeNull();
    expect(identifyBank(account({ kind: 'bank' }), [neighbor('237', 'x')], [])).toBeNull();
  });
});
