import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

async function register(page: Page) {
  await page.getByPlaceholder(/ex:/i).fill('Teste Cartão');
  await page.getByPlaceholder(/crie uma senha/i).fill('senha123');
  await page.getByPlaceholder(/repita a senha/i).fill('senha123');
  await page.getByRole('button', { name: /criar conta/i }).click();

  await expect(page.locator('[data-kit-word]')).toHaveCount(12, { timeout: 10_000 });
  const words = await page.locator('[data-kit-word]').allInnerTexts();
  await page.getByRole('button', { name: /confirmar palavras/i }).click();
  const inputs = page.getByRole('textbox', { name: /palavra nº/i });
  await expect(inputs).toHaveCount(3);
  for (const input of await inputs.all()) {
    const position = Number(await input.getAttribute('data-position'));
    await input.fill(words[position - 1]);
  }
  await page.getByRole('button', { name: /confirmar e entrar/i }).click();
  await expect(page.getByText(/central financeira/i)).toBeVisible({ timeout: 10_000 });
}

test('fatura com estorno e parcela antiga: importar, mudar o fechamento e excluir', async ({ page }) => {
  // Fluxo longo: numa máquina ocupada passa dos 30 s padrão.
  test.slow();
  const problems: string[] = [];
  page.on('pageerror', error => problems.push(error.message));
  page.on('console', message => {
    if (message.type() === 'error') problems.push(message.text());
  });

  await page.goto('/');
  await register(page);
  await page.getByRole('button', { name: /cartão de crédito/i }).first().click();

  await page.getByRole('button', { name: 'Novo cartão' }).click();
  await page.getByPlaceholder('Ex: Neon principal').fill('Cartão Azul');
  await page.getByLabel('Dia de fechamento').fill('3');
  await page.getByLabel('Dia de vencimento').fill('10');
  await page.getByRole('button', { name: 'Salvar cartão' }).click();

  await page.getByRole('button', { name: 'Importar fatura' }).click();
  await page.locator('input[type=file]').setInputFiles({
    name: 'fatura.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from(
      [
        'data;descricao;valor',
        '15/06/2026;APPLE PARC 03/10;20,00',
        '10/08/2026;Mercado;300,00',
        '11/08/2026;Loja X;100,00',
        '12/08/2026;Estorno Loja X;-100,00',
        '13/08/2026;Pagamento recebido;-500,00',
        'ontem;Padaria;8,00',
      ].join('\n'),
    ),
  });
  await expect(page.getByText(/1 linha é estorno/i)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Avisos da fatura' })).toContainText('Padaria');
  // Uma fatura só: a parcela de junho entra junto, e o pagamento não é estorno.
  await expect(page.getByText(/4 compras em 1 fatura · R\$\s320,00/)).toBeVisible();
  await page.getByRole('button', { name: 'Confirmar importação' }).click();

  const invoice = page.getByRole('button', { name: /vence em 10\/09\/2026/ });
  await expect(invoice).toContainText(/R\$\s320,00/);

  // Fechando dia 11, Mercado e Loja X passam para agosto; o estorno do dia 12 e a parcela ficam em setembro.
  await page.getByTitle('Editar cartão').first().click();
  await page.getByLabel('Dia de fechamento').fill('11');
  await page.getByLabel('Dia de vencimento').fill('18');
  await page.getByRole('button', { name: 'Salvar cartão' }).click();
  await expect(page.getByRole('list', { name: 'Faturas que mudam' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Salvar e reorganizar' })).toBeInViewport();
  await page.getByRole('button', { name: 'Salvar e reorganizar' }).click();
  await expect(page.getByRole('button', { name: /vence em 18\/08\/2026/ })).toContainText(/R\$\s400,00/);

  await page.getByRole('button', { name: /vence em 18\/08\/2026/ }).click();
  await page.getByRole('button', { name: 'Excluir compra Mercado' }).click();
  const dialog = page.getByRole('alertdialog');
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(page.getByRole('button', { name: /vence em 18\/08\/2026/ })).toContainText(/R\$\s400,00/);
  await page.getByRole('button', { name: 'Excluir compra Mercado' }).click();
  await dialog.getByRole('button', { name: 'Excluir compra' }).click();
  await expect(page.getByRole('button', { name: /vence em 18\/08\/2026/ })).toContainText(/R\$\s100,00/);

  await page.getByRole('button', { name: 'Excluir cartão Cartão Azul' }).click();
  await expect(dialog).toContainText(/3 compras/);
  await dialog.getByRole('button', { name: 'Excluir cartão' }).click();
  await expect(page.getByText(/nenhum cartão cadastrado ainda/i)).toBeVisible();
  await expect(page.getByRole('button', { name: /vence em/ })).toHaveCount(0);

  expect(problems).toEqual([]);
});

test('escolher cartão na importação abre a janela por cima da tela', async ({ page }) => {
  await page.goto('/');
  await register(page);
  await page.getByRole('button', { name: /cartão de crédito/i }).first().click();

  for (const name of ['Cartão Azul', 'Cartão Verde']) {
    await page.getByRole('button', { name: 'Novo cartão' }).click();
    await page.getByPlaceholder('Ex: Neon principal').fill(name);
    await page.getByLabel('Dia de fechamento').fill('3');
    await page.getByLabel('Dia de vencimento').fill('10');
    await page.getByRole('button', { name: 'Salvar cartão' }).click();
  }

  await page.getByRole('button', { name: 'Importar fatura' }).click();
  await page.getByRole('button', { name: /^(trocar|escolher cartão)$/i }).click();

  // A camada da janela precisa cobrir a tela inteira, e não só o painel de importação.
  const layer = page.getByRole('dialog', { name: 'Escolher cartão' }).locator('..');
  const box = await layer.boundingBox();
  const viewport = page.viewportSize()!;
  expect(box).toMatchObject({ x: 0, y: 0, width: viewport.width, height: viewport.height });
});
