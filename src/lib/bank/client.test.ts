import { describe, expect, it, vi } from 'vitest';
import { fetchBankStatus, fetchConnections, readAccount, readAccounts } from './client';
import type { BankSession } from './client';
import type { BankRequest } from './contract';
import { brazilDay, calendarDay, parseBills, parseConnection, parseTransactions } from './pluggy';

const NOW = new Date('2026-12-15T15:00:00Z');
const FRESH = { upToDate: true, lastUpdatedAt: '2026-12-15T09:00:00.000Z' };

function sessionWith(answer: (request: BankRequest) => [number, unknown]) {
  const requests: BankRequest[] = [];
  const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
    const request = JSON.parse(String(init.body)) as BankRequest;
    requests.push(request);
    const [status, body] = answer(request);
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  });
  const session: BankSession = { getAccessToken: async () => 'tok', fetch: fetchImpl as unknown as typeof fetch };
  return { session, requests, fetchImpl };
}

const entry = (id: string, extra: object = {}) => ({
  id,
  date: '2026-12-10T12:00:00.000Z',
  description: 'LOJA XPTO',
  amount: 10.5,
  status: 'POSTED',
  ...extra,
});

describe('datas', () => {
  it.each([
    ['2026-12-01T02:59:59.000Z', '2026-11-30'],
    ['2026-12-01T03:00:00.000Z', '2026-12-01'],
    ['2026-12-01T02:59:59', '2026-11-30'],
    ['2026-12-31T23:30:00-03:00', '2026-12-31'],
    ['2026-12-01', '2026-12-01'],
    ['ontem', null],
  ])('dia da compra em GMT-3: %s', (iso, day) => {
    expect(brazilDay(iso)).toBe(day);
  });

  it('vencimento à meia-noite UTC é aquele dia, não a véspera', () => {
    expect(calendarDay('2026-12-10T00:00:00.000Z')).toBe('2026-12-10');
    expect(calendarDay('2026-12-10T03:00:00.000Z')).toBe('2026-12-10');
    expect(calendarDay('2026-12-10')).toBe('2026-12-10');
  });
});

describe('respostas da Pluggy', () => {
  it('lê o que importa e tolera o resto ausente, nulo ou desconhecido', () => {
    const page = parseTransactions({
      results: [
        entry('t1', { campoNovo: 1, creditCardMetadata: { billId: 'f1', installmentNumber: null } }),
        entry('t2', { description: null, descriptionRaw: 'RAW', creditCardMetadata: 'estranho', status: 'PENDING' }),
      ],
      next: '?accountId=x&after=a%2Bb%3D%3D',
      total: 2,
    });
    expect(page).toMatchObject({
      after: 'a+b==',
      entries: [
        { id: 't1', date: '2026-12-10', amount: 10.5, pending: false, billId: 'f1' },
        { id: 't2', description: 'RAW', pending: true },
      ],
    });
  });

  it.each([
    ['sem id', { id: undefined }],
    ['valor em texto', { amount: '10,50' }],
    ['valor nulo', { amount: null }],
    ['data inválida', { date: 'ontem' }],
    ['status novo', { status: 'MAYBE' }],
  ])('recusa a página inteira com lançamento %s', (_name, extra) => {
    expect(parseTransactions({ results: [entry('t1'), entry('t2', extra)], next: null })).toBeNull();
  });

  it('recusa continuação sem cursor, para não ler só a metade', () => {
    expect(parseTransactions({ results: [], next: '?accountId=x' })).toBeNull();
  });

  it('usa o valor em reais da compra em outra moeda e conta a que não tem', () => {
    const page = parseTransactions({
      results: [
        entry('t1', { currencyCode: 'USD', amount: 10, amountInAccountCurrency: 55.4 }),
        entry('t2', { currencyCode: 'USD', amount: 10 }),
        entry('t3', { currencyCode: 'USD', amount: -10, amountInAccountCurrency: 55.4 }),
      ],
      next: null,
    });
    expect(page?.entries.map(item => item.amount)).toEqual([55.4, -55.4]);
    expect(page?.foreign).toBe(1);
  });

  it('separa a fatura sem vencimento ou total', () => {
    expect(
      parseBills({
        page: 1,
        totalPages: 1,
        results: [
          { id: 'f1', dueDate: '2026-12-10T00:00:00.000Z', totalAmount: 500, payments: [{ paymentDate: '2026-12-09', amount: 500 }] },
          { id: 'f2', dueDate: null, totalAmount: 1 },
        ],
      }),
    ).toEqual({
      bills: [{ id: 'f1', dueDate: '2026-12-10', total: 500, payments: [{ id: 'f1:0', date: '2026-12-09', amount: 500 }] }],
      incomplete: 1,
      totalPages: 1,
    });
  });

  it.each([
    [{ status: 'UPDATED' }, null, true],
    [{ status: 'UPDATED', consentExpiresAt: '2027-01-05T00:00:00Z' }, 'expiring', true],
    [{ status: 'UPDATED', consentExpiresAt: '2026-12-01T00:00:00Z' }, 'expired', false],
    [{ status: 'LOGIN_ERROR', error: { code: 'USER_AUTHORIZATION_EXPIRED' } }, 'expired', false],
    [{ status: 'OUTDATED' }, 'not-updated', false],
    [{ status: 'UPDATING' }, 'not-updated', false],
  ])('conexão %j', (item, problem, upToDate) => {
    expect(parseConnection({ position: 1, item, accounts: [] }, NOW)).toMatchObject({ problem, upToDate });
  });

  it('oferece só contas e cartões, com o dia do vencimento quando vem', () => {
    const connection = parseConnection(
      {
        position: 1,
        item: { status: 'UPDATED', connector: { name: 'Banco Exemplo' } },
        accounts: [
          { id: 'c1', type: 'CREDIT', name: 'Cartão', number: '1234', creditData: { balanceDueDate: '2026-12-17T00:00:00.000Z', balanceCloseDate: null } },
          { id: 'b1', type: 'BANK', number: null, creditData: null },
          { id: 'x1', type: 'LOAN' },
        ],
      },
      NOW,
    );
    expect(connection?.accounts).toMatchObject([
      { id: 'c1', kind: 'card', lastDigits: '1234', dueDay: 17, closingDay: null },
      { id: 'b1', kind: 'bank', name: 'Banco Exemplo', lastDigits: null },
    ]);
  });
});

describe('o que ajuda a não perguntar', () => {
  it('lê o código do banco, o outro nome e o fechamento, e ignora o que vier errado', () => {
    const connection = parseConnection(
      {
        position: 1,
        item: { status: 'UPDATED', connector: { name: 'MeuPluggy' } },
        accounts: [
          { id: 'b1', type: 'BANK', name: 'Conta', marketingName: 'Conta Simples', bankCode: '260' },
          { id: 'c1', type: 'CREDIT', name: 'Gold', bankCode: 'abc', creditData: { balanceCloseDate: '2026-12-03' } },
        ],
      },
      NOW,
    );
    expect(connection?.accounts).toMatchObject([
      { name: 'Conta Simples', altName: 'Conta', bankCode: '260' },
      { name: 'Gold', closingDay: 3 },
    ]);
    expect(connection?.accounts[1].bankCode).toBeUndefined();
  });

  it('lê o número da parcela dos dados do cartão', () => {
    const tx = (id: string, creditCardMetadata: unknown) => ({ id, date: '2026-12-01', amount: 1, status: 'POSTED', creditCardMetadata });
    const page = parseTransactions({
      results: [
        tx('a', { installmentNumber: 3, totalInstallments: 10, billId: 'f' }),
        tx('b', { installmentNumber: 1, totalInstallments: 1 }),
        tx('c', { installmentNumber: 'x', totalInstallments: 2 }),
      ],
    });
    expect(page?.entries.map(entry => entry.installment)).toEqual([{ number: 3, total: 10 }, undefined, undefined]);
    expect(page?.entries[0].billId).toBe('f');
  });
});

describe('pedidos à função', () => {
  it('manda o token e não usa cache', async () => {
    const { session, fetchImpl } = sessionWith(() => [200, { configured: true, consented: false }]);
    expect(await fetchBankStatus(session)).toEqual({ configured: true, consented: false });
    expect(fetchImpl).toHaveBeenCalledWith('/api/bank', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: '{"action":"status"}',
      cache: 'no-store',
    });
  });

  it.each([
    [403, { error: 'not-owner' }, 'not-owner'],
    [503, { error: 'secret-expired' }, 'secret-expired'],
    [429, { error: 'rate-limited' }, 'rate-limited'],
    [404, '<html>', 'not-configured'],
    [200, '<html>', 'not-configured'],
    [500, { error: 'toString' }, 'unavailable'],
  ])('status %i com %j vira %s', async (status, body, code) => {
    await expect(fetchBankStatus(sessionWith(() => [status, body]).session)).rejects.toMatchObject({ code });
  });

  it('sem sessão nem chama; sem rede, diz que é a conexão', async () => {
    const { session, fetchImpl } = sessionWith(() => [200, {}]);
    await expect(fetchBankStatus({ ...session, getAccessToken: async () => null })).rejects.toMatchObject({ code: 'unauthorized' });
    expect(fetchImpl).not.toHaveBeenCalled();
    const offline = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(fetchBankStatus({ ...session, fetch: offline })).rejects.toMatchObject({ code: 'network' });
  });

  it('separa a conexão que falhou', async () => {
    const { session } = sessionWith(() => [
      200,
      { connections: [{ position: 1, error: 'not-found' }, { position: 2, item: { status: 'UPDATED' }, accounts: [] }, { position: 3, item: {}, accounts: null }] },
    ]);
    const result = await fetchConnections(session, NOW);
    expect(result.connections.map(item => item.position)).toEqual([2]);
    expect(result.failures.map(item => item.position)).toEqual([1, 3]);
  });
});

describe('leitura de uma conta', () => {
  it('segue o cursor até o fim e junta as páginas de faturas', async () => {
    const { session, requests } = sessionWith(request => {
      if (request.action === 'bills') {
        return [200, { totalPages: 2, results: [{ id: `f${request.page}`, dueDate: '2026-12-10', totalAmount: 1 }] }];
      }
      const after = request.action === 'transactions' ? request.after : undefined;
      return [200, after ? { results: [entry('t2')], next: null } : { results: [entry('t1')], next: '?after=a%2Bb' }];
    });
    const { reading, billsProblem } = await readAccount(session, { id: 'c1', kind: 'card' }, FRESH, '2026-11-01', NOW);
    expect(reading.entries.map(item => item.id)).toEqual(['t1', 't2']);
    expect(reading.bills.map(item => item.id)).toEqual(['f1', 'f2']);
    expect(reading).toMatchObject({ dataUntil: '2026-12-15T09:00:00.000Z', billsFailed: false, upToDate: true });
    expect(billsProblem).toBeNull();
    expect(requests[1]).toEqual({ action: 'transactions', accountId: 'c1', from: '2026-11-01', after: 'a+b' });
  });

  it('para no cursor repetido em vez de ficar em volta', async () => {
    const { session, requests } = sessionWith(() => [200, { results: [entry('t1')], next: '?after=x' }]);
    await expect(readAccount(session, { id: 'b1', kind: 'bank' }, FRESH, '2026-11-01', NOW)).rejects.toMatchObject({
      code: 'invalid-response',
    });
    expect(requests).toHaveLength(2);
  });

  it.each([
    [404, { error: 'not-found' }, 'absent', false],
    [502, { error: 'unavailable' }, 'failed', true],
    [200, { results: 'x' }, 'failed', true],
  ])('faturas com %i não derrubam a conta', async (status, body, problem, billsFailed) => {
    const { session } = sessionWith(request =>
      request.action === 'bills' ? [status, body] : [200, { results: [entry('t1')], next: null }],
    );
    const result = await readAccount(session, { id: 'c1', kind: 'card' }, FRESH, '2026-11-01', NOW);
    expect(result.billsProblem).toBe(problem);
    expect(result.reading).toMatchObject({ billsFailed, bills: [], entries: [{ id: 't1' }] });
  });

  const job = (id: string) => ({
    account: { id, kind: 'bank' as const, institution: 'B', name: id, lastDigits: null, dueDay: null, closingDay: null },
    connection: { ...FRESH, position: 1, institution: 'B', consentExpiresAt: null, problem: null, accounts: [] },
    from: '2026-11-01',
  });
  const failing = (id: string, status: number, error: string) =>
    sessionWith(request =>
      request.action === 'transactions' && request.accountId === id
        ? [status, { error }]
        : [200, { results: [entry('t1')], next: null }],
    ).session;

  it('uma conta que falha não impede as outras', async () => {
    const result = await readAccounts(failing('b2', 404, 'not-found'), [job('b1'), job('b2'), job('b3')]);
    expect(result.readings.map(item => item.accountId)).toEqual(['b1', 'b3']);
    expect(result.failures.map(item => item.account.id)).toEqual(['b2']);
  });

  it('no limite de pedidos, guarda o que leu e diz o que faltou', async () => {
    const result = await readAccounts(failing('b2', 429, 'rate-limited'), [job('b1'), job('b2'), job('b3')]);
    expect(result.readings.map(item => item.accountId)).toEqual(['b1']);
    expect(result.failures.map(item => item.account.id)).toEqual(['b2', 'b3']);
  });

  it('com o segredo vencido, para tudo', async () => {
    await expect(readAccounts(failing('b2', 503, 'secret-expired'), [job('b1'), job('b2')])).rejects.toMatchObject({
      code: 'secret-expired',
    });
  });
});
