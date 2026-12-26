# Cloudflare: publicar o site

Publica o FinançasPro como arquivos estáticos no **Cloudflare Pages**, com deploy automático a cada
push na `main`. Faça depois de `docs/deploy/supabase.md` (seções 1 a 7).

É assim que o projeto está publicado hoje: projeto `financas-pro`, endereço
`https://financas-pro-8hq.pages.dev` (o sufixo `-8hq` é gerado pela Cloudflare; no seu projeto ele
será outro).

Custo: R$ 0 para publicar. A Cloudflare serve a pasta `dist` do build; o único código de servidor é a
função opcional da [categorização com IA](#categorização-com-ia-opcional), que usa uma API **paga** da
Anthropic.

## O que já está no repositório

| Arquivo | Para quê |
|---|---|
| `public/_headers` | Cabeçalhos de segurança, incluindo `frame-ancestors 'none'` e HSTS. **Funciona no Pages** (conferido no site publicado) |
| `index.html` | CSP completo; o `connect-src` recebe a URL do Supabase no build |
| `scripts/check-bundle.mjs` | Roda no fim de `npm run build`: falha se houver chave `sb_secret_` ou `service_role` |
| `.env.example` | Lista das variáveis de build, todas públicas |
| `functions/api/categorize.ts` | Pages Function `POST /api/categorize` (categorização com IA). O Pages a publica sozinho junto com o site |
| `wrangler.jsonc` | **Não é usado no Pages.** Fica no repositório para quem quiser migrar para Workers (veja o fim deste guia) |

## Passo a passo

1. Crie a conta em [dash.cloudflare.com](https://dash.cloudflare.com) e ligue a verificação em duas etapas.
2. **Workers & Pages → Pages**: conecte o repositório do GitHub.
   - autorize o app da Cloudflare **só** no repositório `financas-pro`;
   - nome do projeto: **`financas-pro`** (ele entra no endereço `.pages.dev`);
   - **Production branch**: `main`;
   - **Build command**: `npm run build` (ele já roda a guarda de bundle no fim);
   - **Build output directory**: `dist`.

   O Pages **não tem deploy command**: depois do build, ele publica o conteúdo de `dist`. O
   `wrangler` não entra em nenhum momento, então não há risco de um deploy quebrar por causa de uma
   versão nova dele.
3. **Environment variables** do projeto, no ambiente de produção (são variáveis de **build**, não de
   runtime):
   - `VITE_SUPABASE_URL` = Project URL do Supabase;
   - `VITE_SUPABASE_ANON_KEY` = Publishable key (`sb_publishable_...`).
   - **Nunca** coloque a Secret key nem a `service_role`: o build recusa e a guarda falha.

   <!-- VERIFICAR: o caminho até as Environment variables dentro das configurações do projeto (qual submenu) não foi conferido no painel; o nome do campo e o ambiente de produção, sim. -->
4. Dispare um novo build e anote a URL (ex.: `https://financas-pro-8hq.pages.dev`).
5. No Supabase, **Authentication → URL Configuration**: Site URL = essa URL; inclua-a também em
   Redirect URLs (seção 6 do guia do Supabase).
6. Confira o site publicado com a lista da próxima seção.

## O que conferir depois do deploy

Tudo abaixo foi **verificado em 24/09/2026** em `https://financas-pro-8hq.pages.dev`. Refaça a
conferência no seu endereço.

- A tela de entrada pede **e-mail**. Se pedir só nome e senha, as variáveis não chegaram ao build.
- No HTML da página, o `connect-src` contém a URL do seu projeto Supabase
  (`connect-src 'self' https://<projeto>.supabase.co`).
- Os cabeçalhos do `public/_headers` chegam na resposta — o Pages aplica o arquivo:
  `strict-transport-security`, `x-content-type-options: nosniff`, `x-frame-options: DENY`,
  `content-security-policy: frame-ancestors 'none'` e `cross-origin-opener-policy: same-origin`.
- `/sw.js` responde com `cache-control: no-cache` e tipo JavaScript. Sem isso, quem já visitou fica
  preso na versão antiga do app.
- `/manifest.webmanifest` responde com `content-type: application/manifest+json`, nome
  **FinançasPro** e os ícones de 192, 512 e o maskable de 512.
- No Supabase: Site URL e Redirect URLs apontando para o endereço publicado, hook da lista do beta
  (`beta_allowlist`) ativo e confirmação de e-mail exigida.

Pelo terminal, os cabeçalhos e o manifesto dão para conferir assim:

```bash
curl -sS -I https://financas-pro-8hq.pages.dev/
curl -sS -I https://financas-pro-8hq.pages.dev/sw.js
curl -sS https://financas-pro-8hq.pages.dev/ | grep -o "connect-src[^;]*;"
```

**Ainda pendente:** o **SMTP do Supabase não está configurado** (seção 5 de
`docs/deploy/supabase.md`). Resolva isso antes de convidar alguém para o beta: os e-mails de
confirmação e de redefinição de senha dependem dele.

## Categorização com IA (opcional)

Só existe no modo nuvem e vem desligada para cada conta. A função confere o token do Supabase e o
aceite da conta **antes** de qualquer chamada paga.

### O que configurar

1. **Antes de tudo**, preencha `CONTROLLER_NAME` e `CONTACT_EMAIL` em `src/lib/legal/documents.ts` e
   leia a seção **Categorização com IA** da política de privacidade. O texto promete o que o app e a
   API fazem hoje: se você mudar o fluxo ou o fornecedor, mude o texto e `LEGAL_VERSION`.
2. Crie uma chave em [platform.claude.com](https://platform.claude.com) com faturamento ativo e
   **defina um limite de gasto** na conta.
3. No projeto do Pages, em **Settings → Variables and secrets**, ambiente de produção:

   | Variável | Tipo | Valor |
   |---|---|---|
   | `ANTHROPIC_API_KEY` | **Secret** (cifrada) | a chave. Obrigatória |
   | `ANTHROPIC_MODEL` | texto | opcional. Sem ela, `claude-haiku-5-5`. Dá para trocar (ex.: `claude-opus-5-6`, mais caro) sem mudar código |
   | `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY` | texto | as mesmas do build; a função as lê também em execução |

   **Nunca** crie `VITE_ANTHROPIC_API_KEY`: tudo com `VITE_` vai para o navegador. A guarda de bundle
   falha o build se uma chave `sk-ant-` aparecer no site.
4. Faça um **novo deploy**: variável nova só vale a partir do deploy seguinte.

<!-- VERIFICAR: o nome exato do submenu "Variables and secrets" e o comportamento das variáveis de texto em execução não foram conferidos no painel desta conta. -->

No Supabase não há nada a mudar.

### Como conferir

```bash
# Sem token: 401. Se vier a página do app ou 404, a função não foi publicada.
curl -sS -i -X POST https://SEU-ENDERECO.pages.dev/api/categorize
# Outro método: 405.
curl -sS -i https://SEU-ENDERECO.pages.dev/api/categorize
```

Depois, no app: aba **Regras → Organizar "Outros" com IA** → aceite → **Ver o que seria enviado**.

| Resposta | Causa provável |
|---|---|
| 401 | Sessão expirada ou token de outro projeto Supabase |
| 403 | A conta não ligou o recurso, ou aceitou uma versão antiga do texto |
| 503 | Falta `ANTHROPIC_API_KEY` ou as variáveis do Supabase (ou não houve novo deploy) |
| 429 | Limite de uso da API da Anthropic |
| 502 | O Supabase ou a Anthropic falharam, a chave é inválida, o modelo não existe ou a resposta veio incompleta |

Os logs da função (painel do deploy → **Functions**) começam com `categorize:` e trazem só o status.
Descrições, tokens e chaves não são registrados.

### Limites e custo

- Cada pedido aceita até **50 descrições** de até 140 caracteres e 40 categorias (conferido no servidor).
- **Não há limite de pedidos por usuário.** Quem está na lista do beta e ligou o recurso pode repetir
  pedidos. A proteção hoje é o limite de gasto na Anthropic. Regras de rate limiting da Cloudflare são
  configuradas por domínio, então exigem domínio próprio.
  <!-- VERIFICAR: confirme no painel se há rate limiting disponível para o endereço .pages.dev. -->
- Ambiente de **preview**: só cadastre a chave ali se quiser que as prévias gastem a API.

### Testar na sua máquina

O `npm run dev` (Vite) não roda funções. Crie `.dev.vars` na raiz (o `.gitignore` já ignora) com
`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` e `ANTHROPIC_API_KEY`, tenha as duas primeiras também no
`.env.local` e rode:

```bash
npm run build
npx wrangler pages dev dist
```

Com uma chave verdadeira, cada envio é uma chamada **paga**.

### Para tirar do ar

Apague `ANTHROPIC_API_KEY` e faça um novo deploy: nada mais sai para a Anthropic. O painel continua
aparecendo no modo nuvem e avisa que o recurso não está configurado.

## Se um dia você migrar para Workers

O relatório `docs/pesquisa/deploy-e-banco-gratis-2026-09-14.md` (§9) recomendava Workers; a
publicação acabou sendo feita no Pages, e é o Pages que o passo a passo acima descreve.

O caminho por **Cloudflare Workers com static assets** continua possível: o `wrangler.jsonc` na raiz
já descreve o Worker `financaspro`, a pasta `dist` e o `not_found_handling` de aplicação de página
única. O nome do Worker no painel precisa ser igual ao `name` do arquivo.

Diferenças práticas em relação ao Pages:

- a pasta `functions/` é um recurso do Pages: no Workers, `/api/categorize` precisaria virar um Worker
  script, e o `wrangler.jsonc` de hoje publica só os arquivos estáticos;
- no Workers existe um **deploy command** (`npx wrangler deploy`); no Pages, não;
- no Workers o deploy depende do **wrangler**, que não é dependência do repositório: o `npx` baixa a
  versão mais recente a cada deploy. Se um deploy quebrar sem que o código tenha mudado, suspeite de
  uma versão nova e fixe uma (`npx wrangler@<versão> deploy`). No Pages esse risco não existe.

## Se algo der errado

- **Build falhou com "chave secreta"**: a variável tem uma chave `sb_secret_`/`service_role`. Troque pela
  Publishable key e **revogue** a chave exposta no Supabase (Project Settings → API Keys).
- **Build falhou com "https"**: `VITE_SUPABASE_URL` precisa começar com `https://`.
- **"Refused to connect" no console**: a URL do Supabase do build não é a mesma que o app usa. Refaça o
  build depois de corrigir a variável.
- **Links de e-mail abrem a tela de entrada com "link expirou"**: confira Redirect URLs e abra o link no
  mesmo navegador em que pediu.
- **Voltar ao modo só local no site**: `VITE_FORCE_LOCAL=true` nas Environment variables. Contas locais
  ficam no navegador de cada pessoa e não sincronizam.
