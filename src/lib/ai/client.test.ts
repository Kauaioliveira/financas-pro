import { describe, expect, it, vi } from 'vitest';
import { requestSuggestions } from './client';

const REQUEST = { items: [{ id: '1', text: 'LOJA XPTO' }], categories: ['Mercado'] };
const respond = (status: number, body: unknown) =>
  vi.fn(async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }));
const as = (mock: ReturnType<typeof respond>) => mock as unknown as typeof fetch;

describe('requestSuggestions', () => {
  it('envia o pedido com o token, sem cache, e devolve as sugestões', async () => {
    const fetchImpl = respond(200, { suggestions: [{ id: '1', category: 'Mercado', type: 'nao_sei' }, { id: '7', category: 'Mercado', type: 'debito' }] });
    expect(await requestSuggestions(REQUEST, 'tok', as(fetchImpl))).toEqual([
      { id: '1', category: 'Mercado', type: 'nao_sei' },
    ]);
    expect(fetchImpl).toHaveBeenCalledWith('/api/categorize', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tok' },
      body: JSON.stringify(REQUEST),
      cache: 'no-store',
    });
  });

  it.each([
    [401, { error: 'unauthorized' }, 'unauthorized'],
    [403, { error: 'consent-required' }, 'consent-required'],
    [429, { error: 'rate-limited' }, 'rate-limited'],
    [404, '<html>', 'not-configured'],
    [405, '', 'not-configured'],
    [500, 'erro', 'unavailable'],
    [500, { error: 'toString' }, 'unavailable'],
  ])('status %s vira um erro com mensagem', async (status, body, code) => {
    await expect(requestSuggestions(REQUEST, 'tok', as(respond(status, body)))).rejects.toMatchObject({
      name: 'AiError',
      code,
    });
  });

  it.each([
    ['a página do app no lugar da função', '<!doctype html>'],
    ['categoria que não foi enviada', { suggestions: [{ id: '1', category: 'Outra', type: 'debito' }] }],
  ])('recusa %s', async (_name, body) => {
    await expect(requestSuggestions(REQUEST, 'tok', as(respond(200, body)))).rejects.toMatchObject({
      code: 'unavailable',
    });
  });

  it('sem rede, diz que é a conexão', async () => {
    const offline = async () => {
      throw new TypeError('Failed to fetch');
    };
    await expect(requestSuggestions(REQUEST, 'tok', offline)).rejects.toThrow(/sem conexão/i);
  });
});
