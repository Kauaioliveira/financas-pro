/** Which bank an account of the sync belongs to, without asking the person when it can be known. */
import type { CardAccount } from '../../types';
import { BANKS, OTHER_BANK_ID } from '../../data/banks';
import type { BankInfo } from '../../data/banks';
import { plain } from '../../utils/cardLines';
import type { BankAccount } from './pluggy';

/** COMPE code of each bank of the list (participants of the STR, published by the Banco Central). */
export const COMPE: Record<string, string> = {
  '001': 'bb',
  '003': 'basa',
  '004': 'bnb',
  '012': 'inbursa',
  '021': 'banestes',
  '033': 'santander',
  '037': 'banpara',
  '041': 'banrisul',
  '047': 'banese',
  '063': 'bradesco',
  '069': 'crefisa',
  '070': 'brb',
  '074': 'safra',
  '077': 'inter',
  '079': 'picpay',
  '085': 'ailos',
  '102': 'xp',
  '104': 'caixa',
  '121': 'agibank',
  '133': 'cresol',
  '136': 'unicred',
  '197': 'stone',
  '208': 'btg',
  '212': 'original',
  '218': 'bs2',
  '237': 'bradesco',
  '260': 'nubank',
  '280': 'will',
  '290': 'pagbank',
  '318': 'bmg',
  '323': 'mercado_pago',
  '326': 'meutudo',
  '335': 'digio',
  '336': 'c6',
  '341': 'itau',
  '348': 'xp',
  '358': 'riachuelo',
  '364': 'efi',
  '368': 'carrefour',
  '374': 'renner',
  '380': 'picpay',
  '389': 'mercantil',
  '396': 'magalupay',
  '403': 'cora',
  '404': 'sumup',
  '413': 'bv',
  '422': 'safra',
  '461': 'asaas',
  '477': 'citibank',
  '536': 'neon',
  '542': 'infinitepay',
  '623': 'pan',
  '626': 'c6',
  '633': 'rendimento',
  '637': 'sofisa',
  '654': 'digimais',
  '655': 'bv',
  '707': 'daycoval',
  '735': 'neon',
  '743': 'semear',
  '745': 'citibank',
  '748': 'sicredi',
  '756': 'sicoob',
};

/** Banks that use the code of another one: the name of the connection is what tells them apart. */
const HOSTED_BY: Record<string, string> = { next: 'bradesco' };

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
  c6: ['c6'],
  pagbank: ['pagseguro'],
  will: ['willbank'],
  btg: ['btg', 'btgpactual'],
  xp: ['xp investimentos', 'xp visa'],
  bv: ['banco votorantim'],
  efi: ['efi', 'gerencianet'],
  infinitepay: ['cloudwalk'],
  brb: ['banco de brasilia'],
  carrefour: ['carrefour'],
  riachuelo: ['midway', 'riachuelo'],
  renner: ['renner'],
};

/**
 * Banks whose short name is a common word, or two letters. Alone it only counts in the name of
 * the connection; in the name of an account ("Conta Original", "Cartão Porto Seguro") it has to
 * come as "banco original" or "porto bank".
 */
const COMMON_WORDS: Record<string, string> = {
  next: 'next',
  will: 'will',
  original: 'original',
  xp: 'xp',
  pan: 'pan',
  bv: 'bv',
  safra: 'safra',
  mercantil: 'mercantil',
  stone: 'stone',
  cora: 'cora',
  citibank: 'citi',
  nomad: 'nomad',
  wise: 'wise',
  porto: 'porto',
};

const bankById = (id: string | undefined) => BANKS.find(bank => bank.id === id);
const wordsOf = (text: string) => plain(text).replace(/[^a-z0-9]+/g, ' ').trim();

type TextSource = 'connection' | 'account';

function namesOf(bank: BankInfo, source: TextSource): string[] {
  const names = [wordsOf(bank.name), ...(ALIASES[bank.id] ?? [])];
  const word = COMMON_WORDS[bank.id];
  if (!word) return names;
  return [...names.filter(name => name !== word), `banco ${word}`, `${word} bank`, ...(source === 'connection' ? [word] : [])];
}

/**
 * The longest name found wins, because it says more ("Bradesco Next" is Bradesco). A connector
 * with a generic name ("MeuPluggy") matches no bank, and that is enough.
 */
export function bankByText(text: string, source: TextSource): BankInfo | undefined {
  const words = ` ${wordsOf(text)} `;
  let best: BankInfo | undefined;
  let length = 0;
  for (const bank of BANKS) {
    if (bank.id === OTHER_BANK_ID) continue;
    for (const name of namesOf(bank, source)) {
      if (name.length <= length || !words.includes(` ${name} `)) continue;
      best = bank;
      length = name.length;
    }
  }
  return best;
}

/** What the account itself says: the code, then the connection, then its names. */
function bankOfAccount(account: BankAccount): BankInfo | undefined {
  const byCode = bankById(COMPE[account.bankCode ?? '']);
  const byConnection = bankByText(account.institution, 'connection');
  if (byCode && byConnection && HOSTED_BY[byConnection.id] === byCode.id) return byConnection;
  return (
    byCode ??
    byConnection ??
    bankByText(account.name, 'account') ??
    bankByText(account.altName ?? '', 'account')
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
