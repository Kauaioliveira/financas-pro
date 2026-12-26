import type { TransactionType, CategoryRule } from '../types';

const PIX_KEYWORDS = [
  'pix', 'pixenviado', 'pixrecebido', 'pix enviado', 'pix recebido',
  'pix transf', 'pagamento pix',
];

const TRANSFER_KEYWORDS = [
  'transferencia', 'ted', 'doc', 'transf',
  'transferencia enviada', 'transferencia recebida',
];

// Sem "/0": casava com qualquer data ("01/08") e virava boleto em compra de cartão.
const CREDIT_KEYWORDS = [
  'cartao', 'credito', 'fatura',
  'compra cartao', 'parcela', 'parc ',
];

// "COMPRA CARTAO DEBITO" é gasto em conta, não fatura: débito explícito vence cartão.
const EXPLICIT_DEBIT_KEYWORDS = ['debito', 'compra debito'];

const DEBIT_KEYWORDS = [
  ...EXPLICIT_DEBIT_KEYWORDS,
  'pgto', 'pagamento', 'boleto', 'tarifa', 'taxa', 'anuidade',
  'saque', 'iof',
];

export function isInvoicePaymentTransaction(description: string, category?: string): boolean {
  const lowerDescription = (description || '').toLowerCase().trim();
  const lowerCategory = (category || '').toLowerCase().trim();
  return (
    lowerCategory === 'pagamento de fatura' ||
    /pagamento\s+fatura|pagto\s+fatura|pgto\s+fatura|pagamento\s+da\s+fatura/.test(lowerDescription)
  );
}

export function categorizeTransaction(description: string, amount?: number): TransactionType {
  const lower = description.toLowerCase().trim();
  // Dinheiro entrando ("CREDITO SALARIO", "credito em conta") nunca é compra no cartão.
  const isIncoming = amount !== undefined && amount > 0;
  const isExplicitDebit = EXPLICIT_DEBIT_KEYWORDS.some(keyword => lower.includes(keyword));

  if (isInvoicePaymentTransaction(description)) return 'transferencia';
  if (PIX_KEYWORDS.some(keyword => lower.includes(keyword))) return 'pix';
  if (!isIncoming && !isExplicitDebit && CREDIT_KEYWORDS.some(keyword => lower.includes(keyword))) {
    return 'credito';
  }
  if (TRANSFER_KEYWORDS.some(keyword => lower.includes(keyword))) return 'transferencia';
  // Depois de PIX e transferência: o que entra e não tem origem conhecida é entrada,
  // nunca débito (era daí que vinha o selo "Débito" em "CREDITO SALARIO").
  if (isIncoming) return 'entrada';
  if (DEBIT_KEYWORDS.some(keyword => lower.includes(keyword))) return 'debito';

  return 'debito';
}

/**
 * Categoria antiga (sem acento, como ficou gravada no cofre) -> nome atual.
 *
 * Categoria é dado, não rótulo: as transações já importadas guardam o nome que
 * valia na hora da importação. Sem renomear, "Alimentacao" e "Alimentação"
 * viravam duas fatias do mesmo gasto no gráfico e o teto do orçamento deixava
 * de casar. A chave é o nome em minúsculas, então também arruma variações de
 * caixa ("ALIMENTACAO").
 */
const CATEGORY_RENAMES: Record<string, string> = {
  alimentacao: 'Alimentação',
  saude: 'Saúde',
  'conta de agua': 'Conta de Água',
  salario: 'Salário',
};

/** Devolve o nome atual da categoria, ou o próprio nome quando não houve renomeio. */
export function renameLegacyCategory(category: string): string {
  const key = (category || '').trim().toLocaleLowerCase('pt-BR');
  return CATEGORY_RENAMES[key] ?? category;
}

export function getTypeLabel(type: TransactionType): string {
  const labels: Record<TransactionType, string> = {
    debito: 'Débito',
    pix: 'PIX',
    transferencia: 'Transferência',
    credito: 'Crédito',
    entrada: 'Entrada',
  };
  return labels[type];
}

export function getTypeColor(type: TransactionType): string {
  const colors: Record<TransactionType, string> = {
    debito: '#ef4444',
    pix: '#8b5cf6',
    transferencia: '#3b82f6',
    credito: '#f59e0b',
    entrada: '#10b981',
  };
  return colors[type];
}

/** Categorias que as regras automáticas abaixo conhecem (sem "Outros"). */
export const BUILT_IN_CATEGORIES = [
  'Alimentação',
  'Mercado',
  'Transporte',
  'Saúde',
  'Moradia',
  'Conta de Luz',
  'Conta de Água',
  'Internet',
  'Telefone',
  'Entretenimento',
  'Investimentos',
  'Salário',
  'Entrada',
  'Pagamento de Fatura',
];

function applyDynamicRules(lower: string, rules: CategoryRule[]): string | null {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    const match = (rule.matchText || '').toLowerCase().trim();
    if (!match) continue;
    if (lower.includes(match)) return rule.category;
  }
  return null;
}

/**
 * Categoria ao reaplicar as regras. O que a pessoa confirmou sem regra que o repita
 * (descrição genérica demais) não volta para "Outros"; uma regra que case ainda vence.
 * A exceção é o pagamento de fatura reconhecido pelo valor na sincronização com o banco:
 * nem uma regra o devolve para os gastos, porque a fatura já foi contada.
 */
export function reapplyCategory(
  item: { description: string; category: string; categoryConfirmed?: boolean; typeConfirmed?: boolean },
  rules: CategoryRule[]
): string {
  if (item.categoryConfirmed && item.typeConfirmed && isInvoicePaymentTransaction('', item.category)) {
    return item.category;
  }
  const category = guessCategory(item.description, rules);
  return category === 'Outros' && item.categoryConfirmed ? item.category : category;
}

export function guessCategory(description: string, rules?: CategoryRule[]): string {
  const lower = description.toLowerCase();
  const dynamicRules = rules ?? [];
  const dynamicCategory = applyDynamicRules(lower, dynamicRules);
  if (dynamicCategory) return dynamicCategory;

  if (isInvoicePaymentTransaction(description)) return 'Pagamento de Fatura';
  if (/reserva\s+por\s+gastos\s+emergencias/.test(lower)) return 'Investimentos';
  if (/leka\s+leleka/.test(lower)) return 'Mercado';
  if (/viezzer\s+e\s+cia/.test(lower)) return 'Mercado';
  if (/alsomartsupermerc/.test(lower)) return 'Mercado';
  if (/macromix/.test(lower)) return 'Mercado';

  if (/mercado|supermercado|atacad|hortifruti|padaria|acougue/.test(lower)) return 'Alimentação';
  if (/restaurante|lanchonete|ifood|rappi|uber\s?eats|mcdonald|burger/.test(lower)) return 'Alimentação';
  if (/farmacia|drogaria|droga/.test(lower)) return 'Saúde';
  if (/uber|99|taxi|cabify|estacionamento|combustivel|gasolina|etanol|posto/.test(lower)) return 'Transporte';
  if (/netflix|spotify|disney|hbo|amazon|prime|youtube|streaming/.test(lower)) return 'Entretenimento';
  if (/luz|energia|enel|cemig|copel|cpfl|celesc/.test(lower)) return 'Conta de Luz';
  if (/agua|sabesp|copasa|sanepar/.test(lower)) return 'Conta de Água';
  if (/telefone|celular|claro|vivo|tim|oi\s/.test(lower)) return 'Telefone';
  if (/internet|net\s|wifi/.test(lower)) return 'Internet';
  if (/aluguel|condominio|iptu/.test(lower)) return 'Moradia';
  if (/salario|pagamento\s+de\s+salario|holerite/.test(lower)) return 'Salário';
  if (/pix\s*recebido|transferencia\s*recebida|ted\s*recebida|credito\s*em\s*conta/.test(lower)) return 'Entrada';

  return 'Outros';
}
