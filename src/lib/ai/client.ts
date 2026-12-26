/** Browser side of POST /api/categorize: sends the chosen texts, checks what comes back. */
import { z } from 'zod';
import { AI_ENDPOINT, SUGGESTED_TYPES, UNKNOWN_CATEGORY } from './contract';
import type { AiErrorCode, CategorizeRequest, Suggestion } from './contract';

export type AiClientErrorCode = AiErrorCode | 'network';

const MESSAGES: Record<AiClientErrorCode, string> = {
  unauthorized: 'Sua sessão na nuvem expirou. Saia e entre de novo.',
  'consent-required': 'O recurso de IA está desligado nesta conta. Ligue de novo para continuar.',
  'invalid-request': 'O app enviou um pedido que o servidor recusou. Atualize o app e tente de novo.',
  'too-large': 'Muitas descrições de uma vez. Marque menos itens e tente de novo.',
  'method-not-allowed': 'O servidor recusou o pedido. Atualize o app e tente de novo.',
  'not-configured': 'A categorização com IA ainda não está configurada neste site.',
  'rate-limited': 'Muitos pedidos em pouco tempo. Aguarde um minuto e tente de novo.',
  unavailable: 'A IA não respondeu como esperado. Nada foi alterado: tente de novo em instantes.',
  network: 'Sem conexão. Verifique a internet e tente de novo.',
};

export class AiError extends Error {
  readonly code: AiClientErrorCode;
  constructor(code: AiClientErrorCode) {
    super(MESSAGES[code]);
    this.name = 'AiError';
    this.code = code;
  }
}

function errorCode(status: number, body: unknown): AiClientErrorCode {
  const code = (body as { error?: unknown } | null)?.error;
  if (typeof code === 'string' && Object.hasOwn(MESSAGES, code)) return code as AiClientErrorCode;
  // A site published without the function answers 404 or the app page itself.
  return status === 404 || status === 405 ? 'not-configured' : 'unavailable';
}

export async function requestSuggestions(
  request: CategorizeRequest,
  accessToken: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<Suggestion[]> {
  let response: Response;
  try {
    response = await fetchImpl(AI_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${accessToken}` },
      body: JSON.stringify(request),
      cache: 'no-store',
    });
  } catch {
    throw new AiError('network');
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new AiError(errorCode(response.status, body));

  const ids = new Set(request.items.map(item => item.id));
  const parsed = z
    .object({
      suggestions: z.array(
        z.object({
          id: z.string(),
          category: z.enum([...request.categories, UNKNOWN_CATEGORY]),
          type: z.enum(SUGGESTED_TYPES),
        }),
      ),
    })
    .safeParse(body);
  if (!parsed.success) throw new AiError('unavailable');
  return parsed.data.suggestions.filter(suggestion => ids.has(suggestion.id));
}
