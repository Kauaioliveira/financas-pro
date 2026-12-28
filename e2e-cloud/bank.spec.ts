import { test, expect } from '@playwright/test';
import type { Browser, Page } from '@playwright/test';
import { handleBank } from '../functions/api/bank';
import type { Dependencies } from '../functions/api/bank';
import { MockSupabase, MOCK_SUPABASE_URL } from './mockSupabase';

/**
 * The bank sync on screen. /api/bank runs the real function code; Supabase and Pluggy are
 * simulated, so no real call is made and every id and name here is made up.
 */
const EMAIL = 'dono@exemplo.com';
const PASSWORD = 'girafa azul come pastel';
const ITEM = '11111111-1111-4111-8111-111111111111';
const BANK_ACCOUNT = '22222222-2222-4222-8222-222222222222';
const CARD_ACCOUNT = '33333333-3333-4333-8333-333333333333';
const BILL = '44444444-4444-4444-8444-444444444444';
/** Browser clock, so months and suggested dates do not depend on when the test runs. */
const NOW = '2026-12-15T15:00:00Z';

interface Entry {
  id: string;
  date: string;
  description: string;
  amount: number;
  status: 'PENDING' | 'POSTED';
  creditCardMetadata?: { billId: string } | null;
}

const entry = (id: string, day: string, description: string, amount: number, extra: Partial<Entry> = {}): Entry => ({
  id,
  date: `${day}T15:00:00.000Z`,
  description,
  amount,
  status: 'POSTED',
  ...extra,
});

/** What Pluggy would have about this person. Tests change it between two syncs. */
class FakePluggy {
  item: Record<string, unknown> = {
    id: ITEM,
    status: 'UPDATED',
    lastUpdatedAt: '2026-12-15T09:00:00.000Z',
    consentExpiresAt: '2027-11-01T00:00:00.000Z',
    connector: { name: 'Nubank' },
    error: null,
  };
  transactions: Record<string, Entry[]> = {
    [BANK_ACCOUNT]: [
      entry('b1', '2026-12-05', 'SALARIO EMPRESA', 3000),
      entry('b2', '2026-12-06', 'COMPRA CARTAO PADARIA', -45),
      entry('b3', '2026-11-18', 'BOLETO 998877', -262.5),
      entry('b4', '2026-12-28', 'CONTA AGENDADA', -90, { status: 'PENDING' }),
    ],
    [CARD_ACCOUNT]: [
      entry('c1', '2026-11-05', 'MERCADO CENTRAL', 300, { creditCardMetadata: { billId: BILL } }),
      entry('c2', '2026-11-08', 'ESTORNO LOJA', -50, { creditCardMetadata: { billId: BILL } }),
      entry('c3', '2026-11-17', 'Pagamento recebido', -262.5),
      entry('c4', '2026-12-05', 'ZZ QUALQUER', 100),
      entry('c5', '2026-12-12', 'LOJA ABC', 80, { status: 'PENDING' }),
      entry('c6', '2026-12-13', 'POSTO SETE', 60, { status: 'PENDING' }),
    ],
  };
  bills = [
    {
      id: BILL,
      dueDate: '2026-11-17T00:00:00.000Z',
      totalAmount: 262.5,
      payments: [{ paymentDate: '2026-11-17T00:00:00.000Z', amount: 262.5 }],
    },
  ];
  accounts: Array<Record<string, unknown>> = [
    { id: BANK_ACCOUNT, type: 'BANK', subtype: 'CHECKING_ACCOUNT', name: 'Conta', number: '0001/99876-5', creditData: null },
    { id: CARD_ACCOUNT, type: 'CREDIT', subtype: 'CREDIT_CARD', name: 'Cartão Roxo', number: '1234', creditData: { balanceDueDate: '2026-12-17T00:00:00.000Z', balanceCloseDate: null } },
  ];
  calls: string[] = [];

  answer(url: URL): Response {
    this.calls.push(url.pathname);
    const accountId = url.searchParams.get('accountId') ?? '';
    switch (url.pathname) {
      case '/auth':
        return Response.json({ apiKey: 'chave-falsa' });
      case `/items/${ITEM}`:
        return Response.json(this.item);
      case '/accounts':
        return Response.json({ results: this.accounts });
      case '/v2/transactions': {
        // Two pages, with a cursor that breaks if it is not escaped on the way.
        const from = url.searchParams.get('dateFrom') ?? '';
        const all = (this.transactions[accountId] ?? []).filter(item => item.date.slice(0, 10) >= from);
        const after = url.searchParams.get('after');
        if (after === null && all.length > 2) {
          return Response.json({ results: all.slice(0, 2), next: `?accountId=${accountId}&after=${encodeURIComponent('p2+/=&x')}` });
        }
        return Response.json({ results: after === 'p2+/=&x' ? all.slice(2) : all, next: null });
      }
      case '/bills':
        return Response.json({ page: 1, totalPages: 1, results: this.bills });
      default:
        return Response.json({}, { status: 404 });
    }
  }
}

async function openApp(browser: Browser, { owner = true } = {}) {
  const server = new MockSupabase();
  const pluggy = new FakePluggy();
  const context = await browser.newContext();
  await server.install(context);
  const deps: Dependencies = {
    fetch: async input => {
      const url = new URL(String(input));
      if (url.host === 'api.pluggy.ai') return pluggy.answer(url);
      const user = [...server.users.values()][0];
      return Response.json({ id: user.id, user_metadata: user.metadata });
    },
  };
  await context.route('**/api/bank', async route => {
    const request = route.request();
    const response = await handleBank(
      new Request(request.url(), { method: 'POST', headers: await request.allHeaders(), body: request.postData() }),
      {
        VITE_SUPABASE_URL: MOCK_SUPABASE_URL,
        VITE_SUPABASE_ANON_KEY: 'sb_publishable_e2e_mock',
        PLUGGY_CLIENT_ID: 'falso',
        PLUGGY_CLIENT_SECRET: 'falso',
        PLUGGY_ITEM_IDS: ITEM,
        BANK_OWNER_USER_ID: owner ? [...server.users.values()][0].id : 'outra-pessoa',
      },
      deps,
    );
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  const page = await context.newPage();
  await page.clock.setFixedTime(new Date(NOW));
  await page.goto('/');
  await openAccount(page, server);
  return { page, context, server, pluggy };
}

async function openAccount(page: Page, server: MockSupabase) {
  await page.getByRole('button', { name: /criar conta/i }).click();
  await page.getByLabel('Seu nome').fill('Dono');
  await page.getByLabel('E-mail', { exact: true }).fill(EMAIL);
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD);
  await page.getByLabel('Confirmar senha').fill(PASSWORD);
  await page.getByRole('checkbox', { name: /li e aceito os termos do beta/i }).check();
  await page.getByRole('checkbox', { name: /transferência internacional/i }).check();
  await page.getByRole('button', { name: /^criar conta$/i }).click();
  await expect(page.getByRole('heading', { name: /confirme seu e-mail/i })).toBeVisible({ timeout: 20_000 });
  server.confirm(EMAIL);
  await page.getByRole('button', { name: /já confirmei, entrar/i }).click();
  await page.getByLabel('Senha', { exact: true }).fill(PASSWORD);
  await page.getByRole('button', { name: /^entrar$/i }).click();

  await expect(page.locator('[data-kit-word]')).toHaveCount(12, { timeout: 20_000 });
  const words = await page.locator('[data-kit-word]').allInnerTexts();
  await page.getByRole('button', { name: /já guardei, confirmar palavras/i }).click();
  for (const input of await page.getByRole('textbox', { name: /palavra nº/i }).all()) {
    await input.fill(words[Number(await input.getAttribute('data-position')) - 1]);
  }
  await page.getByRole('button', { name: /^confirmar palavras$/i }).click();
  await page.getByRole('button', { name: /começar vazio/i }).click();
  await expect(page.getByText(/central financeira/i)).toBeVisible({ timeout: 20_000 });
}

async function goTo(page: Page, tab: RegExp) {
  await page.getByRole('navigation').getByRole('button', { name: tab }).click();
}

const panelOf = (page: Page) => page.getByRole('region', { name: 'Sincronizar com o banco' });

async function expectMonth(page: Page, month: string, cards: Record<string, string>) {
  await goTo(page, /painel|dashboard/i);
  await page.locator('select.dashboard-select').first().selectOption(month);
  for (const [label, value] of Object.entries(cards)) {
    const card = page.locator('article.metric-card').filter({ has: page.getByText(label, { exact: true }) });
    await expect(card).toContainText(value);
  }
}

/** Nothing in the panel may be wider than a small phone. */
async function expectFitsPhone(page: Page) {
  const size = page.viewportSize()!;
  await page.setViewportSize({ width: 375, height: 740 });
  const overflow = await panelOf(page).evaluate(panel => ({
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    panel: panel.scrollWidth - panel.clientWidth,
  }));
  expect(overflow).toEqual({ page: 0, panel: 0 });
  await page.setViewportSize(size);
}

/** Turns it on and syncs for the first time, up to the preview. Nothing has to be filled in. */
async function firstPreview(page: Page) {
  await goTo(page, /importar/i);
  const panel = panelOf(page);
  await panel.getByRole('checkbox', { name: /li e concordo/i }).check();
  await panel.getByRole('button', { name: /ligar a sincronização/i }).click();
  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await expect(panel.getByText(/nada foi gravado ainda/i)).toBeVisible();
  return panel;
}

async function importStatement(page: Page, lines: string[]) {
  await goTo(page, /importar/i);
  await expect(page.getByRole('heading', { name: /selecione o banco/i })).toBeVisible();
  const choose = page.getByRole('button', { name: /^escolher$/i });
  // The last bank is remembered: only the first import asks for it.
  if (await choose.isVisible()) {
    await choose.click();
    await page.getByRole('button', { name: /nubank/i }).first().click();
  }
  await page.getByLabel('Selecionar arquivo para importar').setInputFiles({
    name: 'extrato.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(['Data;Descrição;Valor', ...lines].join('\n'), 'utf8'),
  });
  await expect(page.getByRole('button', { name: /^importar$/i })).toBeVisible();
}

test('banco: primeiro uso, segunda sincronização sem repetir e autorização vencida', async ({ browser }) => {
  const { page, context, server, pluggy } = await openApp(browser);
  await goTo(page, /importar/i);
  const panel = panelOf(page);

  // Off by default: it explains, asks for the acceptance and calls nobody.
  await expect(panel).toContainText(/a pluggy, empresa que presta o serviço de open finance, vê e guarda/i);
  const turnOn = panel.getByRole('button', { name: /ligar a sincronização/i });
  await expect(turnOn).toBeDisabled();
  await expectFitsPhone(page);
  await panel.getByRole('checkbox', { name: /li e concordo/i }).check();
  await turnOn.click();
  expect(pluggy.calls).toEqual([]);

  // Straight to the preview: nothing to fill in, and nothing saved yet.
  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await expect(panel.getByText(/nada foi gravado ainda/i)).toBeVisible();
  const account = panel.getByRole('group', { name: 'Conta Nubank final 8765' });
  const card = panel.getByRole('group', { name: 'Cartão Nubank final 1234' });
  await expect(account).toContainText('Vai para Nubank · a partir de 01/10');
  await expect(card).toContainText('Cartão novo "Nubank final 1234" · fecha dia 10 · vence dia 17 · a partir de 01/10');
  await expect(card).toContainText('Fechamento estimado');
  await expect(panel.getByRole('textbox')).toHaveCount(0);
  await expect(panel.getByRole('combobox')).toHaveCount(0);
  await expectFitsPhone(page);

  // Everything the app chose may be changed.
  await card.getByRole('button', { name: 'Alterar' }).click();
  await expect(card.getByLabel('Vai para o cartão')).toHaveValue('new-card');
  await expect(card.getByLabel('Dia do fechamento')).toHaveValue('10');
  await card.getByLabel('Dia do fechamento').fill('');
  await expect(panel.getByRole('alert')).toContainText(/dias de fechamento e de vencimento/i);
  await card.getByLabel('Dia do fechamento').fill('10');
  await expectFitsPhone(page);
  await card.getByRole('button', { name: 'Alterar' }).click();

  await expect(panel).toContainText('1 entrada: R$ 3.000,00 · 2 saídas: R$ 307,50');
  await expect(panel).toContainText('4 compras: R$ 540,00 · 1 estorno: R$ 50,00 · 2 provisórias');
  await expect(panel).toContainText('Vence em 17/11/2026: R$ 262,50');
  await expect(panel).toContainText('1 pagamento de fatura reconhecido no cartão');
  await expect(panel).toContainText('1 agendado');
  await expect(panel.getByRole('checkbox', { name: /BOLETO 998877.*Pagamento de fatura/ })).toBeChecked();
  await expectFitsPhone(page);
  const vault = () => [...server.vaults.values()][0];
  const versionBefore = vault().version;
  await panel.getByRole('button', { name: 'Adicionar 8 lançamentos' }).click();
  await expect(panel).toContainText('3 lançamentos da conta, 4 compras no cartão, 1 estorno, 1 fatura oficial');
  await expect.poll(() => vault().version, { timeout: 20_000 }).toBeGreaterThan(versionBefore);

  // November: only the official invoice. Its payment left the account and does not count again.
  await expectMonth(page, '2026-11', { 'Faturas no mês': 'R$ 262,50', 'Saídas em conta': 'R$ 0,00' });
  await expectMonth(page, '2026-12', { 'Entradas': 'R$ 3.000,00', 'Faturas no mês': 'R$ 100,00', 'Saídas em conta': 'R$ 45,00' });
  await expectMonth(page, '2027-01', { 'Faturas no mês': 'R$ 140,00' });
  await goTo(page, /cartão/i);
  await page.getByRole('button', { name: /Vence em 17\/11\/2026/i }).click();
  await expect(page.getByText('Ajustes da fatura').last()).toBeVisible();
  await expect(page.getByText('-R$ 50,00').first()).toBeVisible();

  // The bank settles one purchase with the same id, another with a new one, and adds a third.
  pluggy.transactions[CARD_ACCOUNT] = [
    ...pluggy.transactions[CARD_ACCOUNT].slice(0, 4),
    entry('c5', '2026-12-12', 'LOJA ABC', 81),
    entry('c6-novo', '2026-12-13', 'POSTO SETE LTDA', 62),
    entry('c7', '2026-12-14', 'FARMACIA NOVA', 20),
  ];
  await goTo(page, /importar/i);
  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Adicionar 2 lançamentos' })).toBeVisible();
  await expect(panel).toContainText('1 lançamento atualizado');
  await expect(panel).toContainText('1 provisória que o banco não traz mais sai');
  await panel.getByRole('button', { name: 'Adicionar 2 lançamentos' }).click();
  await expectMonth(page, '2026-11', { 'Faturas no mês': 'R$ 262,50', 'Saídas em conta': 'R$ 0,00' });
  await expectMonth(page, '2027-01', { 'Faturas no mês': 'R$ 163,00' });

  // Expired: the panel says it, and nothing leaves the app even with an empty answer.
  pluggy.item = { ...pluggy.item, status: 'LOGIN_ERROR', error: { code: 'USER_AUTHORIZATION_EXPIRED' } };
  pluggy.transactions = {};
  pluggy.bills = [];
  await goTo(page, /importar/i);
  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Avisos' })).toContainText(/autorização venceu/i);
  await panel.getByRole('button', { name: 'Concluir' }).click();
  await expect(panel).toContainText(/nada novo/i);
  await expectMonth(page, '2026-11', { 'Faturas no mês': 'R$ 262,50' });
  await expectMonth(page, '2027-01', { 'Faturas no mês': 'R$ 163,00' });

  // Turning it off.
  await goTo(page, /importar/i);
  await panel.getByRole('button', { name: 'Desligar' }).click();
  await expect(panel).toContainText(/desligado/i);
  expect([...server.users.values()][0].metadata.bank_consent_version).toBeNull();
  await context.close();
});

test('banco: o que foi desmarcado não volta, e o que sobra leva à IA', async ({ browser }) => {
  const { page, context } = await openApp(browser);
  const panel = await firstPreview(page);
  await panel.getByRole('checkbox', { name: /ZZ QUALQUER/ }).uncheck();
  await panel.getByRole('button', { name: 'Adicionar 7 lançamentos' }).click();

  await expect(panel).toContainText(/ficaram em "Outros"/);
  await panel.getByRole('button', { name: 'Organizar com IA' }).click();
  await expect(page.getByRole('region', { name: /organizar "outros" com ia/i })).toBeVisible();

  await goTo(page, /importar/i);
  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await expect(panel.getByRole('button', { name: 'Concluir' })).toBeVisible();
  await expect(panel).toContainText('1 que você já tinha tirado');
  // "Alterar" reads the linked account again and shows its fields, "Não trazer" among them.
  const card = panel.getByRole('group', { name: 'Cartão Nubank final 1234' });
  await card.getByRole('button', { name: 'Alterar' }).click();
  await card.getByLabel('Vai para o cartão').selectOption('ignore');
  await expect(card).toContainText('Não trazer');
  await panel.getByRole('button', { name: 'Concluir' }).click();
  await expectMonth(page, '2026-11', { 'Faturas no mês': 'R$ 262,50' });
  await context.close();
});

/** Three closed bills whose purchases show that the card closes on the 3rd and is due on the 10th. */
function threeBills(pluggy: FakePluggy) {
  const [october, november, december] = ['10', '11', '12'].map(month => `55555555-5555-4555-8555-5555555555${month}`);
  const bought = (id: string, day: string, value: number, billId: string) =>
    entry(id, day, `LOJA ${id}`, value, { creditCardMetadata: { billId } });
  pluggy.transactions = {
    [BANK_ACCOUNT]: [entry('b1', '2026-12-05', 'SALARIO EMPRESA', 3000)],
    [CARD_ACCOUNT]: [
      bought('o1', '2026-09-10', 60, october),
      bought('o2', '2026-10-02', 40, october),
      bought('n1', '2026-10-04', 30, november),
      bought('n2', '2026-11-03', 40, november),
      bought('d1', '2026-11-04', 50, december),
      bought('d2', '2026-12-01', 40, december),
      entry('a1', '2026-12-12', 'LOJA NOVA', 25, { status: 'PENDING' }),
    ],
  };
  pluggy.bills = [
    { id: october, dueDate: '2026-10-10T00:00:00.000Z', totalAmount: 100, payments: [] },
    { id: november, dueDate: '2026-11-10T00:00:00.000Z', totalAmount: 70, payments: [] },
    { id: december, dueDate: '2026-12-10T00:00:00.000Z', totalAmount: 90, payments: [] },
  ];
}

test('banco: sem saber o banco pergunta uma vez só, e o dia digitado só muda se a pessoa aceitar', async ({ browser }) => {
  test.slow();
  const { page, context, pluggy } = await openApp(browser);
  pluggy.item = { ...pluggy.item, connector: { name: 'MeuPluggy' } };
  pluggy.accounts = [
    { id: BANK_ACCOUNT, type: 'BANK', name: 'Conta', number: '0001/99876-5', creditData: null },
    { id: CARD_ACCOUNT, type: 'CREDIT', name: 'platinum', number: '5678', creditData: { balanceDueDate: '2027-01-10T00:00:00.000Z', balanceCloseDate: null } },
  ];
  threeBills(pluggy);

  // A card registered before, with a closing day the purchases contradict.
  await goTo(page, /cartão/i);
  await page.getByRole('button', { name: 'Novo cartão' }).click();
  await page.getByPlaceholder('Ex: Neon principal').fill('Cartão Roxo');
  await page.getByLabel('Banco emissor').selectOption('nubank');
  await page.getByLabel('Dia de fechamento').fill('20');
  await page.getByLabel('Dia de vencimento').fill('10');
  await page.getByRole('button', { name: 'Salvar cartão' }).click();

  const panel = await firstPreview(page);
  const account = panel.getByRole('group', { name: /^Conta/ });
  const card = panel.getByRole('group', { name: /^Cartão/ });
  await expect(panel).toContainText('Responda o que falta acima para continuar.');
  await expect(panel.getByRole('button', { name: /^(Concluir|Adicionar)/ })).toHaveCount(0);
  await expect(card.getByLabel('De qual banco é este cartão?')).toBeVisible();
  await expectFitsPhone(page);

  // One answer serves both, and the card of that bank is the one already here.
  await account.getByLabel('De qual banco é esta conta?').selectOption('nubank');
  await expect(panel.getByRole('combobox')).toHaveCount(0);
  await expect(card).toContainText('Cartão Roxo · fecha dia 20 · vence dia 10');

  const suggestion = card.getByRole('checkbox', { name: /Usar dia 3\./ });
  await expect(suggestion).not.toBeChecked();
  await suggestion.check();
  await expect(card).toContainText('fecha dia 3 · vence dia 10');
  await expectFitsPhone(page);
  await panel.getByRole('button', { name: /^Adicionar \d+ lançamentos$/ }).click();
  await expect(panel).toContainText('compras no cartão');

  // Accepted: it is not suggested again.
  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await expect(card).toContainText('fecha dia 3 · vence dia 10');
  await expect(card.getByRole('checkbox', { name: /Usar dia/ })).toHaveCount(0);
  await context.close();
});

test('banco: MeuPluggy, sem data de fechamento, nada a preencher', async ({ browser }) => {
  const { page, context, server, pluggy } = await openApp(browser);
  // The connector does not say the bank; the checking account has its code. No card says anything.
  pluggy.item = { ...pluggy.item, connector: { name: 'MeuPluggy' } };
  pluggy.accounts = [
    { id: BANK_ACCOUNT, type: 'BANK', name: 'Conta', number: '0001/99876-5', bankData: { transferNumber: '260/0001/99876-5' }, creditData: null },
    { id: CARD_ACCOUNT, type: 'CREDIT', name: 'platinum', number: '5678', creditData: { balanceDueDate: '2027-01-10T00:00:00.000Z', balanceCloseDate: null } },
  ];
  threeBills(pluggy);

  const panel = await firstPreview(page);
  const card = panel.getByRole('group', { name: 'Cartão Nubank final 5678' });
  await expect(card).toContainText('Cartão novo "Nubank final 5678" · fecha dia 3 · vence dia 10 · a partir de 01/10');
  await expect(card).toContainText('Fechamento deduzido das compras · vencimento do banco');
  await expect(panel.getByRole('textbox')).toHaveCount(0);
  await expect(panel.getByRole('combobox')).toHaveCount(0);
  await expectFitsPhone(page);
  const vault = () => [...server.vaults.values()][0];
  const versionBefore = vault().version;
  await panel.getByRole('button', { name: 'Adicionar 7 lançamentos' }).click();
  await expect(panel).toContainText('6 compras no cartão');
  await expect.poll(() => vault().version, { timeout: 20_000 }).toBeGreaterThan(versionBefore);
  await expectMonth(page, '2026-12', { 'Faturas no mês': 'R$ 90,00', 'Entradas': 'R$ 3.000,00' });
  await expectMonth(page, '2027-01', { 'Faturas no mês': 'R$ 25,00' });

  // The next time nothing is asked either, and nothing repeats.
  await goTo(page, /importar/i);
  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await expect(card).toContainText('Cartão Nubank final 5678 · fecha dia 3 · vence dia 10 · a partir de 01/10');
  await expect(panel.getByRole('button', { name: 'Concluir' })).toBeEnabled();
  await context.close();
});

test('banco: PicPay entra sem perguntas, e quem tinha respondido "Não trazer" muda de ideia', async ({ browser }) => {
  test.slow();
  const { page, context, pluggy } = await openApp(browser);
  pluggy.item = { ...pluggy.item, connector: { name: 'MeuPluggy' } };
  pluggy.accounts = [
    { id: BANK_ACCOUNT, type: 'BANK', name: 'Conta', number: '0001/99876-5', bankData: { transferNumber: '380/0001/99876-5' }, creditData: null },
    { id: CARD_ACCOUNT, type: 'CREDIT', name: 'gold', number: '5678', creditData: { balanceDueDate: '2027-01-10T00:00:00.000Z', balanceCloseDate: null } },
  ];
  threeBills(pluggy);

  const panel = await firstPreview(page);
  const account = panel.getByRole('group', { name: 'Conta PicPay final 8765' });
  const card = panel.getByRole('group', { name: 'Cartão PicPay final 5678' });
  await expect(account).toContainText('Vai para PicPay · a partir de 01/10');
  await expect(card).toContainText('Cartão novo "PicPay final 5678" · fecha dia 3 · vence dia 10');
  await expect(panel.getByRole('combobox')).toHaveCount(0);
  await expectFitsPhone(page);
  await panel.getByRole('button', { name: 'Cancelar' }).click();

  // A connection that answers with nothing says so.
  const found = pluggy.accounts;
  pluggy.accounts = [];
  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await expect(panel.getByRole('list', { name: 'Avisos' })).toContainText(
    'MeuPluggy: a Pluggy não trouxe nenhuma conta nem cartão desta conexão.',
  );
  await panel.getByRole('button', { name: 'Cancelar' }).click();
  await panel.getByText('Como trazer outro banco').click();
  await expect(panel.getByRole('link', { name: 'passport.pluggy.ai' })).toBeVisible();
  await expectFitsPhone(page);

  // The account is left out first, and brought in the next sync.
  pluggy.accounts = found;
  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await account.getByRole('button', { name: 'Alterar' }).click();
  await expect(account.getByLabel('Vai para o banco').getByRole('option', { name: 'Outro banco' })).toHaveCount(1);
  await account.getByLabel('Vai para o banco').selectOption('ignore');
  await panel.getByRole('button', { name: 'Adicionar 6 lançamentos' }).click();
  await expect(panel).toContainText('6 compras no cartão');

  await panel.getByRole('button', { name: 'Sincronizar', exact: true }).click();
  await expect(account).toContainText('Não trazer');
  await account.getByRole('button', { name: 'Alterar' }).click();
  await account.getByLabel('Vai para o banco').selectOption('PicPay');
  await expect(account).toContainText('Vai para PicPay · a partir de 01/10');
  await panel.getByRole('button', { name: 'Adicionar 1 lançamento' }).click();
  await expect(panel).toContainText('1 lançamento da conta');
  await expectMonth(page, '2026-12', { 'Entradas': 'R$ 3.000,00', 'Faturas no mês': 'R$ 90,00' });

  // The list for files has it too, and the search ignores accents.
  await goTo(page, /importar/i);
  await page.getByRole('button', { name: /^escolher$/i }).click();
  await page.getByPlaceholder('Buscar banco...').fill('efi');
  await expect(page.getByTitle('Selecionar Efí Bank')).toBeVisible();
  await page.getByPlaceholder('Buscar banco...').fill('picpay');
  await page.getByTitle('Selecionar PicPay').click();
  await expect(page.getByPlaceholder('Buscar banco...')).toHaveCount(0);
  await context.close();
});

test('banco: o que já veio de arquivo é reconhecido, e o arquivo depois do banco não duplica', async ({ browser }) => {
  test.slow();
  const { page, context } = await openApp(browser);
  await importStatement(page, ['04/12/2026;Salário digitado;3000,00', '04/12/2026;Padaria da esquina;-45,00']);
  await page.getByRole('button', { name: /^importar$/i }).click();

  const panel = await firstPreview(page);
  const account = panel.getByRole('group', { name: 'Conta Nubank final 8765' });
  await expect(account).toContainText('a partir de 05/12');
  await expect(account).toContainText('2 reconhecidos no que já estava no app: não entram de novo');
  const recognized = account.getByRole('list', { name: /^Reconhecidos/ });
  await expect(recognized).toContainText('SALARIO EMPRESA');
  await expect(recognized).toContainText('No app: 04/12/2026 · Salário digitado');
  await expectFitsPhone(page);

  // Visible and reversible.
  await expect(panel.getByRole('button', { name: 'Adicionar 5 lançamentos' })).toBeVisible();
  const salary = recognized.getByRole('listitem').filter({ hasText: 'SALARIO EMPRESA' });
  await salary.getByRole('checkbox', { name: 'É outro lançamento' }).check();
  await expect(panel.getByRole('button', { name: 'Adicionar 6 lançamentos' })).toBeVisible();
  await salary.getByRole('checkbox', { name: 'É outro lançamento' }).uncheck();
  await panel.getByRole('button', { name: 'Adicionar 5 lançamentos' }).click();
  await expect(panel).toContainText('2 reconhecidos no que já estava no app');
  await expectMonth(page, '2026-12', { 'Entradas': 'R$ 3.000,00', 'Saídas em conta': 'R$ 45,00' });

  // The other way round: a file of the same days, written by the bank in its own way.
  await importStatement(page, ['05/12/2026;TED SALARIO EMPRESA LTDA;3000,00', '06/12/2026;Padaria Central;-45,00']);
  const fromBank = page.getByRole('list', { name: 'Já vieram do banco' });
  await expect(page.getByText('2 linhas já vieram do banco e não entram de novo')).toBeVisible();
  await page.getByRole('button', { name: /^importar$/i }).click();
  await expect(page.getByText(/nada novo para importar/i)).toBeVisible();
  await expectMonth(page, '2026-12', { 'Entradas': 'R$ 3.000,00', 'Saídas em conta': 'R$ 45,00' });

  // And the card statement of what was synced, with the choice to include a line anyway.
  await goTo(page, /cartão/i);
  await page.getByRole('button', { name: 'Importar fatura' }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'fatura.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('data;descricao;valor\n05/12/2026;Loja do arquivo;100,00\n09/12/2026;Cinema;40,00', 'utf8'),
  });
  await expect(page.getByText('1 linha já veio do banco e não entra de novo')).toBeVisible();
  await expect(fromBank).toContainText('No app: 05/12/2026 · ZZ QUALQUER');
  await fromBank.getByRole('checkbox', { name: 'Incluir mesmo assim' }).check();
  await fromBank.getByRole('checkbox', { name: 'Incluir mesmo assim' }).uncheck();
  await page.getByRole('button', { name: 'Confirmar importação' }).click();
  await expect(page.getByText('1 compra importada · 1 já existia e foi ignorada.')).toBeVisible();
  await context.close();
});

test('banco: quem não é o dono não vê o painel, e nada é pedido à Pluggy', async ({ browser }) => {
  const { page, context, pluggy } = await openApp(browser, { owner: false });
  const answered = page.waitForResponse('**/api/bank');
  await goTo(page, /importar/i);
  expect((await answered).status()).toBe(403);
  await expect(page.getByRole('heading', { name: /selecione o banco/i })).toBeVisible();
  await expect(panelOf(page)).toHaveCount(0);
  expect(pluggy.calls).toEqual([]);
  await context.close();
});
