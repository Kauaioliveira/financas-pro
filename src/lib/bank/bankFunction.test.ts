/**
 * Tests of functions/api/bank.ts. No real call is made: Supabase and Pluggy are simulated.
 * (The test lives here because every file under functions/ is treated as a route.)
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleBank, onRequest } from '../../../functions/api/bank';
import type { Dependencies, Env } from '../../../functions/api/bank';
import { LEGAL_VERSION } from '../legal/documents';
import { MAX_BANK_BODY_BYTES, MAX_CURSOR_LENGTH } from './contract';

const OWNER = '0f0f0f0f-0000-4000-8000-000000000001';
const ITEM_A = '11111111-1111-4111-8111-111111111111';
const ITEM_B = '22222222-2222-4222-8222-222222222222';
const ACCOUNT = '33333333-3333-4333-8333-333333333333';
const PLUGGY_SECRET = 'segredo-de-teste';
const API_KEY = 'chave-de-sessao-de-teste';
const PRIVATE_TEXT = 'LOJA MUITO PARTICULAR';

const ENV: Env = {
  VITE_SUPABASE_URL: 'https://projeto.supabase.co',
  VITE_SUPABASE_ANON_KEY: 'sb_publishable_teste',
  PLUGGY_CLIENT_ID: 'cliente-de-teste',
  PLUGGY_CLIENT_SECRET: PLUGGY_SECRET,
  PLUGGY_ITEM_IDS: ` ${ITEM_A} , ${ITEM_B},`,
  BANK_OWNER_USER_ID: OWNER,
};
const USER = { id: OWNER, user_metadata: { bank_consent_version: LEGAL_VERSION } };

type Route = (url: URL) => Response | Promise<Response>;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

function setup({ user = USER as unknown, userStatus = 200, routes = {} as Record<string, Route> } = {}) {
  const pluggy: Array<{ url: URL; init: RequestInit }> = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.host === 'projeto.supabase.co') return json(user, userStatus);
    pluggy.push({ url, init });
    const route = routes[url.pathname] ?? (url.pathname === '/auth' ? () => json({ apiKey: API_KEY }) : undefined);
    return route ? route(url) : json({ message: 'não existe' }, 404);
  });
  return { deps: { fetch: fetchImpl as unknown as typeof fetch } satisfies Dependencies, pluggy, fetchImpl };
}

function post(body: unknown, headers: Record<string, string> = { authorization: 'Bearer token-bom' }): Request {
  return new Request('https://app.test/api/bank', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function call(request: Request, deps: Dependencies, env: Env = ENV) {
  const response = await handleBank(request, env, deps);
  const text = await response.text();
  expect(response.headers.get('cache-control')).toBe('no-store');
  // Whatever happens, the browser never sees the credentials nor the ids of the connections.
  for (const secret of [PLUGGY_SECRET, API_KEY, 'cliente-de-teste']) expect(text).not.toContain(secret);
  return { status: response.status, body: JSON.parse(text) as Record<string, unknown>, headers: response.headers };
}

const CONNECTIONS = { action: 'connections' };
const TRANSACTIONS = { action: 'transactions', accountId: ACCOUNT, from: '2026-11-01' };

let logged: string[];
beforeEach(() => {
  logged = [];
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void logged.push(args.join(' ')));
  }
});
afterEach(() => {
  for (const secret of [PLUGGY_SECRET, API_KEY, 'token-bom', PRIVATE_TEXT, OWNER, ITEM_A, ACCOUNT, 'cliente-de-teste']) {
    expect(logged.join('\n')).not.toContain(secret);
  }
  vi.restoreAllMocks();
});

describe('quem pode usar, antes de qualquer chamada à Pluggy', () => {
  it.each([
    ['sem cabeçalho', {}],
    ['cabeçalho sem Bearer', { authorization: 'token-bom' }],
  ])('401 %s, sem nem consultar o Supabase', async (_name, headers) => {
    const { deps, fetchImpl } = setup();
    expect(await call(post(CONNECTIONS, headers as Record<string, string>), deps)).toMatchObject({
      status: 401,
      body: { error: 'unauthorized' },
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each([
    ['token recusado', { userStatus: 401 }, 401, 'unauthorized'],
    ['usuário anônimo', { user: { ...USER, is_anonymous: true } }, 401, 'unauthorized'],
    ['Supabase fora do ar', { userStatus: 500 }, 502, 'unavailable'],
    ['outra pessoa, mesmo com aceite', { user: { ...USER, id: 'outra-pessoa' } }, 403, 'not-owner'],
    ['dono sem aceite', { user: { id: OWNER, user_metadata: {} } }, 403, 'consent-required'],
    ['aceite de uma versão velha', { user: { id: OWNER, user_metadata: { bank_consent_version: '2020-01-01' } } }, 403, 'consent-required'],
    ['só o aceite da IA', { user: { id: OWNER, user_metadata: { ai_consent_version: LEGAL_VERSION } } }, 403, 'consent-required'],
  ])('%s', async (_name, options, status, error) => {
    const { deps, pluggy } = setup(options);
    expect(await call(post(CONNECTIONS), deps)).toMatchObject({ status, body: { error } });
    expect(pluggy).toHaveLength(0);
  });

  it.each([undefined, '', '   '])('sem BANK_OWNER_USER_ID (%j) ninguém é dono', async owner => {
    const { deps, pluggy } = setup({ user: { ...USER, id: ' ' } });
    expect(await call(post(CONNECTIONS), deps, { ...ENV, BANK_OWNER_USER_ID: owner })).toMatchObject({
      status: 403,
      body: { error: 'not-owner' },
    });
    expect(pluggy).toHaveLength(0);
  });

  it('a ordem das recusas: token, Supabase, dono, aceite, segredos, corpo', async () => {
    const wrongBody = 'isto não é json';
    const other = { ...USER, id: 'outra' };
    const noConsent = { id: OWNER, user_metadata: {} };
    const nothing: Env = {};
    const noPluggy: Env = { ...ENV, PLUGGY_CLIENT_SECRET: '' };
    const error = async (request: Request, user: unknown, env: Env) =>
      (await call(request, setup({ user }).deps, env)).body.error;

    expect(await error(post(wrongBody, {}), other, nothing)).toBe('unauthorized');
    expect(await error(post(wrongBody), other, nothing)).toBe('not-configured');
    expect(await error(post(wrongBody), other, noPluggy)).toBe('not-owner');
    expect(await error(post(wrongBody), noConsent, noPluggy)).toBe('consent-required');
    expect(await error(post(wrongBody), USER, noPluggy)).toBe('not-configured');
    expect(await error(post(wrongBody), USER, ENV)).toBe('invalid-request');
  });

  it.each([
    ['sem id do cliente', { PLUGGY_CLIENT_ID: '' }],
    ['sem segredo', { PLUGGY_CLIENT_SECRET: undefined }],
    ['sem conexões', { PLUGGY_ITEM_IDS: ' , ' }],
    ['id de conexão inválido', { PLUGGY_ITEM_IDS: `${ITEM_A},../auth` }],
    ['mais de 5 conexões', { PLUGGY_ITEM_IDS: Array.from({ length: 6 }, (_, i) => ITEM_A.replace(/^1/, `${i}`)).join(',') }],
  ])('503 %s', async (_name, env) => {
    const { deps, pluggy } = setup();
    expect(await call(post(CONNECTIONS), deps, { ...ENV, ...env })).toMatchObject({
      status: 503,
      body: { error: 'not-configured' },
    });
    expect(pluggy).toHaveLength(0);
  });

  it.each([
    ['ação desconhecida', { action: 'items' }],
    ['campo a mais', { ...TRANSACTIONS, path: '/items' }],
    ['conta que é um caminho', { ...TRANSACTIONS, accountId: '../items' }],
    ['conta que é uma URL', { ...TRANSACTIONS, accountId: 'https://exemplo.com' }],
    ['data que não existe', { ...TRANSACTIONS, from: '2026-02-30' }],
    ['data com outra coisa', { ...TRANSACTIONS, from: '2026-02-01&x=1' }],
    ['cursor com quebra de linha', { ...TRANSACTIONS, after: 'a\r\nb' }],
    ['cursor enorme', { ...TRANSACTIONS, after: 'a'.repeat(MAX_CURSOR_LENGTH + 1) }],
    ['página zero', { action: 'bills', accountId: ACCOUNT, page: 0 }],
  ])('400 %s', async (_name, body) => {
    const { deps, pluggy } = setup();
    expect(await call(post(body), deps)).toMatchObject({ status: 400, body: { error: 'invalid-request' } });
    expect(pluggy).toHaveLength(0);
  });

  it('413 corpo grande e 405 outros métodos', async () => {
    const { deps, pluggy } = setup();
    expect((await call(post({ action: 'x'.repeat(MAX_BANK_BODY_BYTES) }), deps)).status).toBe(413);
    expect(pluggy).toHaveLength(0);
    expect(onRequest().status).toBe(405);
    expect(onRequest().headers.get('allow')).toBe('POST');
  });
});

describe('status', () => {
  it.each([
    [{}, USER, { configured: true, consented: true }],
    [{}, { id: OWNER, user_metadata: {} }, { configured: true, consented: false }],
    [{ PLUGGY_ITEM_IDS: 'x' }, USER, { configured: false, consented: true }],
  ])('diz se está configurado e se o aceite vale, sem chamar a Pluggy', async (env, user, expected) => {
    const { deps, pluggy } = setup({ user });
    expect(await call(post({ action: 'status' }), deps, { ...ENV, ...env })).toMatchObject({ status: 200, body: expected });
    expect(pluggy).toHaveLength(0);
  });

  it('recusa quem não é o dono', async () => {
    const { deps } = setup({ user: { ...USER, id: 'outra' } });
    expect((await call(post({ action: 'status' }), deps)).body).toEqual({ error: 'not-owner' });
  });
});

describe('connections', () => {
  const item = {
    id: ITEM_A,
    status: 'UPDATED',
    lastUpdatedAt: '2026-12-15T09:00:00.000Z',
    connector: { name: 'Banco Exemplo', credentials: ['x'] },
    clientUserId: 'algo interno',
  };
  const account = {
    id: ACCOUNT,
    type: 'BANK',
    number: '0001/12345-6',
    balance: 9999.99,
    owner: PRIVATE_TEXT,
    taxNumber: '000.000.000-00',
  };

  it('entra com a chave e devolve só o que o app usa', async () => {
    const { deps, pluggy } = setup({
      routes: {
        [`/items/${ITEM_A}`]: () => json(item),
        [`/items/${ITEM_B}`]: () => json({ ...item, id: ITEM_B }),
        '/accounts': () => json({ results: [account] }),
      },
    });
    const result = await call(post(CONNECTIONS), deps);
    expect(result.status).toBe(200);
    const text = JSON.stringify(result.body);
    for (const hidden of ['9999.99', PRIVATE_TEXT, '000.000', '12345', 'interno', 'credentials']) {
      expect(text).not.toContain(hidden);
    }
    expect(result.body.connections).toMatchObject([
      { position: 1, item: { status: 'UPDATED', connector: { name: 'Banco Exemplo' } }, accounts: [{ id: ACCOUNT, number: '3456' }] },
      { position: 2 },
    ]);

    const [auth, ...rest] = pluggy;
    expect(auth.url.href).toBe('https://api.pluggy.ai/auth');
    expect(JSON.parse(String(auth.init.body))).toEqual({ clientId: 'cliente-de-teste', clientSecret: PLUGGY_SECRET });
    expect(rest.map(({ url }) => url.href).sort()).toEqual([
      `https://api.pluggy.ai/accounts?itemId=${ITEM_A}`,
      `https://api.pluggy.ai/accounts?itemId=${ITEM_B}`,
      `https://api.pluggy.ai/items/${ITEM_A}`,
      `https://api.pluggy.ai/items/${ITEM_B}`,
    ]);
    for (const { init } of rest) {
      expect(init.headers).toMatchObject({ 'x-api-key': API_KEY });
      expect(init.redirect).toBe('manual');
    }
  });

  it('uma conexão com erro não derruba a outra', async () => {
    const { deps } = setup({
      routes: { [`/items/${ITEM_B}`]: () => json({ ...item, id: ITEM_B }), '/accounts': () => json({ results: [] }) },
    });
    const { status, body } = await call(post(CONNECTIONS), deps);
    expect(status).toBe(200);
    expect(body.connections).toMatchObject([{ position: 1, error: 'not-found' }, { position: 2, accounts: [] }]);
  });

  it('do número de transferência, só o código do banco sai; agência e conta não', async () => {
    const { deps } = setup({
      routes: {
        [`/items/${ITEM_A}`]: () => json(item),
        '/accounts': () =>
          json({
            results: [
              { ...account, bankData: { transferNumber: '260/0001/987654-3', closingBalance: 12.34 } },
              { ...account, bankData: { transferNumber: '0001/987654-3' } },
              { ...account, bankData: null },
            ],
          }),
      },
    });
    const { body } = await call(post(CONNECTIONS), deps, { ...ENV, PLUGGY_ITEM_IDS: ITEM_A });
    const text = JSON.stringify(body);
    for (const hidden of ['987654', 'bankData', 'transferNumber', '12.34']) expect(text).not.toContain(hidden);
    const [connection] = body.connections as Array<{ accounts: Array<{ bankCode?: string }> }>;
    expect(connection.accounts.map(item => item.bankCode)).toEqual(['260', undefined, undefined]);
  });
});

describe('transactions e bills', () => {
  it('monta a URL com o cursor escapado e repassa o corpo como veio', async () => {
    const raw = `{"results":[{"id":"t1","description":"${PRIVATE_TEXT}"}],   "next":null}`;
    const { deps, pluggy } = setup({ routes: { '/v2/transactions': () => new Response(raw) } });
    const after = 'a+b/c=&accountId=outra#x y%20';
    const response = await handleBank(post({ ...TRANSACTIONS, after }), ENV, deps);
    expect(await response.text()).toBe(raw);
    expect(response.headers.get('content-type')).toContain('application/json');

    const { url } = pluggy[1];
    expect(url.pathname).toBe('/v2/transactions');
    expect([...url.searchParams]).toEqual([
      ['accountId', ACCOUNT],
      ['dateFrom', '2026-11-01'],
      ['after', after],
    ]);
  });

  it('pede a página das faturas', async () => {
    const { deps, pluggy } = setup({ routes: { '/bills': () => json({ results: [] }) } });
    await call(post({ action: 'bills', accountId: ACCOUNT, page: 2 }), deps);
    await call(post({ action: 'bills', accountId: ACCOUNT }), deps);
    expect(pluggy.filter(({ url }) => url.pathname === '/bills').map(({ url }) => url.search)).toEqual([
      `?accountId=${ACCOUNT}&page=2`,
      `?accountId=${ACCOUNT}&page=1`,
    ]);
  });
});

describe('erros da Pluggy viram códigos', () => {
  it.each([
    ['segredo vencido', 401, { codeDescription: 'CLIENT_SECRET_EXPIRED' }, 503, 'secret-expired'],
    ['credencial errada', 401, { message: PRIVATE_TEXT }, 503, 'credentials-refused'],
    ['limite', 429, {}, 429, 'rate-limited'],
    ['fora do ar', 500, {}, 502, 'unavailable'],
    ['resposta sem chave', 200, {}, 502, 'unavailable'],
  ])('ao entrar: %s', async (_name, upstream, answer, status, error) => {
    const { deps, pluggy } = setup({ routes: { '/auth': () => json(answer, upstream) } });
    const result = await call(post(TRANSACTIONS), deps);
    expect(result).toMatchObject({ status, body: { error } });
    expect(pluggy).toHaveLength(1);
  });

  it.each([
    [400, 404, 'not-found'],
    [403, 404, 'not-found'],
    [404, 404, 'not-found'],
    [401, 502, 'unavailable'],
    [302, 502, 'unavailable'],
    [429, 429, 'rate-limited'],
    [500, 502, 'unavailable'],
  ])('ao ler: %i', async (upstream, status, error) => {
    const { deps } = setup({ routes: { '/bills': () => json({ message: PRIVATE_TEXT }, upstream) } });
    const result = await call(post({ action: 'bills', accountId: ACCOUNT }), deps);
    expect(result.status).toBe(status);
    expect(result.body).toEqual({ error });
    expect(result.headers.get('retry-after')).toBe(status === 429 ? '60' : null);
  });

  it('502 quando a rede até a Pluggy falha', async () => {
    const { deps } = setup({
      routes: {
        '/v2/transactions': () => {
          throw new TypeError(`fetch failed ${API_KEY}`);
        },
      },
    });
    expect(await call(post(TRANSACTIONS), deps)).toMatchObject({ status: 502, body: { error: 'unavailable' } });
  });
});
