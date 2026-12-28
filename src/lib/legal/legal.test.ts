import { describe, expect, it } from 'vitest';
import {
  BETA_TERMS,
  CONTACT_EMAIL,
  CONTROLLER_NAME,
  LEGAL_DOCUMENTS,
  LEGAL_VERSION,
  PLACEHOLDER_MARK,
  PRIVACY_POLICY,
  hasPendingPlaceholders,
} from './documents';
import type { LegalDocument } from './documents';
import { legalHash, legalRouteFromHash } from './routes';

function text(document: LegalDocument): string {
  return [
    document.title,
    document.intro,
    ...document.sections.flatMap(section => [section.title, ...(section.paragraphs ?? []), ...(section.items ?? [])]),
  ].join('\n');
}

describe('legal routes', () => {
  it('reads the page from the address bar and ignores anything else', () => {
    expect(legalRouteFromHash('#/privacidade')).toBe('privacidade');
    expect(legalRouteFromHash('#/termos')).toBe('termos');
    expect(legalRouteFromHash('#privacidade')).toBe('privacidade');
    expect(legalRouteFromHash('')).toBeNull();
    expect(legalRouteFromHash('#/outra')).toBeNull();
    expect(legalRouteFromHash('#access_token=abc')).toBeNull();
  });

  it('builds the link back', () => {
    expect(legalRouteFromHash(legalHash('termos'))).toBe('termos');
  });
});

describe('privacy policy', () => {
  const content = text(PRIVACY_POLICY);

  it.each([
    ['o controlador e o canal de contato', /controlador/i],
    ['o e-mail e o nome da conta', /e-mail e nome de exibição/i],
    ['o cofre que o servidor não lê', /cifrad/i],
    ['as opiniões enviadas', /opiniões/i],
    ['onde os dados ficam', /São Paulo/],
    ['a transferência internacional', /transferência internacional/i],
    ['os prazos', /Por quanto tempo/],
    ['como pedir a exclusão', /exclusão/i],
    ['os direitos do titular', /Seus direitos/],
    ['a ANPD em caso de incidente', /ANPD/],
  ])('says %s', (_name, pattern) => {
    expect(content).toMatch(pattern);
  });

  it('repeats the contact channel where a request is made', () => {
    expect(content).toContain(CONTACT_EMAIL);
  });

  it.each([
    ['que o recurso de IA vem desligado', /vem desligado/i],
    ['que é uma exceção à promessa', /exceção à promessa de que o servidor não vê/i],
    ['que sai em texto aberto para a Anthropic', /texto aberto[\s\S]*Anthropic/i],
    ['o prazo de retenção e as exceções', /até 30 dias por padrão[\s\S]*violação das regras de uso ou exigência legal/i],
    ['que não treina sem permissão', /não usa esse conteúdo para treinar modelos sem permissão/i],
    ['que a sincronização com o banco é só do responsável', /liberado só para o responsável pelo site/i],
    ['que a Pluggy guarda extrato e faturas, sem inventar prazo', /Pluggy[^\n]*guarda[^\n]*política de privacidade dela/i],
    ['que os dados do banco passam em claro pela Cloudflare', /passam em texto aberto[^\n]*Cloudflare/i],
    ['que desligar aqui não retira a autorização', /Retire a autorização também no site da Pluggy/i],
    ['as duas exceções em "o que ninguém consegue ver"', /Há duas exceções[^\n]*IA[^\n]*Pluggy/i],
  ])('says %s', (_name, pattern) => {
    expect(content).toMatch(pattern);
  });

  it('does not say that the app never connects to a bank', () => {
    expect(content).not.toMatch(/não se conecta ao seu banco/i);
  });

  it('does not promise a delete button the app does not have', () => {
    expect(content).toMatch(/Ainda não existe um botão de "apagar minha conta"/);
  });
});

describe('beta terms', () => {
  const content = text(BETA_TERMS);

  it.each([
    ['que é um teste sem garantia', /Sem garantia/],
    ['que pode perder dados', /perder/i],
    ['que o kit é responsabilidade do usuário', /kit de recuperação/i],
    ['que quem participa do beta não conecta o banco', /quem participa do beta, não se conecta ao banco/i],
    ['que não movimenta dinheiro', /Não movimenta dinheiro/],
    ['como encerrar', /Encerramento/],
    ['a versão aceita no cadastro', new RegExp(LEGAL_VERSION)],
  ])('says %s', (_name, pattern) => {
    expect(content).toMatch(pattern);
  });
});

describe('placeholders the owner must fill', () => {
  it('are filled in both published documents', () => {
    for (const document of [PRIVACY_POLICY, BETA_TERMS]) {
      expect(hasPendingPlaceholders(document)).toBe(false);
      expect(text(document)).toContain(CONTACT_EMAIL);
      expect(text(document)).toContain(CONTROLLER_NAME);
    }
  });

  it('are detected if one is left in the text', () => {
    expect(hasPendingPlaceholders({ ...PRIVACY_POLICY, intro: `[NOME — ${PLACEHOLDER_MARK}]` })).toBe(true);
  });
});

describe('documents index', () => {
  it('has one document per route, matching its own route field', () => {
    for (const [route, document] of Object.entries(LEGAL_DOCUMENTS)) {
      expect(document.route).toBe(route);
      expect(document.sections.length).toBeGreaterThan(3);
    }
  });

  it('has a dated version, used as the consent record', () => {
    expect(LEGAL_VERSION).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});
