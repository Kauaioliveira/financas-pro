export type BankCategory = 'Digitais' | 'Carteiras' | 'Tradicionais' | 'Outros';

export type BankInfo = {
  id: string;
  name: string;
  category: BankCategory;
  color: string;
  letter: string;
};

/** The way out for a bank that is not in the list. It is never recognized on its own. */
export const OTHER_BANK_ID = 'outro';

/**
 * The name is saved in the transactions and cards of the person: never change one, only add. The
 * first is the default of a new card. The code of each bank is in lib/bank/identify.ts.
 */
export const BANKS: BankInfo[] = [
  { id: 'neon', name: 'Neon', category: 'Digitais', color: '#00c8ff', letter: 'N' },
  { id: 'mercado_pago', name: 'Mercado Pago', category: 'Carteiras', color: '#009ee3', letter: 'MP' },
  { id: 'banrisul', name: 'Banrisul', category: 'Tradicionais', color: '#004a93', letter: 'B' },
  { id: 'nubank', name: 'Nubank', category: 'Digitais', color: '#8a05be', letter: 'Nu' },
  { id: 'itau', name: 'Itaú', category: 'Tradicionais', color: '#ff6a00', letter: 'I' },
  { id: 'bradesco', name: 'Bradesco', category: 'Tradicionais', color: '#cc092f', letter: 'Br' },
  { id: 'santander', name: 'Santander', category: 'Tradicionais', color: '#ec0000', letter: 'S' },
  { id: 'caixa', name: 'Caixa', category: 'Tradicionais', color: '#005ca9', letter: 'CX' },
  { id: 'bb', name: 'Banco do Brasil', category: 'Tradicionais', color: '#f2d600', letter: 'BB' },
  { id: 'inter', name: 'Inter', category: 'Digitais', color: '#ff7a00', letter: 'In' },
  { id: 'picpay', name: 'PicPay', category: 'Carteiras', color: '#0e8044', letter: 'PP' },
  { id: 'c6', name: 'C6 Bank', category: 'Digitais', color: '#2b2b2b', letter: 'C6' },
  { id: 'pagbank', name: 'PagBank', category: 'Carteiras', color: '#1a7f4b', letter: 'Pg' },
  { id: 'next', name: 'Next', category: 'Digitais', color: '#0a7d3c', letter: 'Nx' },
  { id: 'will', name: 'Will Bank', category: 'Digitais', color: '#8a6500', letter: 'W' },
  { id: 'digio', name: 'Digio', category: 'Digitais', color: '#003b71', letter: 'Dg' },
  { id: 'original', name: 'Banco Original', category: 'Digitais', color: '#00805a', letter: 'Or' },
  { id: 'btg', name: 'BTG Pactual', category: 'Digitais', color: '#0b2a5b', letter: 'BTG' },
  { id: 'xp', name: 'XP', category: 'Digitais', color: '#1c1c1c', letter: 'XP' },
  { id: 'pan', name: 'Banco Pan', category: 'Digitais', color: '#0077b8', letter: 'Pan' },
  { id: 'bv', name: 'Banco BV', category: 'Tradicionais', color: '#1f4fd8', letter: 'BV' },
  { id: 'safra', name: 'Safra', category: 'Tradicionais', color: '#1b3664', letter: 'Sf' },
  { id: 'sofisa', name: 'Sofisa', category: 'Digitais', color: '#00736b', letter: 'So' },
  { id: 'daycoval', name: 'Daycoval', category: 'Tradicionais', color: '#0a4d8c', letter: 'D' },
  { id: 'bmg', name: 'BMG', category: 'Tradicionais', color: '#c94a00', letter: 'BMG' },
  { id: 'mercantil', name: 'Banco Mercantil', category: 'Tradicionais', color: '#0a5cab', letter: 'Me' },
  { id: 'agibank', name: 'Agibank', category: 'Digitais', color: '#0061d5', letter: 'Ag' },
  { id: 'bs2', name: 'BS2', category: 'Digitais', color: '#2a3fd0', letter: 'BS2' },
  { id: 'stone', name: 'Stone', category: 'Carteiras', color: '#00803e', letter: 'St' },
  { id: 'magalupay', name: 'MagaluPay', category: 'Carteiras', color: '#0072d6', letter: 'Mg' },
  { id: 'cora', name: 'Cora', category: 'Digitais', color: '#d6336c', letter: 'Co' },
  { id: 'asaas', name: 'Asaas', category: 'Digitais', color: '#0a5bd8', letter: 'As' },
  { id: 'efi', name: 'Efí Bank', category: 'Digitais', color: '#b8530a', letter: 'Ef' },
  { id: 'sumup', name: 'SumUp', category: 'Carteiras', color: '#1f2a37', letter: 'Su' },
  { id: 'infinitepay', name: 'InfinitePay', category: 'Carteiras', color: '#5b2fd6', letter: 'IP' },
  { id: 'meutudo', name: 'meutudo', category: 'Digitais', color: '#c2185b', letter: 'mt' },
  { id: 'crefisa', name: 'Crefisa', category: 'Tradicionais', color: '#0b56a4', letter: 'Cf' },
  { id: 'digimais', name: 'Digimais', category: 'Digitais', color: '#0f766e', letter: 'D+' },
  { id: 'semear', name: 'Banco Semear', category: 'Tradicionais', color: '#4d7c0f', letter: 'Se' },
  { id: 'rendimento', name: 'Banco Rendimento', category: 'Tradicionais', color: '#a4510b', letter: 'Re' },
  { id: 'inbursa', name: 'Banco Inbursa', category: 'Tradicionais', color: '#7a1f3d', letter: 'Ib' },
  { id: 'citibank', name: 'Citibank', category: 'Tradicionais', color: '#0f5fae', letter: 'Ci' },
  { id: 'sicoob', name: 'Sicoob', category: 'Tradicionais', color: '#00706b', letter: 'Sb' },
  { id: 'sicredi', name: 'Sicredi', category: 'Tradicionais', color: '#2f7d1f', letter: 'Si' },
  { id: 'ailos', name: 'Ailos', category: 'Tradicionais', color: '#00759a', letter: 'Ai' },
  { id: 'cresol', name: 'Cresol', category: 'Tradicionais', color: '#b45309', letter: 'Cr' },
  { id: 'unicred', name: 'Unicred', category: 'Tradicionais', color: '#0b6b4f', letter: 'Un' },
  { id: 'brb', name: 'BRB', category: 'Tradicionais', color: '#0067b1', letter: 'BRB' },
  { id: 'banestes', name: 'Banestes', category: 'Tradicionais', color: '#0054a6', letter: 'Bs' },
  { id: 'banpara', name: 'Banpará', category: 'Tradicionais', color: '#c8102e', letter: 'Bp' },
  { id: 'banese', name: 'Banese', category: 'Tradicionais', color: '#00793a', letter: 'Be' },
  { id: 'bnb', name: 'Banco do Nordeste', category: 'Tradicionais', color: '#a6192e', letter: 'BN' },
  { id: 'basa', name: 'Banco da Amazônia', category: 'Tradicionais', color: '#1f7a3d', letter: 'BA' },
  { id: 'recargapay', name: 'RecargaPay', category: 'Carteiras', color: '#0a66e0', letter: 'RP' },
  { id: 'nomad', name: 'Nomad', category: 'Digitais', color: '#4a3b00', letter: 'No' },
  { id: 'wise', name: 'Wise', category: 'Digitais', color: '#1f5c14', letter: 'Wi' },
  { id: 'porto', name: 'Porto Bank', category: 'Digitais', color: '#0066c8', letter: 'Po' },
  { id: 'carrefour', name: 'Banco Carrefour', category: 'Outros', color: '#1557a6', letter: 'Ca' },
  { id: 'riachuelo', name: 'Midway (Riachuelo)', category: 'Outros', color: '#1f1f1f', letter: 'Ri' },
  { id: 'renner', name: 'Realize (Renner)', category: 'Outros', color: '#c8102e', letter: 'Rn' },
  { id: OTHER_BANK_ID, name: 'Outro banco', category: 'Outros', color: '#475569', letter: '?' },
];

/** The order of every list on screen: alphabetical, with "Outro banco" at the end. */
export const BANKS_BY_NAME: BankInfo[] = [...BANKS].sort(
  (a, b) =>
    Number(a.id === OTHER_BANK_ID) - Number(b.id === OTHER_BANK_ID) || a.name.localeCompare(b.name, 'pt-BR'),
);

