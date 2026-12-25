import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

/**
 * Os testes unitários trocam o pdfjs-dist por um simulado, então só aqui o leitor de
 * verdade (e o worker dele) roda, no navegador e sobre o build. O PDF é montado na hora,
 * com dados inventados, para não versionar arquivo binário.
 */
function makePdf(pages: string[][]): Buffer {
  const escape = (text: string) => text.replace(/[\\()]/g, '\\$&');
  const fontId = 3 + pages.length * 2;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${3 + i * 2} 0 R`).join(' ')}] >>`,
  ];
  pages.forEach((lines, i) => {
    const content = lines
      .map((line, row) => `BT /F1 10 Tf 40 ${800 - row * 20} Td (${escape(line)}) Tj ET`)
      .join('\n');
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontId} 0 R >> >> /Contents ${4 + i * 2} 0 R >>`,
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    );
  });
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');

  // Só ASCII: assim o tamanho em caracteres é o deslocamento em bytes da tabela xref.
  let pdf = '%PDF-1.7\n';
  const offsets = objects.map((body, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const xref = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  pdf += offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

async function register(page: Page) {
  await page.getByPlaceholder(/ex:/i).fill('Teste PDF');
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

test.describe('Importação de PDF', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/');
    await register(page);
    await page.evaluate(() => localStorage.setItem('financaspro_last_bank', 'neon'));
    await page.getByRole('button', { name: /importar extrato/i }).first().click();
  });

  test('ler um extrato de duas paginas com o leitor real', async ({ page }) => {
    const problems: string[] = [];
    page.on('pageerror', error => problems.push(error.message));
    page.on('console', message => {
      // "fake worker" é o pdf.js avisando que o worker não carregou.
      if (message.type() === 'error' || /fake worker/i.test(message.text())) problems.push(message.text());
    });
    const workers: string[] = [];
    page.on('worker', worker => workers.push(worker.url()));

    await page.getByLabel(/selecionar arquivo para importar/i).setInputFiles({
      name: 'extrato-neon.pdf',
      mimeType: 'application/pdf',
      buffer: makePdf([
        [
          'Conta Digital',
          'Extrato por periodo 01/03/2026 a 31/03/2026',
          'Descricao Data Hora Valor Saldo',
          'PIX enviado Maria Exemplo 05/03/2026 14 30 50,00 950,00 -',
        ],
        ['PIX recebido Joao Exemplo 06/03/2026 09 15 1.200,00 2.150,00 -'],
      ]),
    });

    await expect(page.getByText('2 transações encontradas')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('PIX enviado Maria Exemplo')).toBeVisible();
    await expect(page.getByText('PIX recebido Joao Exemplo')).toBeVisible();
    await page.getByRole('button', { name: 'Importar', exact: true }).click();
    await expect(page.getByRole('status').filter({ hasText: '2 transações importadas' })).toBeVisible();

    expect(workers.some(url => url.includes('pdf.worker'))).toBe(true);
    expect(problems).toEqual([]);
  });

  test('avisar quando o arquivo nao abre como PDF', async ({ page }) => {
    await page.getByLabel(/selecionar arquivo para importar/i).setInputFiles({
      name: 'quebrado.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('isto nao e um PDF'),
    });

    await expect(page.getByRole('alert')).toContainText(/não abriu como PDF/i, { timeout: 10_000 });
  });
});
