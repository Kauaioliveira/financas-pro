import { formatCurrency, formatDate } from '../utils/parser';

export interface RecognizedEntry {
  item: { id: string; date: string; description: string };
  match: { date: string; description: string };
  value: number;
}

/**
 * Linhas do arquivo que o app reconheceu no que já veio do banco, com outra descrição. Não
 * entram, a não ser que a pessoa marque: um reconhecimento errado sumiria com um lançamento.
 */
export function RecognizedList({
  items,
  include,
  onChange,
}: {
  items: RecognizedEntry[];
  include: ReadonlySet<string>;
  onChange: (include: ReadonlySet<string>) => void;
}) {
  if (items.length === 0) return null;

  function toggle(id: string, checked: boolean) {
    const next = new Set(include);
    if (checked) next.add(id);
    else next.delete(id);
    onChange(next);
  }

  return (
    <div className="border-b border-white/8 p-4">
      <p className="text-sm font-semibold text-emerald-100">
        {items.length === 1 ? '1 linha já veio do banco' : `${items.length} linhas já vieram do banco`} e não{' '}
        {items.length === 1 ? 'entra' : 'entram'} de novo
      </p>
      <ul
        aria-label="Já vieram do banco"
        className="mt-2 max-h-60 divide-y divide-white/8 overflow-y-auto rounded-xl border border-white/8 bg-slate-950/35"
      >
        {items.map(({ item, match, value }) => (
          <li key={item.id} className="px-3 py-2 text-xs leading-5">
            <p className="flex gap-3 text-slate-100">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {formatDate(item.date)} · {item.description}
              </span>
              <span className="flex-shrink-0 font-mono tabular-nums">{formatCurrency(value)}</span>
            </p>
            <p className="text-slate-400 [overflow-wrap:anywhere]">
              No app: {formatDate(match.date)} · {match.description}
            </p>
            <label className="mt-1 inline-flex cursor-pointer items-center gap-2 text-slate-300">
              <input
                type="checkbox"
                checked={include.has(item.id)}
                onChange={event => toggle(item.id, event.target.checked)}
                className="h-4 w-4 flex-shrink-0 rounded accent-cyan-400"
              />
              Incluir mesmo assim
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
