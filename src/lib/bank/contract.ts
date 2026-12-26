/**
 * What the app and the Pages Function (functions/api/bank.ts) agree on. Pure: it is bundled
 * into both, so no browser or server APIs here. Never put a name of a server secret in this
 * file: it goes to the browser.
 */

export const BANK_ENDPOINT = '/api/bank';

/** Limits of one request, enforced by the server. */
export const MAX_BANK_BODY_BYTES = 4 * 1024;
export const MAX_CURSOR_LENGTH = 2_000;
export const MAX_BILL_PAGES = 50;
/** Connections the free personal access allows. */
export const MAX_CONNECTIONS = 5;

/** Every id of the provider has this shape. Also what may be written in a query string. */
export const PROVIDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BankRequest =
  | { action: 'status' }
  | { action: 'connections' }
  | { action: 'transactions'; accountId: string; from: string; after?: string }
  | { action: 'bills'; accountId: string; page?: number };

export interface BankStatus {
  /** The server has everything it needs to reach the provider. */
  configured: boolean;
  /** The person accepted the current texts. */
  consented: boolean;
}

/** One configured connection: what the provider answered, still to be checked by the app. */
export type RawConnection =
  | { position: number; item: unknown; accounts: unknown }
  | { position: number; error: BankErrorCode };

/** Body of every error answered by the function: a code, never internal details. */
export type BankErrorCode =
  | 'unauthorized'
  | 'not-owner'
  | 'consent-required'
  | 'invalid-request'
  | 'too-large'
  | 'method-not-allowed'
  | 'not-configured'
  /** The provider's client secret is over its 180 days. */
  | 'secret-expired'
  | 'credentials-refused'
  /** The provider does not have what was asked for (item, account or bills). */
  | 'not-found'
  | 'rate-limited'
  | 'unavailable';
