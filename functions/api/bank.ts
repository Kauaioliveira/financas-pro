/**
 * Cloudflare Pages Function: POST /api/bank. Reads the accounts and cards of the site owner
 * at Pluggy (Open Finance) for the bank sync. Guide: docs/deploy/cloudflare.md.
 *
 * Order matters: nothing is asked to Pluggy before the Supabase access token is verified,
 * the user is the owner and the feature is turned on. The secrets never leave this file, the
 * path of each call comes from a closed list, and what comes back is passed on without being
 * stored or logged. Errors answered to the browser carry only a code.
 */
import { z } from 'zod';
import {
  MAX_BANK_BODY_BYTES,
  MAX_BILL_PAGES,
  MAX_CONNECTIONS,
  MAX_CURSOR_LENGTH,
  PROVIDER_ID,
} from '../../src/lib/bank/contract';
import type { BankErrorCode, BankStatus, RawConnection } from '../../src/lib/bank/contract';
import type { CloudEnv } from '../../src/lib/cloud/env';
import {
  JSON_HEADERS,
  fetchSessionUser,
  readBearerToken,
  readConfig,
  readJsonBody,
  reply,
} from '../../src/lib/cloud/functionRequest';
import { LEGAL_VERSION } from '../../src/lib/legal/documents';

const PLUGGY_URL = 'https://api.pluggy.ai';
const PLUGGY_TIMEOUT_MS = 30_000;

export interface Env extends CloudEnv {
  /** Secrets. Set them only in the Cloudflare dashboard, never with the VITE_ prefix. */
  PLUGGY_CLIENT_ID?: string;
  PLUGGY_CLIENT_SECRET?: string;
  /** Ids of the connections, separated by commas. */
  PLUGGY_ITEM_IDS?: string;
  /** Supabase id of the only user who may use this function. */
  BANK_OWNER_USER_ID?: string;
}

export interface Dependencies {
  fetch: typeof fetch;
}

const defaultDependencies: Dependencies = {
  // Wrapped: the Workers runtime refuses a detached fetch ("Illegal invocation").
  fetch: (input, init) => fetch(input, init),
};

const accountId = z.string().regex(PROVIDER_ID);

const requestSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('status') }),
  z.strictObject({ action: z.literal('connections') }),
  z.strictObject({
    action: z.literal('transactions'),
    accountId,
    from: z.iso.date(),
    // Opaque to us: printable text that only ever goes through URLSearchParams.
    after: z.string().regex(/^[\x20-\x7e]+$/).max(MAX_CURSOR_LENGTH).optional(),
  }),
  z.strictObject({ action: z.literal('bills'), accountId, page: z.int().min(1).max(MAX_BILL_PAGES).optional() }),
]);

const ERROR_STATUS: Record<BankErrorCode, number> = {
  unauthorized: 401,
  'not-owner': 403,
  'consent-required': 403,
  'invalid-request': 400,
  'too-large': 413,
  'method-not-allowed': 405,
  'not-configured': 503,
  'secret-expired': 503,
  'credentials-refused': 503,
  'not-found': 404,
  'rate-limited': 429,
  unavailable: 502,
};

function fail(error: BankErrorCode): Response {
  return reply(ERROR_STATUS[error], { error }, error === 'rate-limited' ? { 'retry-after': '60' } : {});
}

interface PluggyConfig {
  clientId: string;
  clientSecret: string;
  itemIds: string[];
}

/** Null when something is missing or malformed, including too many connections. */
function readPluggyConfig(env: Env): PluggyConfig | null {
  const clientId = env.PLUGGY_CLIENT_ID?.trim();
  const clientSecret = env.PLUGGY_CLIENT_SECRET?.trim();
  const itemIds = [...new Set((env.PLUGGY_ITEM_IDS ?? '').split(',').map(id => id.trim()).filter(Boolean))];
  if (!clientId || !clientSecret) return null;
  if (itemIds.length === 0 || itemIds.length > MAX_CONNECTIONS || !itemIds.every(id => PROVIDER_ID.test(id))) return null;
  return { clientId, clientSecret, itemIds };
}

function isOwner(userId: string, env: Env): boolean {
  const owner = env.BANK_OWNER_USER_ID?.trim().toLowerCase();
  return Boolean(owner) && userId.toLowerCase() === owner;
}

/** Carries only the code to answer. */
class PluggyFailure extends Error {
  readonly code: BankErrorCode;
  constructor(code: BankErrorCode) {
    super(code);
    this.code = code;
  }
}

async function callPluggy(deps: Dependencies, url: string, init: RequestInit): Promise<Response> {
  let response: Response;
  try {
    // A redirect would carry the key elsewhere: with "manual" it is just an answer that is not ok.
    response = await deps.fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(PLUGGY_TIMEOUT_MS) });
  } catch {
    console.error('bank: sem resposta da Pluggy');
    throw new PluggyFailure('unavailable');
  }
  if (!response.ok) console.error(`bank: a Pluggy respondeu ${response.status}`);
  return response;
}

async function authenticate(deps: Dependencies, config: PluggyConfig): Promise<string> {
  const response = await callPluggy(deps, `${PLUGGY_URL}/auth`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ clientId: config.clientId, clientSecret: config.clientSecret }),
  });
  const body = (await response.json().catch(() => null)) as { apiKey?: unknown; codeDescription?: unknown } | null;
  if (response.ok && typeof body?.apiKey === 'string' && body.apiKey) return body.apiKey;
  if (response.status === 429) throw new PluggyFailure('rate-limited');
  if (response.status === 401 && body?.codeDescription === 'CLIENT_SECRET_EXPIRED') throw new PluggyFailure('secret-expired');
  if ([400, 401, 403].includes(response.status)) throw new PluggyFailure('credentials-refused');
  throw new PluggyFailure('unavailable');
}

/** The only paths this function reaches. */
type PluggyPath = `/items/${string}` | '/accounts' | '/v2/transactions' | '/bills';

async function get(
  deps: Dependencies,
  apiKey: string,
  path: PluggyPath,
  query: Record<string, string> = {},
): Promise<Response> {
  const search = new URLSearchParams(query).toString();
  const response = await callPluggy(deps, `${PLUGGY_URL}${path}${search ? `?${search}` : ''}`, {
    headers: { 'x-api-key': apiKey, accept: 'application/json' },
  });
  if (response.ok) return response;
  if (response.status === 429) throw new PluggyFailure('rate-limited');
  if ([400, 403, 404].includes(response.status)) throw new PluggyFailure('not-found');
  throw new PluggyFailure('unavailable');
}

/** Passed on as it came: parsing hundreds of transactions would not fit in the CPU limit. */
function passOn(response: Response): Response {
  return new Response(response.body, { status: 200, headers: JSON_HEADERS });
}

const ITEM_FIELDS = ['id', 'status', 'executionStatus', 'lastUpdatedAt', 'consentExpiresAt'];
const ACCOUNT_FIELDS = ['id', 'type', 'subtype', 'name', 'marketingName', 'number', 'creditData'];

/** Small answers go without what the app does not use (balances, tax number, owner name). */
function pick(value: unknown, fields: string[]): Record<string, unknown> {
  const record = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>;
  return Object.fromEntries(fields.filter(field => field in record).map(field => [field, record[field]]));
}

/**
 * Code of the bank (COMPE), the first part of "<compe>/<agency>/<account>". Only these three
 * digits leave here: agency and account numbers do not.
 */
function compeCode(bankData: unknown): string | null {
  const { transferNumber } = pick(bankData, ['transferNumber']);
  return (typeof transferNumber === 'string' ? /^\s*(\d{3})\//.exec(transferNumber)?.[1] : null) ?? null;
}

/** The app shows only the end of the number; the rest of it does not need to leave here. */
function lastFour(value: unknown): string | null {
  return typeof value === 'string' ? value.replace(/\D/g, '').slice(-4) || null : null;
}

async function readConnection(
  deps: Dependencies,
  apiKey: string,
  itemId: string,
  position: number,
): Promise<RawConnection> {
  try {
    const [item, accounts] = await Promise.all([
      get(deps, apiKey, `/items/${encodeURIComponent(itemId)}`).then(response => response.json()),
      get(deps, apiKey, '/accounts', { itemId }).then(response => response.json()),
    ]);
    const { connector, error } = item as { connector?: unknown; error?: unknown };
    const list = (accounts as { results?: unknown }).results;
    return {
      position,
      item: { ...pick(item, ITEM_FIELDS), connector: pick(connector, ['name']), error: pick(error, ['code']) },
      accounts: Array.isArray(list)
        ? list.map(account => {
            const picked = pick(account, ACCOUNT_FIELDS);
            const bankCode = compeCode(pick(account, ['bankData']).bankData);
            return {
              ...picked,
              ...(bankCode ? { bankCode } : {}),
              number: lastFour(picked.number),
              creditData: pick(picked.creditData, ['balanceCloseDate', 'balanceDueDate']),
            };
          })
        : null,
    };
  } catch (error) {
    return { position, error: error instanceof PluggyFailure ? error.code : 'unavailable' };
  }
}

export async function handleBank(
  request: Request,
  env: Env,
  deps: Dependencies = defaultDependencies,
): Promise<Response> {
  const token = readBearerToken(request);
  if (!token) return fail('unauthorized');

  const cloud = readConfig(env);
  if (!cloud) {
    console.error('bank: faltam VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY válidas');
    return fail('not-configured');
  }
  const session = await fetchSessionUser(token, cloud, deps.fetch, 'bank');
  if ('error' in session) return fail(session.error);
  if (!isOwner(session.user.id, env)) return fail('not-owner');

  // Read before the other checks only because "status" skips them; a bad body is answered last.
  const read = await readJsonBody(request, MAX_BANK_BODY_BYTES);
  const input = 'body' in read ? requestSchema.safeParse(read.body) : null;
  const consented = session.user.user_metadata?.bank_consent_version === LEGAL_VERSION;
  const pluggy = readPluggyConfig(env);

  if (input?.success && input.data.action === 'status') {
    return reply(200, { configured: pluggy !== null, consented } satisfies BankStatus);
  }
  if (!consented) return fail('consent-required');
  if (!pluggy) {
    console.error('bank: as variáveis da Pluggy faltam ou estão fora do formato');
    return fail('not-configured');
  }
  if ('error' in read) return fail(read.error);
  if (!input?.success) return fail('invalid-request');

  try {
    const apiKey = await authenticate(deps, pluggy);
    const data = input.data;
    switch (data.action) {
      case 'transactions':
        return passOn(
          await get(deps, apiKey, '/v2/transactions', {
            accountId: data.accountId,
            dateFrom: data.from,
            ...(data.after === undefined ? {} : { after: data.after }),
          }),
        );
      case 'bills':
        return passOn(
          await get(deps, apiKey, '/bills', { accountId: data.accountId, page: String(data.page ?? 1) }),
        );
      default: {
        const connections = await Promise.all(
          pluggy.itemIds.map((itemId, index) => readConnection(deps, apiKey, itemId, index + 1)),
        );
        return reply(200, { connections });
      }
    }
  } catch (error) {
    return fail(error instanceof PluggyFailure ? error.code : 'unavailable');
  }
}

interface Context {
  request: Request;
  env: Env;
}

export const onRequestPost = ({ request, env }: Context): Promise<Response> => handleBank(request, env);

/** Other methods would otherwise fall through to the single-page app. */
export const onRequest = (): Response => reply(405, { error: 'method-not-allowed' }, { allow: 'POST' });
