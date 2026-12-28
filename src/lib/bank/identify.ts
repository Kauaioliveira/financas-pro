/** Which bank an account of the sync belongs to, without asking the person when it can be known. */
import type { CardAccount } from '../../types';
import { BANKS } from '../../data/banks';
import type { BankInfo } from '../../data/banks';
import { plain } from '../../utils/cardLines';
import type { BankAccount } from './pluggy';

/** COMPE code of each bank of the list. */
const COMPE: Record<string, string> = {
  '001': 'bb',
  '033': 'santander',
  '041': 'banrisul',
  '077': 'inter',
  '104': 'caixa',
  '237': 'bradesco',
  '260': 'nubank',
  '323': 'mercado_pago',
  '341': 'itau',
  '735': 'neon',
};

/** Other ways each bank writes itself in the name of a connection or account. */
const ALIASES: Record<string, string[]> = {
  nubank: ['nu pagamentos', 'ultravioleta'],
  itau: ['itaucard', 'itau unibanco'],
  bradesco: ['bradescard'],
  caixa: ['caixa economica'],
  bb: ['ourocard'],
  mercado_pago: ['mercadopago'],
  banrisul: ['banricompras'],
  inter: ['banco inter'],
};

const bankById = (id: string | undefined) => BANKS.find(bank => bank.id === id);

/** A connector with a generic name ("MeuPluggy") matches no bank, and that is enough. */
export function bankByText(text: string): BankInfo | undefined {
  const words = ` ${plain(text).replace(/[^a-z0-9]+/g, ' ')} `;
  return BANKS.find(bank =>
    [plain(bank.name), ...(ALIASES[bank.id] ?? [])].some(name => words.includes(` ${name} `)),
  );
}

/** What the account itself says: the code, then the connection, then its names. */
function bankOfAccount(account: BankAccount): BankInfo | undefined {
  return (
    bankById(COMPE[account.bankCode ?? '']) ??
    bankByText(account.institution) ??
    bankByText(account.name) ??
    bankByText(account.altName ?? '')
  );
}

/** The card already here that this account clearly is: its number or its name is in the card's. */
export function cardNamedLike(account: BankAccount, cards: CardAccount[]): CardAccount | undefined {
  const matches = cards.filter(card => {
    const name = plain(card.name);
    return (
      (account.lastDigits !== null && new RegExp(`(^|\\D)${account.lastDigits}(\\D|$)`).test(name)) ||
      name.trim() === plain(account.name).trim()
    );
  });
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * `neighbors` are the accounts of the same connection: a card usually belongs to the bank of the
 * checking account next to it.
 */
export function identifyBank(account: BankAccount, neighbors: BankAccount[], cards: CardAccount[]): BankInfo | null {
  const own = bankOfAccount(account);
  if (own) return own;
  if (account.kind !== 'card') return null;
  const named = bankById(cardNamedLike(account, cards)?.bankId);
  if (named) return named;
  const nearby = new Set(neighbors.filter(item => item.kind === 'bank').map(item => bankOfAccount(item)));
  nearby.delete(undefined);
  return nearby.size === 1 ? [...nearby][0]! : null;
}
