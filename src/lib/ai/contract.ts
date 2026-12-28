/**
 * What the app and the Pages Function (functions/api/categorize.ts) agree on. Pure: it is
 * bundled into both, so no browser or server APIs here.
 */

export const AI_ENDPOINT = '/api/categorize';

/** Limits of one request, enforced by the server. */
export const MAX_ITEMS = 50;
export const MAX_DESCRIPTION_LENGTH = 140;
export const MAX_ITEM_ID_LENGTH = 8;
export const MAX_CATEGORIES = 40;
export const MAX_CATEGORY_LENGTH = 40;
export const MAX_BODY_BYTES = 64 * 1024;

/** Where the local rules leave what they do not know; always offered to the model. */
export const UNKNOWN_CATEGORY = 'Outros';

export const SUGGESTED_TYPES = ['credito', 'debito', 'nao_sei'] as const;
export type SuggestedType = (typeof SUGGESTED_TYPES)[number];

export interface CategorizeItem {
  /** Position in the request ("1", "2"...). Never an id from the vault. */
  id: string;
  /** Masked description, exactly as the person saw it before sending. */
  text: string;
}

export interface CategorizeRequest {
  items: CategorizeItem[];
  categories: string[];
}

export interface Suggestion {
  id: string;
  category: string;
  type: SuggestedType;
}

export interface CategorizeResponse {
  suggestions: Suggestion[];
}

/** Body of every error answered by the function: a code, never internal details. */
export type AiErrorCode =
  | 'unauthorized'
  | 'consent-required'
  | 'invalid-request'
  | 'too-large'
  | 'method-not-allowed'
  | 'not-configured'
  | 'rate-limited'
  | 'unavailable';
