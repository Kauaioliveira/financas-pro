/**
 * What the Pages Functions (functions/api/*) share: answers, session check and body limits.
 * It lives here because every file under functions/ may become a route. Server only.
 */
import { z } from 'zod';
import { readCloudConfig } from './env';
import type { CloudConfig, CloudEnv } from './env';

const SUPABASE_TIMEOUT_MS = 10_000;

export const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
};

export function reply(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...headers } });
}

export function readBearerToken(request: Request): string | null {
  return /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '')?.[1] ?? null;
}

export function readConfig(env: CloudEnv): CloudConfig | null {
  try {
    return readCloudConfig(env);
  } catch {
    return null;
  }
}

const userSchema = z.object({
  id: z.string().min(1),
  is_anonymous: z.boolean().optional(),
  user_metadata: z.record(z.string(), z.unknown()).optional(),
});

export type SessionUser = z.infer<typeof userSchema>;

export type SessionCheck = { user: SessionUser } | { error: 'unauthorized' | 'unavailable' };

/**
 * The user behind the token, asked to Supabase each time: the metadata comes fresh, so
 * turning a feature off on one device holds for all of them.
 */
export async function fetchSessionUser(
  token: string,
  config: CloudConfig,
  fetchImpl: typeof fetch,
  functionName: string,
): Promise<SessionCheck> {
  let user: unknown;
  try {
    const response = await fetchImpl(`${config.url}/auth/v1/user`, {
      headers: { apikey: config.anonKey, authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(SUPABASE_TIMEOUT_MS),
    });
    if (response.status === 401 || response.status === 403) return { error: 'unauthorized' };
    if (!response.ok) {
      console.error(`${functionName}: Supabase respondeu ${response.status} ao validar a sessão`);
      return { error: 'unavailable' };
    }
    user = await response.json();
  } catch {
    console.error(`${functionName}: não foi possível validar a sessão no Supabase`);
    return { error: 'unavailable' };
  }

  const parsed = userSchema.safeParse(user);
  if (!parsed.success || parsed.data.is_anonymous) return { error: 'unauthorized' };
  return { user: parsed.data };
}

export type BodyCheck = { body: unknown } | { error: 'invalid-request' | 'too-large' };

export async function readJsonBody(request: Request, maxBytes: number): Promise<BodyCheck> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    return { error: 'invalid-request' };
  }
  if (Number(request.headers.get('content-length') ?? 0) > maxBytes) return { error: 'too-large' };
  try {
    const text = await request.text();
    if (new TextEncoder().encode(text).length > maxBytes) return { error: 'too-large' };
    return { body: JSON.parse(text) };
  } catch {
    return { error: 'invalid-request' };
  }
}
