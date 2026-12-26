import { useId } from 'react';
import { BANKS } from '../../data/banks';
import { IGNORE, NEW_CARD, accountLabel, suggestCutoffFor } from '../../lib/bank/mapping';
import type { AccountChoice, MappingData } from '../../lib/bank/mapping';
import { PANEL_FIELD } from './CloudUi';

const LABEL = 'block text-xs font-bold uppercase tracking-wide text-slate-400';
const FIELD = `${PANEL_FIELD} mt-1 font-normal normal-case tracking-normal`;

/** Asks, once per account, where it goes and from which day on. */
export function BankMapping({
  choices,
  data,
  onChange,
}: {
  choices: AccountChoice[];
  data: MappingData;
  onChange: (index: number, choice: AccountChoice) => void;
}) {
  return (
    <ul className="mt-3 space-y-3">
      {choices.map((choice, index) => (
        <AccountForm key={choice.account.id} choice={choice} data={data} onChange={next => onChange(index, next)} />
      ))}
    </ul>
  );
}

function AccountForm({
  choice,
  data,
  onChange,
}: {
  choice: AccountChoice;
  data: MappingData;
  onChange: (choice: AccountChoice) => void;
}) {
  const hintId = useId();
  const { account, target } = choice;
  const isCard = account.kind === 'card';
  const update = (patch: Partial<AccountChoice>) => onChange({ ...choice, ...patch });

  function changeTarget(next: string) {
    update({
      target: next,
      cutoff: choice.cutoffEdited ? choice.cutoff : suggestCutoffFor(account, next, data),
    });
  }

  return (
    <li>
      <fieldset className="rounded-xl border border-white/8 bg-slate-950/35 p-3">
        <legend className="px-1 text-sm font-semibold text-slate-100">{accountLabel(account)}</legend>
        {account.name !== account.institution && (
          <p className="text-xs text-slate-400 [overflow-wrap:anywhere]">{account.name}</p>
        )}
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={LABEL}>
            {isCard ? 'Vai para o cartão' : 'Vai para o banco'}
            <select value={target} onChange={event => changeTarget(event.target.value)} className={FIELD}>
              <option value="" className="bg-slate-900">
                Escolha
              </option>
              {isCard &&
                data.cards.map(card => (
                  <option key={card.id} value={card.id} className="bg-slate-900">
                    {card.name} ({card.bankName})
                  </option>
                ))}
              {isCard && (
                <option value={NEW_CARD} className="bg-slate-900">
                  Criar um cartão novo
                </option>
              )}
              {!isCard &&
                BANKS.map(bank => (
                  <option key={bank.id} value={bank.name} className="bg-slate-900">
                    {bank.name}
                  </option>
                ))}
              <option value={IGNORE} className="bg-slate-900">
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
                max={data.today}
                onChange={event => update({ cutoff: event.target.value, cutoffEdited: true })}
                aria-describedby={hintId}
                className={FIELD}
              />
            </label>
          )}

          {target === NEW_CARD && (
            <>
              <label className={LABEL}>
                Nome do cartão
                <input value={choice.cardName} onChange={event => update({ cardName: event.target.value })} className={FIELD} />
              </label>
              <label className={LABEL}>
                Banco emissor
                <select value={choice.bankId} onChange={event => update({ bankId: event.target.value })} className={FIELD}>
                  <option value="" className="bg-slate-900">
                    Escolha
                  </option>
                  {BANKS.map(bank => (
                    <option key={bank.id} value={bank.id} className="bg-slate-900">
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
                  onChange={event => update({ closingDay: event.target.value })}
                  className={FIELD}
                />
              </label>
              <label className={LABEL}>
                Dia do vencimento
                <input
                  inputMode="numeric"
                  value={choice.dueDay}
                  onChange={event => update({ dueDay: event.target.value })}
                  className={FIELD}
                />
              </label>
            </>
          )}
        </div>
        {target !== IGNORE && (
          <p id={hintId} className="mt-2 text-xs leading-5 text-slate-400">
            Nada de antes dessa data entra. A sugestão começa depois do último lançamento que já está no app, para não
            repetir o que você importou por arquivo.
          </p>
        )}
      </fieldset>
    </li>
  );
}
