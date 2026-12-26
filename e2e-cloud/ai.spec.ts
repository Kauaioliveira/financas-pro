import { test, expect } from '@playwright/test';
import type { BrowserContext, Page } from '@playwright/test';
import { handleCategorize } from '../functions/api/categorize';
import type { Dependencies } from '../functions/api/categorize';
import { MockSupabase, MOCK_SUPABASE_URL } from './mockSupabase';

/**
 * The AI categorization on screen. /api/categorize runs the real function code, with
 * Supabase answered by the mock and the Anthropic SDK replaced: no real call is made.
 */
const EMAIL = 'dono@exemplo.com';
const PASSWORD = 'girafa azul come pastel';
const CSV = [
  'Data;Descrição;Valor',
  '10/12/2026;LOJA XPTO 123.456.789-09;-50,00',
  '11/12/2026;PIX ENVIADO JOAO DA SILVA;-20,00',
  '12/12/2026;NETFLIX.COM;-39,90',
  '13/12/2026;QUITANDA DO ZE;-15,00',
].join('\n');

/** Bodies received by the endpoint and by the (simulated) model. */
async function installFunction(context: BrowserContext, server: MockSupabase) {
  const received: string[] = [];
  const toModel: string[] = [];
  const deps: Dependencies = {
    fetch: async () => {
      const user = [...server.users.values()][0];
      return Response.json({ id: user.id, user_metadata: user.metadata });
    },
    createClient: () => ({
      messages: {
        create: async params => {
          const content = params.messages[0].content as string;
          toModel.push(content);
          const { items } = JSON.parse(content) as { items: Array<{ id: string; text: string }> };
          const suggestions = items.map(item => ({
            id: item.id,
            category: 'Mercado',
            type: item.text.startsWith('LOJA') ? 'credito' : 'nao_sei',
          }));
          return {
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: JSON.stringify({ suggestions }) }],
          } as never;
        },
      },
    }),
  };

  await context.route('**/api/categorize', async route => {
    const request = route.request();
    received.push(request.postData() ?? '');
    const response = await handleCategorize(
      new Request(request.url(), { method: 'POST', headers: await request.allHeaders(), body: request.postData() }),
      { VITE_SUPABASE_URL: MOCK_SUPABASE_URL, VITE_SUPABASE_ANON_KEY: 'sb_publishable_e2e_mock', ANTHROPIC_API_KEY: 'falsa' },
      deps,
    );
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  });
  return { received, toModel };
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

async function importStatement(page: Page, csv = CSV) {
  await goTo(page, /importar/i);
  // The tab is loaded on demand: wait for it before looking at the buttons.
  await expect(page.getByRole('heading', { name: /selecione o banco/i })).toBeVisible();
  const choose = page.getByRole('button', { name: /^escolher$/i });
  // The last bank is remembered: only the first import asks for it.
  if (await choose.isVisible()) {
    await choose.click();
    await page.getByRole('button', { name: /neon/i }).first().click();
  }
  await page
    .getByLabel('Selecionar arquivo para importar')
    .setInputFiles({ name: 'extrato.csv', mimeType: 'text/csv', buffer: Buffer.from(csv, 'utf8') });
  await page.getByRole('button', { name: /^importar$/i }).click();
}

test('IA: desligada por padrão, mostra o texto antes, revisa e só aplica o que foi marcado', async ({ browser }) => {
  const server = new MockSupabase();
  const context = await browser.newContext();
  await server.install(context);
  const { received, toModel } = await installFunction(context, server);
  const page = await context.newPage();
  await page.goto('/');
  await openAccount(page, server);
  await importStatement(page);

  await goTo(page, /regras/i);
  const panel = page.getByRole('region', { name: /organizar "outros" com ia/i });
  const turnOn = panel.getByRole('button', { name: /ligar a categorização com ia/i });
  await expect(panel).toContainText(/desligado/i);
  await expect(turnOn).toBeDisabled();
  await panel.getByRole('checkbox', { name: /li e concordo/i }).check();
  await turnOn.click();

  await panel.getByRole('button', { name: /ver o que seria enviado/i }).click();
  const list = panel.getByRole('list', { name: /textos que podem ser enviados/i });
  await expect(list).toContainText('LOJA XPTO [CPF]');
  await expect(list).not.toContainText('123.456');
  await expect(list).not.toContainText('NETFLIX');
  await expect(list.getByRole('checkbox', { name: /PIX ENVIADO JOAO DA SILVA/ })).not.toBeChecked();
  await expect(list.getByRole('checkbox', { name: /LOJA XPTO/ })).toBeChecked();
  expect(received).toHaveLength(0); // nothing left yet

  await panel.getByRole('button', { name: /^enviar 2 textos$/i }).click();
  await expect(panel.getByText(/sugestões da ia/i)).toBeVisible();
  const sent = JSON.parse(received[0]) as { items: unknown };
  expect(Object.keys(sent)).toEqual(['items', 'categories']);
  expect(sent.items).toEqual([
    { id: '1', text: 'LOJA XPTO [CPF]' },
    { id: '2', text: 'QUITANDA DO ZE' },
  ]);
  expect(`${received[0]}${toModel[0]}`).not.toMatch(/JOAO|123\.456|50,00|-50|Neon|dono@/);

  const retype = panel.getByRole('checkbox', { name: /trocar o tipo para crédito/i });
  await expect(retype).not.toBeChecked();
  await retype.check();
  const vault = () => [...server.vaults.values()][0];
  const versionBefore = vault().version;
  await panel.getByRole('button', { name: /aplicar o que está marcado/i }).click();
  await expect(panel.getByRole('status')).toContainText('2 lançamentos com categoria nova, 2 regras criadas, 1 tipo trocado');

  // The rules were saved on the screen that hosts them.
  await expect(page.getByPlaceholder('Ex: "macromix"')).toHaveCount(2);
  // The vault with the new fields reaches the cloud.
  await expect.poll(() => vault().version, { timeout: 20_000 }).toBeGreaterThan(versionBefore);

  // "Aplicar" recalculates types, but keeps the one the person chose.
  await page.getByRole('button', { name: /^aplicar$/i }).click();
  await goTo(page, /transações/i);
  // The narrowest card holding the description.
  const card = page.locator('div.dark-surface').filter({ hasText: 'LOJA XPTO' }).last();
  await expect(card).toContainText('10/12/2026 • Mercado • Neon');
  await expect(card.getByText('Crédito', { exact: true })).toBeVisible();

  // Next statement: the same place is already answered by the rule, no new question.
  await importStatement(page, 'Data;Descrição;Valor\n20/12/2026;LOJA XPTO;-5,00');
  await goTo(page, /transações/i);
  const next = page.locator('div.dark-surface').filter({ hasText: '20/12/2026' }).last();
  await expect(next).toContainText('20/12/2026 • Mercado • Neon');

  // Turning it off.
  await goTo(page, /regras/i);
  await panel.getByRole('button', { name: /desligar/i }).click();
  await expect(panel).toContainText(/desligado/i);
  expect([...server.users.values()][0].metadata.ai_consent_version).toBeNull();
  await context.close();
});
