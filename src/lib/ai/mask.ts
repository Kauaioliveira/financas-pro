/**
 * Removes personal numbers from a bank description before it leaves the device for the AI.
 *
 * It errs on the side of hiding: losing a store number costs a worse suggestion, leaking a
 * document costs much more. It cannot recognize people's names, which is why PIX and
 * transfers are not selected by default (see review.ts).
 *
 * Applying it twice gives the same text: the placeholders have no digits and no "@".
 */
import { MAX_DESCRIPTION_LENGTH } from './contract';

/** A digit, or the characters banks put over the hidden ones ("***.456.789-**"). */
const HIDDEN_DIGIT = '[\\d*•·xX]';

const RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/[^\s@]+@[^\s@]*/g, '[E-MAIL]'],
  // PIX random key.
  [/[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}/gi, '[CHAVE]'],
  // CNPJ, numeric or alphanumeric (the format issued since 2026).
  [/[A-Z0-9]{2}\.?[A-Z0-9]{3}\.?[A-Z0-9]{3}\/[A-Z0-9]{4}-?\d{2}/gi, '[CNPJ]'],
  [/\b(?=(?:[A-Z]*\d){4})(?=\d*[A-Z])[A-Z0-9]{12}\d{2}\b/gi, '[CNPJ]'],
  [/(?<!\d)\d{14}(?!\d)/g, '[CNPJ]'],
  // CPF, complete or partially hidden by the bank.
  [new RegExp(`${HIDDEN_DIGIT}{3}\\.${HIDDEN_DIGIT}{3}\\.${HIDDEN_DIGIT}{3}-?${HIDDEN_DIGIT}{2}`, 'g'), '[CPF]'],
  [/(?<!\d)\d{3} \d{3} \d{3}[ -]\d{2}(?!\d)/g, '[CPF]'],
  // Card numbers typed in groups, before the phone rule takes part of them.
  [/(?<!\d)\d{4}(?:[ .-]\d{4}){2,}(?!\d)/g, '[NÚMERO]'],
  // Phones: with area code in parentheses, with country code, or in two blocks.
  [/(?:\+?55[ .-]?)?\(\d{2}\)[ .-]?(?:9[ .]?)?\d{4}[ .-]?\d{4}(?!\d)/g, '[TELEFONE]'],
  [/\+55[ .-]?\d{2}[ .-]?(?:9[ .]?)?\d{4}[ .-]?\d{4}(?!\d)/g, '[TELEFONE]'],
  [/(?<!\d)(?:\d{2}[ .-])?(?:9[ .]?)?\d{4}[ .-]\d{4}(?!\d)/g, '[TELEFONE]'],
  // Branch, account and card ending, which can be short.
  [
    /\b(ag[eê]ncia|ag|conta|c\/c|cc|final)\b(\.?\s*(?:n[º°o]\.?\s*)?[:#-]?\s*)\d[\d.-]*(?:-[\dxX])?/gi,
    '$1$2[NÚMERO]',
  ],
  [/(?:[*•]{2,}|[xX]{3,})[ -]?\d{3,}/g, '[NÚMERO]'],
  // Any other long number: five digits or more, joined or separated by "." and "-".
  [/\d(?:[.-]?\d){4,}(?:-[xX])?/g, '[NÚMERO]'],
];

export function maskSensitive(text: string): string {
  return RULES.reduce((current, [pattern, replacement]) => current.replace(pattern, replacement), text);
}

/** The exact text that may be sent: masked, on one line and within the server limit. */
export function prepareDescription(description: string): string {
  // Control characters become spaces; the masking runs before the cut, or half of a
  // document number could survive it.
  // eslint-disable-next-line no-control-regex
  const flat = (description || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return maskSensitive(flat).slice(0, MAX_DESCRIPTION_LENGTH).trim();
}
