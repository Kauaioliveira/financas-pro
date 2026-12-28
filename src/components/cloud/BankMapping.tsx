import { useId } from 'react';
import { BANKS_BY_NAME } from '../../data/banks';
import { IGNORE, NEW_CARD } from '../../lib/bank/mapping';
import type { AccountSetup, Answers } from '../../lib/bank/mapping';
import type { CardAccount } from '../../types';
import { PANEL_FIELD } from './CloudUi';

const LABEL = 'block text-xs font-bold uppercase tracking-wide text-slate-400';
const FIELD = `${PANEL_FIELD} mt-1 font-normal normal-case tracking-normal`;
const OPTION = 'bg-slate-900';

/** The one thing the app could not tell about an account. */
export function BankQuestion({
  setup,
  onAnswer,
}: {
  setup: AccountSetup;
  onAnswer: (answers: Answers) => void;
}) {
  const { question, choice } = setup;
  const isCard = choice.account.kind === 'card';
  if (!question) return null;

  const text =
    question === 'bank'
      ? isCard
        ? 'De qual banco é este cartão?'
        : 'De qual banco é esta conta?'
      : question === 'card'
        ? 'Qual cartão é este?'
        : 'Que dia vence a fatura?';

  function answer(value: string) {
    if (question === 'due') onAnswer({ dueDay: value });
    else if (question === 'card') onAnswer({ target: value });
    else if (isCard) onAnswer({ bankId: value });
    else onAnswer({ bankId: value, target: BANKS_BY_NAME.find(item => item.id === value)?.name });
  }

  const options =
    question === 'bank'
      ? BANKS_BY_NAME.map(item => [item.id, item.name])
      : question === 'card'
        ? [...setup.options.map(card => [card.id, card.name]), [NEW_CARD, 'É um cartão novo']]
        : Array.from({ length: 31 }, (_, index) => [String(index + 1), `Dia ${index + 1}`]);

  return (
    <label className="mt-2 block rounded-xl bg-amber-500/10 px-3 py-2 text-sm font-semibold text-amber-100">
      {text}
      <select value="" onChange={event => answer(event.target.value)} className={FIELD}>
        <option value="" className={OPTION}>
          Escolha
        </option>
        {options.map(([value, name]) => (
          <option key={value} value={value} className={OPTION}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}

/** What "Alterar" opens: everything the app chose, open to change. */
export function AccountFields({
  setup,
  cards,
  since,
  today,
  onAnswer,
}: {
  setup: AccountSetup;
  cards: CardAccount[];
  /** First day read from the bank: nothing before it can be asked for. */
  since: string;
  today: string;
  onAnswer: (answers: Answers) => void;
}) {
  const hintId = useId();
  const { choice } = setup;
  const { target } = choice;
  const isCard = choice.account.kind === 'card';

  return (
    <div className="mt-3 border-t border-white/8 pt-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={LABEL}>
          {isCard ? 'Vai para o cartão' : 'Vai para o banco'}
          <select value={target} onChange={event => onAnswer({ target: event.target.value })} className={FIELD}>
            <option value="" className={OPTION}>
              Escolha
            </option>
            {isCard
              ? cards.map(card => (
                  <option key={card.id} value={card.id} className={OPTION}>
                    {card.name} ({card.bankName})
                  </option>
                ))
              : BANKS_BY_NAME.map(bank => (
                  <option key={bank.id} value={bank.name} className={OPTION}>
                    {bank.name}
                  </option>
                ))}
            {isCard && (
              <option value={NEW_CARD} className={OPTION}>
                Criar um cartão novo
              </option>
            )}
            <option value={IGNORE} className={OPTION}>
              Não trazer
            </option>
          </select>
        </label>

        {target !== IGNORE && (
          <label className={LABEL}>
            Trazer a partir de
            <input
              type="date"
              value={choice.cutoff}
              min={since}
              max={today}
              onChange={event => onAnswer({ cutoff: event.target.value })}
              aria-describedby={hintId}
              className={FIELD}
            />
          </label>
        )}

        {target === NEW_CARD && (
          <>
            <label className={LABEL}>
              Nome do cartão
              <input value={choice.cardName} onChange={event => onAnswer({ cardName: event.target.value })} className={FIELD} />
            </label>
            <label className={LABEL}>
              Banco emissor
              <select
                value={choice.bankId}
                onChange={event => onAnswer({ bankId: event.target.value, target: NEW_CARD })}
                className={FIELD}
              >
                <option value="" className={OPTION}>
                  Escolha
                </option>
                {BANKS_BY_NAME.map(bank => (
                  <option key={bank.id} value={bank.id} className={OPTION}>
                    {bank.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              Dia do fechamento
              <input
                inputMode="numeric"
                value={choice.closingDay}
                onChange={event => onAnswer({ closingDay: event.target.value })}
                className={FIELD}
              />
            </label>
            <label className={LABEL}>
              Dia do vencimento
              <input
                inputMode="numeric"
                value={choice.dueDay}
                onChange={event => onAnswer({ dueDay: event.target.value })}
                className={FIELD}
              />
            </label>
          </>
        )}
      </div>
      {target !== IGNORE && (
        <p id={hintId} className="mt-2 text-xs leading-5 text-slate-400">
          Nada de antes dessa data entra. O que já está no app não entra de novo.
          {isCard && target !== NEW_CARD && ' Os dias do cartão se mudam na aba Cartão de Crédito.'}
        </p>
      )}
    </div>
  );
}
