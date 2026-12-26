# Visão técnica: decisões, trade-offs e limites

Este documento explica **por que** o FinançasPro é como é. O
[`ARCHITECTURE.md`](ARCHITECTURE.md) descreve *como* o sistema funciona; aqui
ficam as decisões, o que elas custaram e onde o sistema para.

---

## Em uma frase

> Gerenciador financeiro pessoal em que o servidor não consegue ler os dados
> do usuário — nem se quiser.

Em três: é um SPA React que roda inteiro no navegador. Os dados são cifrados
com AES-256-GCM antes de qualquer gravação, e a chave que os abre só existe em
memória durante a sessão. O modo nuvem é opcional e, quando desligado, o código
de nuvem não entra no arquivo publicado. Só dois recursos opcionais fogem da
frase acima, e vêm desligados: a IA e a sincronização com o banco (veja
**Limites conhecidos**).

---

## Os números

| Item | Valor |
|---|---|
| Cifra do cofre | AES-256-GCM |
| Derivação de senha, modo local | PBKDF2-SHA256, 310.000 iterações, salt aleatório |
| Derivação de senha, modo nuvem | PBKDF2-SHA256, 600.000 iterações, salt derivado do e-mail |
| Derivação de subchaves | HKDF |
| Auto-lock | 15 minutos |
| Kit de recuperação | 12 palavras + id curto |
| `authSecret` enviado ao servidor | 43 caracteres base64url |

---

## Decisão 1 — Criptografia ponta a ponta no cliente

**O que foi feito.** Todo dado financeiro é cifrado com uma `dataKey` AES-256
aleatória por conta, antes de ser gravado em qualquer lugar. A `dataKey` só
existe em memória e é descartada no logout, no auto-lock e em qualquer recarga
de página.

**Por quê.** Extrato bancário é um dos dados mais sensíveis que uma pessoa tem:
revela onde ela mora, o que consome, com quem se relaciona e quanto ganha. Um
app de finanças que guarda isso legível no servidor transforma o próprio banco
de dados em alvo. A decisão foi remover o servidor da equação: se ele nunca vê
texto legível, um vazamento do banco não expõe ninguém.

**Trade-off aceito.** Não existe "esqueci minha senha" clássico — sem a chave,
ninguém abre os dados, nem o dono do servidor. Isso obrigou a construir o kit
de recuperação (Decisão 3). Também não há análise no servidor: qualquer
relatório tem de ser calculado no cliente.

---

## Decisão 2 — A senha nunca chega ao servidor

**O que foi feito.** No modo nuvem, PBKDF2-SHA256 com 600 mil iterações gera um
`master`. Do `master`, o HKDF tira duas coisas:

- **`authSecret`** — é o que vai ao Supabase no lugar da senha. O servidor
  guarda apenas um hash dele.
- **`pwWrapKey`** — chave AES-GCM que **nunca sai do navegador** e serve só para
  embrulhar e desembrulhar a `dataKey`.

No modo local, o mesmo princípio: das 310 mil iterações sai uma `authKey`, e
dela um `verifier` que é o único valor gravado. A senha nunca é persistida.

**Por quê.** Separar autenticação de criptografia. Se as duas usassem o mesmo
segredo, o servidor precisaria de algo capaz de abrir os dados — e aí a
Decisão 1 cairia por terra. Com o HKDF, o que autentica e o que decifra são
derivados independentes: o servidor recebe um, e nunca o outro.

**O que o servidor guarda:** e-mail, hash do `authSecret`, cofre cifrado,
embrulhos de chave (cifrados) e o histórico dos dois.
**O que nunca sai do navegador:** senha, `dataKey` e as 12 palavras.

**Por que PBKDF2 e não Argon2id.** A Web Crypto API do navegador oferece PBKDF2
e HKDF nativamente; Argon2 exigiria carregar WebAssembly. A escolha foi usar
primitiva nativa com contagem de iterações alta em vez de agregar uma
dependência binária ao caminho crítico do login. É um trade-off consciente:
Argon2id resiste melhor a ataque com hardware dedicado.

---

## Decisão 3 — Kit de recuperação como segundo embrulho

**O que foi feito.** As 12 palavras geram, por PBKDF2, uma **segunda chave de
embrulho da mesma `dataKey`**. Não é uma cópia dos dados nem uma senha
alternativa: é outro cadeado na mesma chave.

**Por que isso importa.** Três consequências caem de graça dessa modelagem:

1. O kit abre os dados sem a senha, porque não depende dela.
2. Regerar o kit **gira a `dataKey`** e invalida o anterior de verdade — não é
   só apagar um registro.
3. O backup `.financas.enc` guarda os dados cifrados **mais os dois embrulhos**
   do momento da exportação. Por isso o arquivo abre com o kit **ou** com a
   senha daquele dia, sem precisar de uma terceira senha só para backup.

Ao gerar um kit novo, o app pede a senha da conta e confere **3 palavras
sorteadas** antes de girar a chave — para o usuário não guardar uma folha que
nunca leu.

---

## Decisão 4 — Modo local provado por teste, não por promessa

**O que foi feito.** O `vite.config.ts` lê as variáveis do Supabase e define a
flag `__FINANCASPRO_CLOUD__`. Quando ela é falsa, todo ramo de nuvem vira código
morto e o bundler descarta os módulos `src/lib/cloud/*` e o
`@supabase/supabase-js`. E existe `scripts/check-bundle.mjs --expect-local`, que
**falha se sobrar qualquer vestígio** — rodando na CI.

**Por quê.** "Funciona 100% local" é afirmação verificável, e afirmação
verificável deve ser verificada por máquina. Sem a guarda, um `import` distraído
em um refactor futuro voltaria a embarcar o cliente de nuvem sem ninguém notar,
e a promessa de privacidade viraria mentira silenciosa.

A mesma guarda recusa um `dist` que contenha chave secreta, e o build falha se
`VITE_SUPABASE_ANON_KEY` receber uma `sb_secret_...` ou um JWT `service_role`.

---

## Decisão 5 — O dinheiro conta no mês em que pesa

**O que foi feito.** Compra no cartão **não** entra nos gastos no dia da compra.
Ela é somada ao total da fatura e conta no **mês de vencimento** dessa fatura —
mesmo que a fatura não esteja marcada como paga.

Em qual fatura cada compra cai depende dos dias de fechamento e vencimento do
cartão:

| Data da compra | Fatura |
|---|---|
| Até o dia de fechamento, inclusive | A que fecha neste mês |
| Depois do fechamento | A que fecha no mês seguinte |

E o vencimento sai do mês de fechamento: se o dia de vencimento é **maior** que
o de fechamento (fecha 3, vence 10), vence no mesmo mês; se é **menor ou igual**
(fecha 25, vence 5), vence no mês seguinte. Dia inexistente no mês (31 em abril)
cai no último dia.

**Por quê.** O usuário quer saber quanto vai sair do bolso em cada mês, não
quando passou o cartão. Contar no dia da compra faria um parcelamento de 10x
aparecer inteiro em um mês só e desaparecer nos outros nove.

**O detalhe que evita bug de contabilidade.** No extrato bancário, o
**pagamento da fatura** e os lançamentos de **Crédito** ficam fora dos gastos. O
cartão já é contado pela fatura — somar os dois contaria o mesmo dinheiro duas
vezes.

**Compras abertas** são as de fatura que vence depois do mês exibido: aparecem
separadas e ficam fora do total do mês.

---

## Decisão 6 — Projeção que não mente para baixo

**O que foi feito.** A projeção cobre o mês atual e os 2 seguintes, usando média
dos meses **fechados** com mais peso nos recentes, tendência limitada e faixa
provável. A regra dura: a projeção **nunca fica abaixo das faturas que já
existem** para aquele mês.

**Por quê.** Uma projeção puramente estatística diria "você gasta R$ 2.000 por
mês" num mês em que já existem R$ 3.500 de fatura parcelada fechada. Dívida já
contratada não é previsão, é fato. O piso garante que uma compra parcelada
apareça no mês em que vai pesar.

Regra completa em [`src/utils/projection.ts`](../src/utils/projection.ts).

---

## Como isso é testado

| Camada | Ferramenta |
|---|---|
| Unitário | Vitest (`npm run test`) |
| Ponta a ponta, modo local | Playwright (`npm run test:e2e`) |
| Ponta a ponta, modo nuvem | Playwright contra Supabase simulado (`e2e-cloud/mockSupabase.ts`) |
| Garantia de privacidade | `check:bundle -- --expect-local` |
| Capturas do README | `npm run screenshots`, com dados fictícios |

A CI roda lint, testes unitários, build, a guarda de bundle e o Playwright do
modo local. As capturas do README saem do app de verdade, geradas por script —
não são mockups.

---

## Limites conhecidos

Documentar o que o sistema **não** faz vale mais que fingir que faz tudo.

- **Trocar o e-mail de uma conta de nuvem quebra o login**, porque o salt deriva
  do e-mail. O app não oferece essa troca.
- **Leitura de PDF é limitada.** CSV, OFX e QFX têm leitor genérico para qualquer
  banco. PDF com texto selecionável funciona para Neon e Banrisul; PDF
  digitalizado (imagem) não é lido.
- **Sem "esqueci a senha" clássico.** É consequência direta da Decisão 1: sem
  chave, não há recuperação. Só o kit resolve.
- **Nada de análise no servidor.** Todo cálculo roda no cliente, porque o
  servidor não tem acesso aos dados em texto legível. Há duas exceções, opcionais
  e desligadas por padrão, em que dados passam em claro por uma função sem serem
  guardados: a categorização com IA (as descrições marcadas vão para a Anthropic)
  e a sincronização com o banco (extrato e faturas vêm da Pluggy, só para o dono
  do site).
- **PBKDF2 em vez de Argon2id** — ver o trade-off na Decisão 2.
- **Todas as variáveis `VITE_` são públicas**: vão para o JavaScript do
  navegador. Por isso a guarda que recusa chave secreta no bundle. As da IA e do
  banco ficam só no servidor, sem esse prefixo.

---

## Stack

| Camada | Tecnologia |
|---|---|
| UI | React 19, TypeScript 6, Tailwind CSS 4 |
| Build | Vite 8 |
| Gráficos | Recharts |
| Leitura de arquivos | PapaParse (CSV), pdfjs-dist (PDF) |
| Criptografia | Web Crypto API — PBKDF2-SHA256, AES-256-GCM, HKDF |
| Validação | Zod |
| Nuvem (opcional) | Supabase (Auth + Postgres), Cloudflare Pages |
