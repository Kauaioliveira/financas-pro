/**
 * What the screen says about each account (where it goes, from when, where the dates came from)
 * and about each connection.
 */
import type { CardAccount } from '../../types';
import type { ConnectionFailure } from './client';
import { IGNORE, NEW_CARD } from './mapping';
import type { AccountChoice, Origin } from './mapping';
import type { BankConnection } from './pluggy';

const ORIGIN: Record<Origin, string> = {
  bank: 'do banco',
  bills: 'das faturas',
  purchases: 'deduzido das compras',
  estimate: 'estimado',
  typed: 'informado por você',
};

/** "01/12", with the year only when it is not the current one. */
export function shortDay(date: string, today: string): string {
  const [year, month, day] = date.split('-');
  if (!year || !month || !day) return '—';
  return year === today.slice(0, 4) ? `${day}/${month}` : `${day}/${month}/${year.slice(2)}`;
}

export interface AccountLine {
  line: string;
  note: string;
}

type Destination = Pick<AccountChoice, 'target' | 'cutoff'> &
  Partial<Pick<AccountChoice, 'cardName' | 'closingDay' | 'dueDay' | 'closingOrigin' | 'dueOrigin'>>;

/** `card` is the one that receives it, when it already exists. */
export function describeAccount(to: Destination, card: CardAccount | undefined, today: string): AccountLine {
  if (to.target === IGNORE) return { line: 'Não trazer', note: '' };
  const from = `a partir de ${shortDay(to.cutoff, today)}`;
  if (to.target === NEW_CARD) {
    const notes = [
      to.closingOrigin === 'estimate'
        ? 'Fechamento estimado (o app corrige quando as compras mostrarem o dia)'
        : to.closingOrigin && `Fechamento ${ORIGIN[to.closingOrigin]}`,
      to.dueOrigin && `vencimento ${ORIGIN[to.dueOrigin]}`,
    ];
    return {
      line: `Cartão novo "${to.cardName}" · fecha dia ${to.closingDay} · vence dia ${to.dueDay} · ${from}`,
      note: notes.filter(Boolean).join(' · '),
    };
  }
  if (card) {
    const name = /^cart[aã]o\b/i.test(card.name) ? card.name : `Cartão ${card.name}`;
    return {
      line: `${name} · fecha dia ${card.closingDay} · vence dia ${card.dueDay} · ${from}`,
      note: card.closingDayEstimated ? 'Fechamento estimado' : '',
    };
  }
  return { line: `Vai para ${to.target} · ${from}`, note: '' };
}

const PROBLEMS = {
  expired:
    'a autorização venceu ou foi recusada pelo banco. Conecte de novo no site da Pluggy e troque o id da conexão na Cloudflare. O que já está aqui não muda.',
  'not-updated': 'a Pluggy ainda não atualizou os dados do banco. O que veio pode estar incompleto, e nada será removido.',
};

/** What to say about the connections before the accounts: none of them may be missing in silence. */
export function connectionWarnings({
  connections,
  failures,
}: {
  connections: BankConnection[];
  failures: ConnectionFailure[];
}): string[] {
  return [
    ...failures.map(({ position, message }) => `Conexão ${position}: ${message}`),
    ...connections.flatMap(({ institution, problem, consentExpiresAt, accounts }) => {
      if (problem === 'expired' || problem === 'not-updated') return [`${institution}: ${PROBLEMS[problem]}`];
      const warnings: string[] = [];
      if (problem === 'expiring') {
        const day = new Date(consentExpiresAt!).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
        warnings.push(`${institution}: a autorização vence em ${day}. Renove no site da Pluggy antes disso.`);
      }
      if (accounts.length === 0) {
        warnings.push(`${institution}: a Pluggy não trouxe nenhuma conta nem cartão desta conexão.`);
      }
      return warnings;
    }),
  ];
}
