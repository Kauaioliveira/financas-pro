/**
 * O que cada linha de uma fatura é: compra, estorno ou pagamento. Vale para o arquivo
 * (CSV e PDF) e para a sincronização com o banco, que usam o mesmo modelo de estorno:
 * valor negativo com `refund` (ver `purchaseValue`).
 */

export function plain(text: string): string {
  return text.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
}

/** Recebe o texto já sem acentos (ver `plain`). */
export function isRefundText(plainText: string): boolean {
  return /estorn|devoluc|cancelament|reembols/.test(plainText);
}

/** Pagamento visto no cartão. "Estorno de pagamento" e estornos em geral não são pagamentos. */
export function isCardPaymentText(text: string): boolean {
  const value = plain(text);
  return !isRefundText(value) && /\b(pagamentos?|pagto|pgto)\b/.test(value);
}

/**
 * Palavras que fazem de uma linha um estorno mesmo com o sinal de compra. Mais restrito
 * que `isRefundText`: "taxa de cancelamento" é cobrança.
 */
function saysRefund(plainText: string): boolean {
  if (/^(taxa|tarifa|multa)\b/.test(plainText)) return false;
  return /\bestorn|\bdevolucao\b|\breembolso\b|\bcompra cancelada\b|\bcancelamento (de |da )?compra\b/.test(plainText);
}

/** Linha com sinal contrário ao das compras que é o pagamento da fatura, e não crédito. */
function looksLikePayment(text: string): boolean {
  const value = plain(text);
  if (isRefundText(value)) return false;
  return (
    isCardPaymentText(text) ||
    /\bpag\.? (boleto|efetuado|recebido|deb)|\bdeb(ito)?\.? (em )?(conta|c\/c|autom)|\bboleto\b|\bquitacao\b/.test(value)
  );
}

export interface CardLine {
  description: string;
  /** Com o sinal escrito no arquivo. */
  amount: number;
}

/**
 * Separa compras, estornos e o que não entra. Cada banco usa um sinal para compra, então
 * o sinal das compras é descoberto no próprio arquivo: positivo, a não ser que a maioria
 * das linhas comuns seja negativa e nenhum pagamento venha negativo.
 *
 * Devolve compra com valor positivo e estorno com valor negativo e `refund`.
 */
export function settleCardLines<T extends CardLine>(
  lines: T[],
  isIgnored: (description: string) => boolean,
): Array<T & { refund?: true }> {
  const filled = lines.filter(line => line.amount !== 0);
  const ordinary = filled.filter(
    line => !isIgnored(line.description) && !saysRefund(plain(line.description)) && !looksLikePayment(line.description),
  );
  const negative = ordinary.filter(line => line.amount < 0).length;
  const paymentIsNegative = filled.some(line => line.amount < 0 && isCardPaymentText(line.description));
  const purchaseSign = !paymentIsNegative && negative > ordinary.length - negative ? -1 : 1;

  return filled.flatMap(line => {
    if (isIgnored(line.description)) return [];
    const value = Math.abs(line.amount);
    const opposite = Math.sign(line.amount) !== purchaseSign;
    if (opposite && looksLikePayment(line.description)) return [];
    if (opposite || saysRefund(plain(line.description))) {
      return [{ ...line, amount: -value, refund: true as const }];
    }
    return [{ ...line, amount: value }];
  });
}
