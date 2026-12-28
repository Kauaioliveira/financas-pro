import { describe, expect, it } from 'vitest';
import { connectionWarnings } from './describe';
import type { BankAccount, BankConnection } from './pluggy';

const connection = (extra: Partial<BankConnection> = {}): BankConnection => ({
  position: 1,
  institution: 'PicPay',
  upToDate: true,
  lastUpdatedAt: '2026-12-15T09:00:00.000Z',
  consentExpiresAt: '2027-01-05T12:00:00.000Z',
  problem: null,
  accounts: [{ id: 'a' } as BankAccount],
  ...extra,
});
const warnings = (extra: Partial<BankConnection>) =>
  connectionWarnings({ connections: [connection(extra)], failures: [] });
const EMPTY = 'PicPay: a Pluggy não trouxe nenhuma conta nem cartão desta conexão.';

describe('avisos das conexões', () => {
  it('conexão com contas e sem problema não avisa nada', () => {
    expect(warnings({})).toEqual([]);
  });

  it('conexão que responde sem conta nem cartão não some em silêncio', () => {
    expect(warnings({ accounts: [] })).toEqual([EMPTY]);
    expect(warnings({ accounts: [], problem: 'expiring' })).toEqual([
      'PicPay: a autorização vence em 05/01/2027. Renove no site da Pluggy antes disso.',
      EMPTY,
    ]);
  });

  it('com a autorização vencida, só o motivo importa', () => {
    expect(warnings({ accounts: [], problem: 'expired' })).toEqual([expect.stringContaining('a autorização venceu')]);
  });

  it('conexão que falhou aparece pela posição', () => {
    const failure = { position: 2, message: 'Tente de novo.' } as Parameters<typeof connectionWarnings>[0]['failures'][number];
    expect(connectionWarnings({ connections: [], failures: [failure] })).toEqual(['Conexão 2: Tente de novo.']);
  });
});
