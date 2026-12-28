/**
 * Parcela impressa com a data da compra original: em qual fatura ela cai. A parcela fica
 * na fatura do arquivo, e não na do mês da compra; o quanto ela anda é guardado em
 * `installmentShift`, para `buildCardPurchase` repetir a conta.
 */
import { differenceInCalendarDays, differenceInCalendarMonths, format, parse, subMonths } from 'date-fns';
import type { CardAccount } from '../types';
import { plain } from './cardLines';
import { addCycleMonths, getCardCycleMonth, getCycleMonthForDueDate } from './credit';

/** Período maior que isto é um arquivo com várias faturas, e não uma fatura só. */
const SINGLE_STATEMENT_DAYS = 45;

export interface Installment {
  number: number;
  total: number;
}

export function parseInstallment(description: string): Installment | null {
  const text = plain(description).trim();
  const match =
    /\bparc(?:ela)?\.?\s*(\d{1,2})\s*(?:\/|de)\s*(\d{1,2})\b/.exec(text) ??
    /\((\d{1,2})\s*\/\s*(\d{1,2})\)/.exec(text) ??
    /\s(\d{1,2})\/(\d{1,2})$/.exec(text);
  if (!match) return null;
  const number = Number(match[1]);
  const total = Number(match[2]);
  return number >= 1 && total >= 2 && number <= total ? { number, total } : null;
}

const toDate = (iso: string) => parse(iso, 'yyyy-MM-dd', new Date());
const toMonth = (month: string) => parse(`${month}-01`, 'yyyy-MM-dd', new Date());
const monthsBetween = (later: string, earlier: string) =>
  differenceInCalendarMonths(toMonth(later), toMonth(earlier));

/**
 * Ano de uma parcela escrita só com dia e mês. Até 12 meses, é a última vez que o dia
 * aconteceu até `anchor`; depois disso, o ano que o número da parcela indica.
 */
export function resolveInstallmentDate(dayMonth: string, anchor: string, installment: Installment): string | null {
  const match = /^(\d{1,2})[/.-](\d{1,2})$/.exec(dayMonth.trim());
  if (!match) return null;
  const year = Number(anchor.slice(0, 4));
  const candidates = [1, 0, -1, -2, -3]
    .map(offset => `${year + offset}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`)
    .filter(iso => {
      const date = toDate(iso);
      return !Number.isNaN(date.getTime()) && format(date, 'yyyy-MM-dd') === iso && iso <= anchor;
    });
  if (installment.number <= 12) return candidates[0] ?? null;

  const target = subMonths(toDate(anchor), installment.number - 1);
  const distance = (iso: string) => Math.abs(differenceInCalendarDays(toDate(iso), target));
  return candidates.sort((a, b) => distance(a) - distance(b))[0] ?? null;
}

/** O que o arquivo diz sobre a fatura que ele é. */
export interface StatementHints {
  dueDate?: string;
  periodStartIso?: string;
  periodEndIso?: string;
}

/**
 * Ciclo da fatura do arquivo: o vencimento ou o período escritos nele, ou o das compras
 * à vista. `null` quando não dá para saber, por exemplo num arquivo de vários meses.
 */
function statementCycle(
  card: Pick<CardAccount, 'closingDay' | 'dueDay'>,
  hints: StatementHints,
  regularCycles: string[],
): { cycle: string; written: boolean } | null {
  const counts = new Map<string, number>();
  for (const cycle of regularCycles) counts.set(cycle, (counts.get(cycle) ?? 0) + 1);
  const ranked = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)! || b.localeCompare(a));
  const usual = ranked[0];

  const { dueDate, periodStartIso, periodEndIso } = hints;
  const onePeriod =
    periodStartIso && periodEndIso &&
    differenceInCalendarDays(toDate(periodEndIso), toDate(periodStartIso)) <= SINGLE_STATEMENT_DAYS;
  const written = dueDate
    ? getCycleMonthForDueDate(dueDate, card)
    : onePeriod
      ? getCardCycleMonth(periodEndIso, card.closingDay)
      : null;
  // Data escrita que não combina com as compras é outra coisa (próxima fatura, por exemplo).
  if (written && (!usual || Math.abs(monthsBetween(written, usual)) <= 1)) {
    return { cycle: written, written: true };
  }

  const sorted = [...counts.keys()].sort();
  const oneInvoice = usual && monthsBetween(sorted[sorted.length - 1], sorted[0]) <= 1;
  return oneInvoice ? { cycle: usual, written: false } : null;
}

export type InstallmentDoubt =
  /** Não dá para saber a fatura: ficou na da data. */
  | 'parcela-incerta'
  /** Colocada só pela numeração, sem nada no arquivo para conferir. */
  | 'parcela-estimada'
  /** A mesma compra aparece em mais de uma parcela: as seguintes foram para as próximas faturas. */
  | 'parcela-repetida';

export interface PlacedLine<T> {
  line: T;
  doubt?: InstallmentDoubt;
}

interface DatedLine {
  date: string;
  description: string;
  refund?: true;
}

/** A compra por trás das parcelas: data, descrição sem a numeração e número de parcelas. */
function purchaseOf(line: DatedLine, installment: Installment): string {
  const name = plain(line.description).replace(/\d{1,2}\s*(\/|de)\s*\d{1,2}/g, '').replace(/\s+/g, ' ').trim();
  return `${line.date}|${name}|${installment.total}`;
}

export function placeInstallments<T extends DatedLine>(
  lines: T[],
  card: Pick<CardAccount, 'closingDay' | 'dueDay'>,
  hints: StatementHints,
  today: string = format(new Date(), 'yyyy-MM-dd'),
): Array<PlacedLine<T & { installmentShift?: number }>> {
  const parsed = lines.map(line => ({
    line,
    installment: parseInstallment(line.description),
    own: getCardCycleMonth(line.date, card.closingDay),
  }));
  const regular = parsed
    .filter(item => !item.line.refund && (item.installment?.number ?? 1) === 1)
    .map(item => item.own);
  const statement = statementCycle(card, hints, regular);

  function place(own: string, number: number): { cycle: string; doubt?: InstallmentDoubt } {
    if (number === 1) return { cycle: own };
    const expected = addCycleMonths(own, number - 1);
    if (statement) {
      // Data dentro da fatura (ou depois): o banco escreveu o dia do lançamento.
      if (own >= statement.cycle) return { cycle: own };
      if (statement.written || Math.abs(monthsBetween(expected, statement.cycle)) <= 1) {
        return { cycle: statement.cycle };
      }
      return { cycle: own, doubt: 'parcela-incerta' };
    }
    const open = getCardCycleMonth(today, card.closingDay);
    if (regular.length === 0 && expected <= open) return { cycle: expected, doubt: 'parcela-estimada' };
    return { cycle: own, doubt: 'parcela-incerta' };
  }

  // Menor parcela de cada compra neste arquivo: é a desta fatura.
  const firsts = new Map<string, { number: number; own: string }>();
  for (const { line, installment, own } of parsed) {
    if (!installment) continue;
    const key = purchaseOf(line, installment);
    const first = firsts.get(key);
    if (!first || installment.number < first.number) firsts.set(key, { number: installment.number, own });
  }

  return parsed.map(({ line, installment, own }) => {
    if (!installment) return { line };
    const first = firsts.get(purchaseOf(line, installment))!;
    const ahead = installment.number - first.number;
    const base = place(first.own, first.number);
    const cycle = addCycleMonths(base.cycle, ahead);
    const doubt = ahead > 0 ? 'parcela-repetida' : base.doubt;
    const shift = monthsBetween(cycle, own);
    return {
      line: shift > 0 ? { ...line, installmentShift: shift } : line,
      ...(doubt ? { doubt } : {}),
    };
  });
}
