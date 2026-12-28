/** The line of each account on screen: where it goes, from when, and where the dates came from. */
import type { CardAccount } from '../../types';
import { IGNORE, NEW_CARD } from './mapping';
import type { AccountChoice, Origin } from './mapping';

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
