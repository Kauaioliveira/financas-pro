# Integração bancária no FinançasPro (conta e cartão, sem depender de CSV/OFX)

Pesquisa feita em **2026-12-25**. Todos os links foram vistos nesta data. Nada foi implementado, nenhuma conta foi criada e nenhum dado pessoal foi enviado.

**Base local lida:** `README.md`, `docs/VISAO-TECNICA.md`, `docs/IMPORTACAO-E-CALCULOS.md`, `docs/PLANO-DE-EVOLUCAO.md`, `docs/ARCHITECTURE.md` (início), `docs/deploy/cloudflare.md`, pesquisas de 2026-09-10 e 2026-09-14, `src/utils/credit.ts`, `importMerge.ts`, `categorize.ts`, `src/lib/legal/documents.ts`, `src/pwa/sw-template.js`, `index.html`.

**O que este relatório acrescenta:** as pesquisas anteriores concluíram que Open Finance exigia ser participante regulado ou pagar um agregador (`docs/pesquisa/mvp-para-produto-2026-09-10.md:170`, `docs/PLANO-DE-EVOLUCAO.md:46`). Há um terceiro caminho que elas não cobrem: o portal pessoal gratuito da Pluggy, **só para as próprias contas**.

---

## Resposta curta

**Para o dono, com as próprias contas, dá para fazer de graça** pelo Pluggy Passport (antigo Meu Pluggy): até 5 conexões, com API, uso pessoal e não comercial. **Para os amigos usando o app dele, não há caminho gratuito claramente permitido**, e para vender o app o custo de entrada sobe para um plano de R$ 2.500/mês mais as exigências regulatórias novas de outubro de 2026. Recomendo validar a qualidade dos dados sem escrever código, depois fazer uma integração **só do dono**, e manter CSV/OFX como caminho dos amigos.

### O que precisa ser corrigido na premissa

1. **"Integrar para mim e para os amigos, de graça" não se sustenta.** O gratuito é só para os dados do próprio titular ([Pluggy Passport](https://www.pluggy.ai/meu-pluggy)).
2. **Conectar direto no Open Finance é impossível para pessoa física não regulada.** A norma vale para instituições autorizadas pelo Banco Central ([Resolução Conjunta nº 1, arts. 1º e 6º](https://normativos.bcb.gov.br/Lists/Normativos/Attachments/51028/Res_Conj_0001_v10_P.pdf)).
3. **"Automático" não é em tempo real nem sem falhas.** A atualização é diária segundo relatos de terceiros, o consentimento vence e há bugs abertos de parcelas e de sincronização (seção 2.5).
4. **IA não é necessária para separar débito de crédito.** A API já entrega conta corrente e cartão como contas separadas.

---

## O que foi apurado

### 1. Caminhos que existem

#### 1.1 Pluggy Passport (antigo Meu Pluggy), uso pessoal

- Grátis para ler os próprios dados. Uso com dados de terceiros (a página cita cônjuge e familiares) ou uso comercial exige plano pago. Até 5 conexões. Uma conta por CPF. Acesso só de leitura. [Página do produto](https://www.pluggy.ai/meu-pluggy)
- Tem acesso por API: Client ID e Client Secret gerados no próprio portal, `POST https://api.pluggy.ai/auth`, depois `/accounts?itemId=`. O secret aparece uma vez. [Guia de API](https://passport.pluggy.ai/api-guide)
- A [página de preços](https://www.pluggy.ai/en/pricing) diz que o portal pessoal "isn't meant for onboarding customers into a product".
- O [guia oficial de uso pessoal](https://docs.pluggy.ai/pt/docs/guides/meu-pluggy-personal-use) manda quem constrói produto para outros usuários seguir a integração comercial. Ele descreve a autorização pelo conector MeuPluggy no Dashboard como válida por **um ano**; cada banco tem ainda o próprio consentimento (`consentExpiresAt`). Ao vencer, as leituras voltam **vazias** e é preciso entrar de novo (a API não renova).
- Os [Termos de Uso públicos (PDF, 4 páginas)](https://www.pluggy.ai/docs/termos-e-condicoes-de-uso.pdf) **não mencionam** o Meu Pluggy, uso pessoal nem uso comercial. A restrição está nas páginas de produto, preço e guia.
- A Pluggy é controladora dos dados do portal; guarda conta, transações, cartão e faturas; apaga em até 30 dias após o encerramento (backups até 7 dias); diz que não vende dados. [Aviso de privacidade](https://passport.pluggy.ai/legal/privacidade)

#### 1.2 Pluggy API comercial

- Plano Dados **a partir de R$ 2.500/mês**; Pagamentos a partir de R$ 500/mês; sandbox gratuito sem prazo; **teste de 15 dias em produção**, sem cartão, com contas reais. A página não informa se exige CNPJ. [Preços](https://www.pluggy.ai/en/pricing)

#### 1.3 Outros agregadores

| Fornecedor | Preço visto | Gratuito em produção? | Observação | Fonte |
|---|---|---|---|---|
| Belvo | Não confirmado. Um comparativo diz "sob proposta"; outro cita R$ 1.500/mês em plano restrito (só vi em resumo de busca) | Não encontrei | Sandbox gratuito. A página de preços que tentei abrir deu 404 | [Nortcash (concorrente, 18/10/2026)](https://www.nortcash.com.br/blog/api-open-finance) |
| Malvo | Pessoal **R$ 79/mês** (até 10 consentimentos); Business R$ 230/mês | Não, só sandbox | Cobre Itaú, Nubank, Inter, Bradesco, BB, Santander, Caixa, C6; faturas abertas e fechadas. **Não informa qual instituição regulada está por trás** | [malvo.io](https://malvo.io/) |
| Nortcash | A partir de R$ 358/mês, contrato de 12 meses | Não | Só empresas | [Nortcash](https://www.nortcash.com.br/blog/api-open-finance) |
| TecnoSpeed | Não publica | Não citado | Voltada a software houses | mesma fonte |
| Klavi | Não pesquisado a fundo | ? | | |

#### 1.4 Participante direto do Open Finance

Fora do alcance (premissa 2). Uma empresa não autorizada só recebe dados por **contrato de parceria** com uma instituição participante (art. 36, ver seção 5.2).

#### 1.5 APIs próprias dos bancos

- **Inter:** só PJ; pessoa física e MEI não têm acesso ([ajuda oficial](https://ajuda.inter.co/conta-digital-pessoa-juridica/o-inter-disponibiliza-alguma-api-para-minha-conta-digital-pj)).
- **Mercado Pago:** existe relatório de "dinheiro em conta" por API com access token ([documentação](https://www.mercadopago.com.br/developers/en/docs/checkout-api-payments/additional-content/reports/account-money/api)). A página **não diz** se serve para conta pessoal, e não é fatura de cartão. Não confirmado.
- **Nubank, Itaú, Bradesco, Santander, Caixa, BB, Neon, Banrisul:** não encontrei API de extrato ou fatura para pessoa física. A busca foi rasa banco a banco; trate como "não encontrado", não como prova de que não existe.

#### 1.6 Alternativas sem API

| Alternativa | O que foi apurado | Avaliação (inferência) |
|---|---|---|
| Ler notificações do banco | Exige serviço Android nativo (`NotificationListenerService`) e permissão manual do usuário ([Android](https://developer.android.com/reference/android/service/notification/NotificationListenerService)). No Brasil, desde 30/09/2026 o Android exige desenvolvedor verificado para instalar apps (resumo de busca: [Android Developers](https://developer.android.com/developer-verification/guides)) | Um PWA não faz isso. Seria outro app, frágil, sem solução equivalente conhecida no iPhone, e não traz fatura |
| Ler e-mail (Gmail API) | Escopo restrito. Há isenção de verificação para "você ou poucas pessoas que você conhece", com tela de aviso; avaliação de segurança anual se o dado passar por servidor de terceiros ([Google](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)) | Possível em escala de amigos, mas os bancos não mandam e-mail padronizado por compra. Pouco retorno |
| Compartilhar o arquivo do app do banco direto para o FinançasPro (Web Share Target) | Funciona em PWA instalado no Android; Safari/iOS não suporta ([Chrome](https://developer.chrome.com/articles/web-share-target), [caniuse](https://caniuse.com/wf-app-share-targets)) | **Vale a pena para os amigos**: tira o passo de salvar e procurar o arquivo |
| OFX no lugar de CSV | O app já lê OFX no extrato (`src/utils/parser.ts:410`), mas a fatura só aceita CSV e PDF. O Nubank exporta a conta em OFX (fonte secundária: [Tecnoblog](https://tecnoblog.net/responde/como-tirar-o-extrato-da-conta-nubank-no-aplicativo/)) | Aceitar OFX de cartão ajuda onde o banco oferecer. **Não confirmei** quais bancos exportam OFX de fatura |

### 2. O que a API entrega (Pluggy)

#### 2.1 Bancos cobertos

A [cobertura de Open Finance](https://docs.pluggy.ai/en/docs/open-finance/institutions-coverage) marca **contas e cartões** como disponíveis para todos os nove bancos do app (Neon, Mercado Pago, Banrisul, Nubank, Itaú, Bradesco, Santander, Caixa, Banco do Brasil) e também Inter e C6. Os nove aparecem no [diretório do Open Finance](https://openfinancebrasil.org.br/quem-participa/?modalidade=DADOS). Não confirmei que cada um esteja funcionando hoje dentro do Passport.

#### 2.2 Faturas

[Documentação de faturas](https://docs.pluggy.ai/en/docs/products/credit-card-bills): cada fatura tem `dueDate`, `totalAmount`, pagamento mínimo, encargos e **pagamentos** (data, valor, meio). Encargos costumam aparecer também como transações: não somar duas vezes. Um usuário do plano gratuito relata (outubro de 2026, com Bradesco, Santander, C6 e XP) que `GET /bills` **só lista faturas fechadas** ([repositório](https://github.com/fellipefbarros/open-finance-pessoal)).

#### 2.3 Transações e parcelas

[Documentação de transações](https://docs.pluggy.ai/pt/docs/products/transactions):
- até 12 meses no primeiro carregamento;
- `PENDING` cobre compras da fatura aberta, parcelas futuras e agendamentos na conta;
- no cartão, valor positivo é cobrança e negativo é pagamento ou crédito;
- `installmentNumber`, `totalInstallments` e `purchaseDate` estão documentados; `billId` só em conectores Open Finance.
- A categorização automática da Pluggy exige assinatura Pro ([versão em inglês](https://docs.pluggy.ai/en/docs/products/transactions)).

**Conflito entre fontes:** o mesmo usuário do plano gratuito diz que o número da parcela **não vem**, só o total e a data da compra ([repositório](https://github.com/fellipefbarros/open-finance-pessoal)). Precisa ser testado nos bancos do dono.

#### 2.4 Limites técnicos

API key vale 2 horas e nunca deve ir ao frontend ([autenticação](https://docs.pluggy.ai/en/docs/authentication)). `/auth`, `/accounts` e `/transactions`: 360 requisições por minuto ([limites](https://docs.pluggy.ai/en/docs/rate-limits)). O endpoint antigo `/transactions` paginado está em descontinuação; usar `/v2/transactions` (só vi em resumo de busca e relato de terceiro).

#### 2.5 Evidência contrária: problemas abertos hoje

Do [repositório de issues do Meu Pluggy](https://github.com/pluggyai/meu-pluggy/issues):
- [#33](https://github.com/pluggyai/meu-pluggy/issues/33) (24/11/2026): Nubank entrega parcelas de compras canceladas e deixa de entregar estornos NuPay e algumas parcelas. Segundo usuário confirmou em 24/12. Sem resposta do mantenedor na página vista.
- [#26](https://github.com/pluggyai/meu-pluggy/issues/26) (30/09/2026): conexão do Inter sem atualização automática, painel verde com dado velho, sem como forçar.
- Só pelos títulos da lista: #37 (Nubank mostra limite usado no lugar da fatura, 24/12), #34 (conexão nova presa após autorizar), #31 (cartão Nubank não aparece), #29 (Inter PF não conclui), #25 (Itaú, fatura prevista errada), #21 (Itaú, "Page Expired").

São relatos de usuários, não verificados por mim. Bastam para exigir teste com os bancos reais antes de construir.

---

## Análise / comparação

| Critério | Passport (pessoal) | Pluggy comercial | Malvo Pessoal | API do banco | Arquivo (hoje) |
|---|---|---|---|---|---|
| Preço | R$ 0 | A partir de R$ 2.500/mês | R$ 79/mês | Sem licença, mas indisponível para PF | R$ 0 |
| Produção gratuita | **Sim** | Só 15 dias | Não | n/a | Sim |
| CNPJ/contrato | Não (CPF) | Contrato; CNPJ não informado | Não informado | Inter exige PJ | Não |
| Conexões | 5 | Por plano | 10 | n/a | Sem limite |
| Amigos no app do dono | **Não** | Sim | Não confirmado | Não | **Sim** |
| Fatura separada da conta | Sim (fechadas) | Sim | Sim (segundo o site) | Não | Depende do arquivo |
| Parcelas | Sim, com falhas relatadas | Idem | Não confirmado para cartão | n/a | Falhas conhecidas |
| Validade do consentimento | Vence; renovar à mão (1 ano na via Dashboard) | Vence conforme consentimento | Não informado | n/a | n/a |
| Quem vê em claro (além do banco) | Pluggy, seu backend em trânsito | Idem | Malvo e a instituição por trás | Seu backend | **Ninguém** |

**O critério que mais pesa aqui** é custo zero junto com o que os termos permitem, e depois a promessa zero-knowledge.

Sobre o prazo de consentimento: a regra do Banco Central deixou de ter o teto de 12 meses em 2023; hoje é "compatível com as finalidades" (art. 10, §1º, III, redação da Resolução Conjunta nº 7/2023, no [texto consolidado](https://normativos.bcb.gov.br/Lists/Normativos/Attachments/51028/Res_Conj_0001_v10_P.pdf)). Muitos blogs ainda citam 12 meses. Os prazos que valem na prática são os do banco e os da Pluggy.

---

## 3. Dono e amigos: pode de graça?

**Dono, só com as próprias contas: sim**, com até 5 conexões, sem fim comercial. Um script ou app que só ele usa é o exemplo típico do plano.

**Amigos:**

| Cenário | Permitido? |
|---|---|
| Amigo conecta o banco dele na conta Pluggy do dono | **Não.** Dados de terceiros exigem plano pago |
| Amigo cria o próprio Passport e usa sozinho (fora do app) | Sim, é uso pessoal dele |
| Amigo cria o próprio Passport e cola as chaves no FinançasPro | **Zona cinzenta (inferência).** Os textos não tratam disso, mas dizem que o portal não serve para colocar clientes dentro de um produto, e o aviso de privacidade pede sigilo das chaves. Tratar como **não permitido até a Pluggy responder por escrito** |

Pergunta pronta para o dono enviar (a página indica meu-suporte@pluggy.ai e sales@pluggy.ai): "Tenho um app de finanças gratuito, em teste fechado, sem CNPJ. Cada usuário pode criar o próprio Passport e informar as próprias credenciais no app para ler apenas os próprios dados? O app precisa de plano ou de contrato de parceria (RC 21)?"

---

## 4. Arquitetura mínima (dono apenas)

```
Navegador (cofre cifrado)                Cloudflare Pages Function              Pluggy
  botão "Sincronizar"  --JWT do Supabase--> confere JWT e id do dono
                                            usa segredos do ambiente  ---------> /auth, /accounts,
  recebe, converte, mostra     <----------- repassa a resposta, sem gravar <---- /v2/transactions, /bills
  pré-visualização, cifra e salva
```

### 4.1 Onde rodar

| | Pages Functions | Supabase Edge Functions |
|---|---|---|
| Cota grátis | 100 mil requisições/dia, somadas às de Workers ([preços](https://developers.cloudflare.com/pages/functions/pricing/)) | 500 mil/mês (resumo de busca) |
| CPU | 10 ms por requisição; espera de rede não conta; 50 subrequisições ([limites](https://developers.cloudflare.com/workers/platform/limits/)) | 2 s ([limites](https://supabase.com/docs/guides/functions/limits.md); outra página deles cita 200 ms) |
| Mesma origem do site | Sim: sem CORS e sem mudar o CSP | Não |
| Pausa por inatividade | Não se aplica | Segue a pausa do projeto Free |

**Escolha: Pages Functions** (pasta `functions/` na raiz, [documentação](https://developers.cloudflare.com/pages/functions/get-started/)). A cota sobra. O risco é o limite de 10 ms: a função deve **repassar** a resposta da Pluggy sem reprocessar JSON grande (inferência).

### 4.2 Regras da função

- Segredos (`PLUGGY_CLIENT_ID`, `PLUGGY_CLIENT_SECRET`, ids das conexões, id do dono) só como secrets do projeto na Cloudflare. Nada com prefixo `VITE_`.
- Validar o JWT do Supabase **e** comparar com o id do dono. Sem isso, qualquer visitante leria o extrato dele.
- Lista fechada de caminhos da Pluggy, sem log de corpo, `Cache-Control: no-store`, chamadas por POST. Incluir `/api/` na lista `NEVER_CACHE` de `src/pwa/sw-template.js`.
- Só no build de nuvem, para não quebrar `check:bundle -- --expect-local`.

### 4.3 Webhooks

**Não usar.** Com o cofre cifrado, o servidor não consegue gravar o que chega sem passar a guardar dado em claro ou ganhar um esquema de chave pública. Como a atualização é diária, puxar ao abrir o app resolve.

### 4.4 O que muda no zero-knowledge

| Quem | Hoje | Com a integração |
|---|---|---|
| Supabase | Só texto cifrado | Igual |
| Pluggy | Nada | **Vê e armazena** extrato, cartão e faturas |
| Cloudflare / a função | Só arquivos estáticos | Os dados **passam em claro** pela memória |
| Dono do app | Não lê nada dos usuários | Tecnicamente poderia alterar a função e ler o que passa |

A frase "o servidor não consegue ler os dados, nem se quiser" (`docs/VISAO-TECNICA.md`) **deixa de ser verdadeira para quem ligar a integração**. O correto passa a ser "guardado cifrado; na sincronização bancária, passa em trânsito pelo nosso servidor e é tratado pela Pluggy". Deve ser opcional e desligado por padrão.

**Alternativa que preserva tudo:** um script no computador do dono lê a API do Passport e gera um arquivo para importar. Sem backend e sem segredo na nuvem, mas não é automático no celular. Serve bem para a fase de teste.

**Se um dia os amigos puderem usar chaves próprias:** as chaves ficariam dentro do cofre cifrado e seriam enviadas à função a cada sincronização. Isso põe um segredo do usuário no navegador, contra a regra "segredos nunca no frontend", e precisa ser decidido à parte.

### 4.5 Ajustes no código que a integração exige

1. **Total da fatura:** usar `totalAmount` e `dueDate` da fatura da API. Hoje o app soma as compras com `Math.abs` (`src/utils/credit.ts:105`), então um estorno vindo da API **aumentaria** o total, e as datas saem do cadastro do cartão, não do banco.
2. **Pagamentos no cartão:** transações negativas de pagamento na conta de cartão não podem virar compra.
3. **Pagamento de fatura no extrato:** hoje é detectado por texto (`src/utils/categorize.ts:28-35`). Dá para cruzar também data e valor com os `payments` da fatura seguinte.
4. **Repetidos:** a chave é `data|descrição|valor|banco` (`src/utils/importMerge.ts:18-22`). A descrição da API difere da do CSV, então **duplicaria** o que já foi importado. Guardar o id externo e definir uma data de corte por conta.
5. **Fatura aberta:** vem como `PENDING`; marcar como provisória e substituir quando fechar. Não contar duas vezes.
6. **Consentimento vencido:** resposta vazia não significa "sem lançamentos". Nunca apagar nada por causa de vazio, e avisar para reconectar. O `itemId` pode mudar ao reautorizar.
7. **Textos:** política e termos dizem que o app não se conecta ao banco (`src/lib/legal/documents.ts:64` e `:178`); atualizar e subir `LEGAL_VERSION`. Também o `README.md:239`.

### 4.6 Sobre usar IA para organizar os gastos

- Separar débito e crédito vem do tipo da conta na API. A categorização por regras que o app já tem continua valendo.
- Mandar lançamentos para uma API de IA põe mais um terceiro lendo tudo em claro. No **plano gratuito do Gemini**, o Google usa o conteúdo para melhorar produtos e revisores humanos podem lê-lo; os próprios [termos](https://aistudio.google.com/docs/terms) (vigentes desde 23/03/2026) pedem para não enviar informação pessoal ou sensível. Planos pagos custam dinheiro.
- **Recomendação (inferência):** não usar IA agora. Se depois de um mês de uso "Outros" continuar grande, reavaliar, opcional e com consentimento próprio.

---

## 5. LGPD e regulação

Isto não é parecer jurídico.

### 5.1 LGPD

- **Só o dono, com os próprios dados:** fora da lei ([art. 4º, I](https://www.planalto.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm): pessoa natural, fins exclusivamente particulares e não econômicos).
- **Com amigos:** **inferência**, ele é controlador dos dados deles. O app já se apresenta assim (`src/lib/legal/documents.ts`). Isso vale **hoje**, mesmo sem integração.
- Obrigações: base legal (art. 7º, I ou V) e informação clara; consentimento específico e revogável para a conexão bancária (art. 8º); registro das operações (art. 37); segurança desde o projeto (art. 46); direitos do titular, incluindo eliminação.
- **Incidentes:** [Resolução CD/ANPD nº 15/2024](https://higa.me/notas/normas/rcis-anpd) (texto em site de terceiro): **dados financeiros** são um dos critérios de risco relevante; aviso à ANPD e aos titulares em 3 dias úteis, em dobro para agente de pequeno porte; registro de incidentes por 5 anos.
- **Pequeno porte:** a [Resolução CD/ANPD nº 2/2022](https://www.normasbrasil.com.br/norma/resolucao-2-2022_426801.html) inclui pessoas naturais; perde o benefício quem faz tratamento de alto risco (um critério geral **e** um específico). **Inferência:** um beta pequeno, sem decisão automatizada nem dado sensível, se enquadra.
- **Pendência que já existe:** nome e e-mail do responsável ainda são marcadores (`src/lib/legal/documents.ts:23-25`). Preencher antes de qualquer convite.
- **Cuidado:** descrições de extrato trazem nomes e às vezes CPF parcial de outras pessoas (Pix), e podem revelar saúde ou religião. Não registrar em log.

### 5.2 Regulação do Open Finance: mudou em outubro de 2026

A [Resolução Conjunta nº 21, de 22/10/2026](https://normativos.bcb.gov.br/Lists/Normativos/Attachments/51028/Res_Conj_0001_v10_P.pdf) (arts. 36 a 39 e 52-A do texto consolidado) passou a exigir, de empresa não autorizada que recebe dados por parceria:
- consentimento do cliente **para cada parceira**, no ambiente da instituição integradora;
- contrato, com vedação de repassar os dados a terceiros;
- capacidade da parceira atestada por **auditor independente registrado na CVM**, ao menos uma vez por ano;
- eliminação dos dados ao fim da finalidade;
- nome da parceira não pode usar termos típicos de instituições do sistema financeiro (art. 36, §5º, IV).

A própria [Pluggy explica](https://www.pluggy.ai/blog/resolucao-conjunta-21-open-finance) que isso alcança seus clientes parceiros; o cronograma de adequação dos contratos ainda não foi publicado. Ver também [Belvo](https://belvo.com/pt-br/blog/rc-21-open-finance/) e [Capital Aberto](https://capitalaberto.com.br/economia-e-financas/2026/12/open-finance-busca-destravar-adesao-das-empresas).

**Inferências:**
- O uso pessoal (o titular pegando os próprios dados) não é uma parceria.
- Para **monetizar** com integração, o custo real é plano do agregador **mais** auditoria anual (valor não encontrado). Isso pode inviabilizar o projeto de uma pessoa só.
- Revendedores baratos que não dizem qual instituição está por trás merecem desconfiança, porque a parceira não pode repassar dados.
- Na escolha do nome do app, evitar palavras como "banco", "pay", "invest" ou "crédito".

---

## Recomendação

1. **Fase 0, sem código (P).** O dono cria o Passport, conecta os bancos dele e confere, contra o app do banco, as **duas últimas faturas fechadas e a aberta**: total, vencimento, parcelas, estornos, pagamento da fatura e data da última atualização. **Só seguir se os totais fechados baterem.**
2. **Fase 1, só o dono (M/G).** Pages Function travada no id dele, botão "Sincronizar", mesma tela de pré-visualização, cifra no navegador. Só no modo nuvem, opcional. O trabalho maior está nos itens da seção 4.5, não na chamada à API.
3. **Amigos (P/M).** Continuam por arquivo, melhorado: aceitar OFX na fatura, "compartilhar para o FinançasPro" no Android e corrigir o estorno na fatura. Isso resolve parte da dor do "CSV podre" sem custo nem novo terceiro.
4. **Não fazer agora:** leitura de notificações ou e-mail, IA, webhooks, plano pago.
5. **Antes de prometer monetização:** pedir proposta à Pluggy e orientação jurídica sobre a RC 21.

**Principal risco:** depender de um plano gratuito de um único fornecedor, que pode mudar de regra, com dados que hoje têm falhas relatadas. Por isso a importação por arquivo continua como caminho principal e de reserva.

---

## Decisões que o dono precisa tomar

1. **Integração só para você**, com os amigos seguindo por arquivo, está bom?
2. **Aceita** que a Pluggy veja e armazene seus dados e que eles passem em claro pela Cloudflare na sincronização?
3. Vai fazer o **teste da Fase 0** antes de mandar construir? Quais bancos e cartões você usa de fato?
4. Quer **perguntar à Pluggy** se os amigos podem usar chaves próprias (texto na seção 3)?
5. **IA:** adiar, como recomendado?
6. Preencher **nome e e-mail** do responsável na política de privacidade.

---

## Confiança e lacunas

**Alta:** pessoa física não participa direto; gratuito da Pluggy é só pessoal, até 5 conexões; preço de entrada da API comercial; limites da Cloudflare; texto da RC 21 e da LGPD.

**Média:** qualidade de faturas e parcelas pelo Passport (documentação contra relatos); frequência diária de atualização (só terceiros); efeito da RC 21 sobre um app pequeno.

**Não confirmado:**

| O que falta | Como resolver |
|---|---|
| Chaves próprias dos amigos dentro do app | Resposta escrita da Pluggy |
| Termos específicos do Passport (só achei páginas de produto e o aviso de privacidade) | Ler o aceite na hora de criar a conta |
| Validade exata da autorização no "Acesso via API" do Passport | Ver `consentExpiresAt` no teste |
| Faturas e parcelas nos bancos do dono | Fase 0 |
| Preço da Belvo, TecnoSpeed e Klavi; custo da auditoria | Proposta comercial |
| Se a API da Pluggy aceita chamada direta do navegador (CORS) | Irrelevante na arquitetura recomendada |
| API de extrato PF por banco, fora o Inter | Verificar o portal de cada banco que o dono usa |
