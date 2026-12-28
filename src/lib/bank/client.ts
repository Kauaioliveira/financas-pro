/** Browser side of POST /api/bank: asks for one account at a time and checks what comes back. */
import { z } from 'zod';
import { BANK_ENDPOINT, MAX_BILL_PAGES } from './contract';
import type { BankErrorCode, BankRequest, BankStatus, RawConnection } from './contract';
import { parseBills, parseConnection, parseTransactions } from './pluggy';
import type { BankAccount, BankConnection } from './pluggy';
import type { AccountReading, BankBillReading, BankEntry } from './sync';

/** 500 per page: far above what a real account has between two syncs. */
const MAX_TRANSACTION_PAGES = 40;

export type BankClientErrorCode = BankErrorCode | 'network' | 'invalid-response';

const MESSAGES: Record<BankClientErrorCode, string> = {
  unauthorized: 'Sua sessão na nuvem expirou. Saia e entre de novo.',
  'not-owner': 'A sincronização com o banco só está liberada para o responsável pelo site.',
  'consent-required': 'A sincronização está desligada nesta conta. Ligue de novo para continuar.',
  'invalid-request': 'O app enviou um pedido que o servidor recusou. Atualize o app e tente de novo.',
  'too-large': 'O app enviou um pedido que o servidor recusou. Atualize o app e tente de novo.',
  'method-not-allowed': 'O servidor recusou o pedido. Atualize o app e tente de novo.',
  'not-configured': 'A sincronização com o banco ainda não está configurada neste site.',
  'secret-expired':
    'O segredo da Pluggy venceu (ele vale 180 dias). Gere outro no painel deles e troque na Cloudflare, como em docs/deploy/cloudflare.md.',
  'credentials-refused':
    'A Pluggy recusou as credenciais do site. Confira as variáveis na Cloudflare, como em docs/deploy/cloudflare.md.',
  'not-found': 'A Pluggy não encontrou essa conta ou conexão. Confira os ids das conexões na Cloudflare.',
  'rate-limited': 'Muitos pedidos em pouco tempo. Aguarde um minuto e sincronize de novo.',
  unavailable: 'A Pluggy não respondeu agora. Tente de novo em alguns minutos.',
  network: 'Sem conexão. Verifique a internet e tente de novo.',
  'invalid-response': 'A Pluggy respondeu em um formato que o app não conhece. Nada desta conta foi lido.',
};

export class BankError extends Error {
  readonly code: BankClientErrorCode;
  constructor(code: BankClientErrorCode) {
    super(MESSAGES[code]);
    this.name = 'BankError';
    this.code = code;
  }
}

/** Errors that would repeat in every account: the sync stops instead of going on. */
const STOPS_EVERYTHING: ReadonlySet<BankClientErrorCode> = new Set([
  'unauthorized',
  'not-owner',
  'consent-required',
  'not-configured',
  'secret-expired',
  'credentials-refused',
  'rate-limited',
  'network',
]);

export function stopsEverything(error: unknown): boolean {
  return error instanceof BankError && STOPS_EVERYTHING.has(error.code);
}

function errorCode(status: number, body: unknown): BankClientErrorCode {
  const code = (body as { error?: unknown } | null)?.error;
  if (typeof code === 'string' && Object.hasOwn(MESSAGES, code)) return code as BankClientErrorCode;
  // A site published without the function answers 404 or the app page itself.
  return status === 404 || status === 405 ? 'not-configured' : 'unavailable';
}

export interface BankSession {
  getAccessToken: () => Promise<string | null>;
  fetch?: typeof fetch;
}

const defaultFetch: typeof fetch = (input, init) => fetch(input, init);

async function ask(session: BankSession, request: BankRequest): Promise<unknown> {
  // Asked each time: a long sync may go past the life of one token.
  const token = await session.getAccessToken();
  if (!token) throw new BankError('unauthorized');
  let response: Response;
  try {
    response = await (session.fetch ?? defaultFetch)(BANK_ENDPOINT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(request),
      cache: 'no-store',
    });
  } catch {
    throw new BankError('network');
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) throw new BankError(errorCode(response.status, body));
  return body;
}

export async function fetchBankStatus(session: BankSession): Promise<BankStatus> {
  const parsed = z.object({ configured: z.boolean(), consented: z.boolean() }).safeParse(await ask(session, { action: 'status' }));
  // The app page answered instead of the function: the site does not have it.
  if (!parsed.success) throw new BankError('not-configured');
  return parsed.data;
}

export interface ConnectionFailure {
  position: number;
  message: string;
}

export async function fetchConnections(
  session: BankSession,
  now: Date = new Date(),
): Promise<{ connections: BankConnection[]; failures: ConnectionFailure[] }> {
  const body = await ask(session, { action: 'connections' });
  const parsed = z
    .object({
      connections: z.array(
        z.union([
          z.object({ position: z.number(), error: z.string() }),
          z.object({ position: z.number(), item: z.unknown(), accounts: z.unknown() }),
        ]),
      ),
    })
    .safeParse(body);
  if (!parsed.success) throw new BankError('invalid-response');

  const connections: BankConnection[] = [];
  const failures: ConnectionFailure[] = [];
  for (const raw of parsed.data.connections as RawConnection[]) {
    const connection = 'error' in raw ? null : parseConnection(raw, now);
    if (connection) connections.push(connection);
    else {
      const code = 'error' in raw ? errorCode(502, raw) : 'invalid-response';
      failures.push({ position: raw.position, message: new BankError(code).message });
    }
  }
  return { connections, failures };
}

async function readTransactions(
  session: BankSession,
  accountId: string,
  from: string,
): Promise<{ entries: BankEntry[]; foreign: number }> {
  const entries: BankEntry[] = [];
  let foreign = 0;
  let after: string | undefined;
  const seen = new Set<string>();
  for (let page = 0; page < MAX_TRANSACTION_PAGES; page += 1) {
    const body = await ask(session, { action: 'transactions', accountId, from, ...(after ? { after } : {}) });
    const parsed = parseTransactions(body);
    if (!parsed) throw new BankError('invalid-response');
    entries.push(...parsed.entries);
    foreign += parsed.foreign;
    if (!parsed.after) return { entries, foreign };
    // A cursor that repeats would never end; half a statement is worse than none.
    if (seen.has(parsed.after)) break;
    seen.add(parsed.after);
    after = parsed.after;
  }
  throw new BankError('invalid-response');
}

export type BillsProblem = 'absent' | 'failed' | 'incomplete';

async function readBills(
  session: BankSession,
  accountId: string,
): Promise<{ bills: BankBillReading[]; problem: BillsProblem | null }> {
  const bills: BankBillReading[] = [];
  let incomplete = 0;
  try {
    for (let page = 1, last = 1; page <= last; page += 1) {
      const parsed = parseBills(await ask(session, { action: 'bills', accountId, page }));
      if (!parsed || parsed.totalPages > MAX_BILL_PAGES) return { bills: [], problem: 'failed' };
      bills.push(...parsed.bills);
      incomplete += parsed.incomplete;
      last = parsed.totalPages;
    }
  } catch (error) {
    if (stopsEverything(error)) throw error;
    const absent = error instanceof BankError && error.code === 'not-found';
    return { bills: [], problem: absent ? 'absent' : 'failed' };
  }
  return { bills, problem: incomplete > 0 ? 'incomplete' : null };
}

export interface AccountJob {
  account: BankAccount;
  connection: BankConnection;
  from: string;
}

export interface AccountsRead {
  readings: AccountReading[];
  failures: Array<{ account: BankAccount; message: string }>;
  billsProblems: Array<{ account: BankAccount; problem: BillsProblem }>;
}

/**
 * Reads the accounts one after the other (the provider limits calls). One that fails does not
 * stop the others; without internet or over the limit, what was already read is kept.
 */
export async function readAccounts(
  session: BankSession,
  jobs: AccountJob[],
  onProgress: (job: AccountJob, index: number) => void = () => {},
  now: Date = new Date(),
): Promise<AccountsRead> {
  const result: AccountsRead = { readings: [], failures: [], billsProblems: [] };
  for (const [index, job] of jobs.entries()) {
    onProgress(job, index);
    try {
      const { reading, billsProblem } = await readAccount(session, job.account, job.connection, job.from, now);
      result.readings.push(reading);
      if (billsProblem) result.billsProblems.push({ account: job.account, problem: billsProblem });
    } catch (error) {
      const known = error instanceof BankError ? error : new BankError('unavailable');
      const temporary = known.code === 'network' || known.code === 'rate-limited';
      if (stopsEverything(known) && !(temporary && result.readings.length > 0)) throw known;
      const failed = temporary ? jobs.slice(index) : [job];
      result.failures.push(...failed.map(({ account }) => ({ account, message: known.message })));
      if (temporary) break;
    }
  }
  return result;
}

/** Reads one account to the end, or throws: a half-read account is never used. */
export async function readAccount(
  session: BankSession,
  account: Pick<BankAccount, 'id' | 'kind'> & { closingDay?: number | null },
  connection: Pick<BankConnection, 'upToDate' | 'lastUpdatedAt'>,
  from: string,
  now: Date = new Date(),
): Promise<{ reading: AccountReading; billsProblem: BillsProblem | null }> {
  const { entries, foreign } = await readTransactions(session, account.id, from);
  const { bills, problem } =
    account.kind === 'card' ? await readBills(session, account.id) : { bills: [], problem: null };
  const updated = connection.lastUpdatedAt ? Date.parse(connection.lastUpdatedAt) : now.getTime();
  return {
    reading: {
      accountId: account.id,
      from,
      upToDate: connection.upToDate,
      dataUntil: new Date(Math.min(updated, now.getTime())).toISOString(),
      entries,
      bills,
      billsFailed: problem === 'failed' || problem === 'incomplete',
      foreign,
      ...(account.closingDay ? { closingDay: account.closingDay } : {}),
    },
    billsProblem: problem,
  };
}
