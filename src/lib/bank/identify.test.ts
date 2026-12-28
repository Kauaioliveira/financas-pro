import { describe, expect, it } from 'vitest';
import type { CardAccount } from '../../types';
import { bankByText, identifyBank } from './identify';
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
    ['323', 'mercado_pago'],
    ['077', 'inter'],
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
    expect(bankByText('MeuPluggy')).toBeUndefined();
    expect(bankByText('Cartão Internacional')).toBeUndefined();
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
