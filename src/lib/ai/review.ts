/**
 * The AI categorization around the request: what is offered for sending, what comes back
 * for review and what changes when the person confirms. Pure, so it is tested without the
 * screen. Nothing here talks to the network.
 */
import type { CardPurchase, CategoryBudget, CategoryRule, Transaction } from '../../types';
import {
  BUILT_IN_CATEGORIES,
  categorizeTransaction,
  guessCategory,
  isInvoicePaymentTransaction,
} from '../../utils/categorize';
import {
  MAX_CATEGORIES,
  MAX_CATEGORY_LENGTH,
  MAX_ITEMS,
  UNKNOWN_CATEGORY,
} from './contract';
import type { CategorizeRequest, Suggestion } from './contract';
import { maskSensitive, prepareDescription } from './mask';

export interface ReviewData {
  transactions: Transaction[];
  purchases: CardPurchase[];
  rules: CategoryRule[];
}

/** One text that may be sent, standing for every item that reads the same once masked. */
export interface AiCandidate {
  text: string;
  /** Original description of the first item: the rule is cut from it. Never sent. */
  description: string;
  transactionIds: string[];
  purchaseIds: string[];
  count: number;
  /** PIX or transfer: may carry a person's name, so it starts unselected. */
  sensitive: boolean;
}

export type CardTypeSuggestion = 'credito' | 'debito';

export interface ReviewRow {
  candidate: AiCandidate;
  suggestedCategory: string;
  /** The person may pick another one before applying. */
  category: string;
  applyCategory: boolean;
  /** Text of the rule to create; empty creates none. */
  ruleText: string;
  /** Type the bank transactions would change to, or null when there is nothing to change. */
  typeChange: CardTypeSuggestion | null;
  applyType: boolean;
}

export interface ReviewResult extends ReviewData {
  /** Items (transactions and card purchases) that got a category. */
  categorized: number;
  /** Bank transactions whose type changed. */
  retyped: number;
  rulesSaved: number;
}

/** True for a category that takes a bank transaction out of the expenses. */
export function changesTotals(category: string): boolean {
  return category.trim().toLowerCase() === 'pagamento de fatura';
}

function matchesAnyRule(description: string, rules: CategoryRule[]): boolean {
  const lower = description.toLowerCase();
  return rules.some(rule => {
    const match = (rule.matchText || '').toLowerCase().trim();
    return rule.enabled && match !== '' && lower.includes(match);
  });
}

/** True when the current rules (the person's and the built-in ones) have no answer. */
export function isLeftInOthers(item: { description: string; category: string }, rules: CategoryRule[]): boolean {
  return (
    item.category === UNKNOWN_CATEGORY &&
    !matchesAnyRule(item.description, rules) &&
    guessCategory(item.description, rules) === UNKNOWN_CATEGORY
  );
}

function isPixOrTransfer(description: string): boolean {
  const type = categorizeTransaction(description);
  return type === 'pix' || type === 'transferencia' || /pix|transf|\bted\b|\bdoc\b/i.test(description);
}

export function buildCandidates({ transactions, purchases, rules }: ReviewData): AiCandidate[] {
  const byText = new Map<string, AiCandidate>();

  function add(description: string, sensitive: boolean, id: string, kind: 'transactionIds' | 'purchaseIds') {
    const text = prepareDescription(description);
    if (!text) return;
    let candidate = byText.get(text);
    if (!candidate) {
      candidate = { text, description, transactionIds: [], purchaseIds: [], count: 0, sensitive: false };
      byText.set(text, candidate);
    }
    candidate[kind].push(id);
    candidate.count += 1;
    candidate.sensitive ||= sensitive;
  }

  for (const t of transactions) {
    if (!isLeftInOthers(t, rules)) continue;
    add(t.description, t.type === 'pix' || t.type === 'transferencia' || isPixOrTransfer(t.description), t.id, 'transactionIds');
  }
  for (const p of purchases) {
    if (!isLeftInOthers(p, rules)) continue;
    add(p.description, isPixOrTransfer(p.description), p.id, 'purchaseIds');
  }

  // Sort is stable: the file order stays, with the ones that need attention at the end.
  return [...byText.values()].sort((a, b) => Number(a.sensitive) - Number(b.sensitive));
}

/**
 * Texts selected when the list opens: never PIX or transfers, never what was already sent
 * in this visit, and at most one request's worth.
 */
export function defaultSelection(candidates: AiCandidate[], alreadySent: ReadonlySet<string> = new Set()): Set<string> {
  return new Set(
    candidates
      .filter(candidate => !candidate.sensitive && !alreadySent.has(candidate.text))
      .slice(0, MAX_ITEMS)
      .map(candidate => candidate.text),
  );
}

/**
 * Category names offered to the model: the person's own first, then the built-in ones.
 * A name that looks like it carries a document or phone number is left out.
 */
export function collectCategories(data: ReviewData & { budgets?: CategoryBudget[] }): string[] {
  const names = [
    ...data.rules.map(rule => rule.category),
    ...(data.budgets ?? []).map(budget => budget.category),
    ...data.transactions.map(t => t.category),
    ...data.purchases.map(p => p.category),
    ...BUILT_IN_CATEGORIES,
  ];
  const seen = new Map<string, string>();
  for (const raw of names) {
    const name = (raw || '').trim();
    const key = name.toLocaleLowerCase('pt-BR');
    if (!name || name.length > MAX_CATEGORY_LENGTH || maskSensitive(name) !== name) continue;
    if (key === UNKNOWN_CATEGORY.toLowerCase() || seen.has(key)) continue;
    seen.set(key, name);
  }
  return [...seen.values()].slice(0, MAX_CATEGORIES);
}

/** The request for the chosen texts. Only position numbers and masked texts leave. */
export function buildRequest(selected: AiCandidate[], categories: string[]): CategorizeRequest {
  return {
    items: selected.map((candidate, index) => ({ id: String(index + 1), text: candidate.text })),
    categories,
  };
}

/** Words of bank statements that say nothing about who was paid. */
const GENERIC_WORDS = new Set(
  (
    'ag agencia boleto cartao cc code com compra compras conta credito da das de debito do doc dos elo em enviada ' +
    'enviado estorno final internacional lancamento mastercard na no online pag pagamento pagto para parc parcela ' +
    'pela pelo pgto pix por qr qrs recebida recebido saque tarifa ted transf transferencia via virtual visa'
  ).split(' '),
);

function plainWord(token: string): string {
  return token.normalize('NFD').replace(/[^\p{Letter}\p{Number}]/gu, '').toLowerCase();
}

/** Dates, times, long numbers and masked data change from one purchase to the next. */
function isVariable(token: string): boolean {
  return /\d{1,2}[/.]\d{1,2}|\d{1,2}[:h]\d{2}|\d{3,}/.test(token) || maskSensitive(token) !== token;
}

function isMeaningful(token: string): boolean {
  const word = plainWord(token);
  return word !== '' && !GENERIC_WORDS.has(word) && !isVariable(token);
}

/** A rule shorter than this, or made only of bank words, would catch unrelated items. */
function isSpecific(text: string): boolean {
  return plainWord(text).length >= 4 && text.split(/\s+/).some(isMeaningful);
}

export function isUsableRuleText(ruleText: string, description: string): boolean {
  const match = ruleText.trim().toLowerCase();
  return isSpecific(match) && description.toLowerCase().includes(match);
}

/**
 * The part of the description that names the place, to be reused in a rule. It is always a
 * piece of the original text (rules match by "contains"): the first stretch without dates,
 * numbers or separators, without the bank words at its ends. Empty when there is none.
 */
export function suggestRuleText(description: string): string {
  const tokens = [...description.matchAll(/\S+/g)].map(match => ({
    value: match[0],
    start: match.index,
    end: match.index + match[0].length,
  }));
  const segments: (typeof tokens)[] = [[]];
  for (const token of tokens) {
    if (/^[-–—|]+$/.test(token.value) || isVariable(token.value)) segments.push([]);
    else segments[segments.length - 1].push(token);
  }

  for (const segment of segments) {
    const first = segment.findIndex(token => isMeaningful(token.value));
    if (first < 0) continue;
    const last = segment.findLastIndex(token => isMeaningful(token.value));
    const text = description.slice(segment[first].start, segment[last].end);
    if (isSpecific(text)) return text;
  }
  // Short names ("BAR DO ZE" is fine above; "BAR" alone is not) keep the whole description.
  const whole = description.trim();
  return isSpecific(whole) ? whole : '';
}

/** Items the rules still leave in "Outros" that a rule with this text would catch. */
export function countRuleMatches(ruleText: string, { transactions, purchases, rules }: ReviewData): number {
  const match = ruleText.trim().toLowerCase();
  if (!match) return 0;
  return [...transactions, ...purchases].filter(
    item => isLeftInOthers(item, rules) && item.description.toLowerCase().includes(match),
  ).length;
}

/**
 * Only money going out, already read as debit or credit, can swap between the two. What came
 * from the bank sync cannot: there the bank itself says it is the account, not the card.
 */
export function canRetype(transaction: Transaction, type: CardTypeSuggestion): boolean {
  return (
    !transaction.externalId &&
    transaction.amount < 0 &&
    (transaction.type === 'debito' || transaction.type === 'credito') &&
    transaction.type !== type &&
    !isInvoicePaymentTransaction(transaction.description, transaction.category)
  );
}

export function buildReviewRows(
  selected: AiCandidate[],
  suggestions: Suggestion[],
  transactions: Transaction[],
): ReviewRow[] {
  const byId = new Map(suggestions.map(suggestion => [suggestion.id, suggestion]));
  const transactionById = new Map(transactions.map(t => [t.id, t]));

  return selected.map((candidate, index) => {
    const suggestion = byId.get(String(index + 1));
    const category = suggestion?.category ?? UNKNOWN_CATEGORY;
    const type = suggestion?.type;
    const typeChange =
      (type === 'credito' || type === 'debito') &&
      candidate.transactionIds.some(id => {
        const transaction = transactionById.get(id);
        return transaction !== undefined && canRetype(transaction, type);
      })
        ? type
        : null;

    return {
      candidate,
      suggestedCategory: category,
      category,
      applyCategory: category !== UNKNOWN_CATEGORY && !changesTotals(category),
      ruleText: suggestRuleText(candidate.description),
      typeChange,
      // Never preselected: it changes what counts in the month.
      applyType: false,
    };
  });
}

/**
 * Applies what the person ticked. Only items that are still in "Outros" receive a
 * category, so data that changed meanwhile (another tab or device) is not overwritten.
 */
export function applyReview(data: ReviewData, rows: ReviewRow[], newId: () => string): ReviewResult {
  const open = (item: { description: string; category: string }) => isLeftInOthers(item, data.rules);
  const categoryById = new Map<string, string>();
  const newRules: CategoryRule[] = [];
  const categoryRows = rows.filter(row => row.applyCategory && row.category !== UNKNOWN_CATEGORY);

  // First what each row listed, so that a broad rule from one row never takes another's items.
  for (const row of categoryRows) {
    for (const id of [...row.candidate.transactionIds, ...row.candidate.purchaseIds]) {
      categoryById.set(id, row.category);
    }
  }
  for (const row of categoryRows) {
    if (!isUsableRuleText(row.ruleText, row.candidate.description)) continue;
    newRules.push({ id: newId(), matchText: row.ruleText.trim(), category: row.category, enabled: true });
  }
  // More specific rules first: the first match wins.
  newRules.sort((a, b) => b.matchText.length - a.matchText.length);

  const replaced = new Set(newRules.map(rule => rule.matchText.toLowerCase()));
  // A disabled rule with the same text would leave two rows for the same thing.
  const rules = [...data.rules.filter(rule => !replaced.has(rule.matchText.trim().toLowerCase())), ...newRules];

  let categorized = 0;
  function categorize<T extends { id: string; description: string; category: string }>(item: T): T {
    if (!open(item)) return item;
    const category =
      categoryById.get(item.id) ??
      newRules.find(rule => item.description.toLowerCase().includes(rule.matchText.toLowerCase()))?.category;
    if (!category) return item;
    categorized += 1;
    const byRule = guessCategory(item.description, rules) === category;
    return byRule ? { ...item, category } : { ...item, category, categoryConfirmed: true };
  }

  const typeById = new Map<string, CardTypeSuggestion>();
  for (const row of rows) {
    if (!row.applyType || !row.typeChange) continue;
    for (const id of row.candidate.transactionIds) typeById.set(id, row.typeChange);
  }

  let retyped = 0;
  const transactions = data.transactions.map(original => {
    const type = typeById.get(original.id);
    const transaction = categorize(original);
    // canRetype looks at the original: a new "Pagamento de Fatura" category does not block it.
    if (!type || !canRetype(original, type)) return transaction;
    retyped += 1;
    return { ...transaction, type, typeConfirmed: true };
  });
  const purchases = data.purchases.map(categorize);

  return { transactions, purchases, rules, categorized, retyped, rulesSaved: newRules.length };
}
