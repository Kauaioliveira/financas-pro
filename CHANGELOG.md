# Changelog

Mudanças relevantes para quem usa o FinançasPro. O formato segue o [Keep a Changelog](https://keepachangelog.com/pt-BR/1.1.0/). O projeto ainda não publica versões numeradas.

## [Não lançado]

### Alterado

- **Sincronizar com o banco não pede mais para configurar.** O app lê as contas e vai direto para a conferência: descobre o banco, liga no cartão que já existe ou cria um, tira o vencimento e o fechamento do banco, das faturas ou das compras (ou estima, e corrige depois) e calcula a data de início. Só pergunta o que não dá para saber, uma coisa por conta. **Alterar** abre os campos e substitui o botão **Rever contas**. Vínculos, cartões e datas já configurados continuam como estavam; se o banco indicar outro fechamento para um cartão seu, o app só sugere.
- **O que já está no app é reconhecido**, mesmo com descrição diferente: mesmo cartão ou banco, mesmo valor e até 2 dias. Na sincronização, a lista aparece na conferência com **É outro lançamento**; na importação de um arquivo de um período que já veio do banco, com **Incluir mesmo assim**. Parcelas não dobram.
- **Inter** entrou na lista de bancos.
- **A lista de bancos cresceu de 10 para mais de 50** (PicPay, C6, PagBank, Next, cooperativas, bancos regionais, emissores de cartão), em ordem alfabética, com **Outro banco** no fim para o que faltar. A sincronização reconhece os novos sozinha, e a busca de banco ignora acentos.
- **Conexão que não traz conta nem cartão aparece como aviso** na sincronização, e o painel explica como trazer outro banco.

### Adicionado

- **Excluir compra de cartão e excluir cartão**, pela lixeira na aba **Cartão de Crédito**, com confirmação. Faturas e totais são recalculados. O excluído não volta na fusão entre aparelhos, mesmo que o outro tenha editado, nem na próxima sincronização com o banco, e o backup guarda a exclusão.

### Corrigido

- **Conta do PicPay ficava de fora da sincronização**, ou só podia entrar com outro banco. Quem escolheu **Não trazer** ou um banco errado troca em **Alterar**, e a data de início não fica mais presa à do banco errado.
- **Mudar o fechamento ou o vencimento do cartão não reorganizava as compras já importadas.** Agora elas vão para as faturas dos dias novos, depois de uma confirmação que mostra o que muda. Faturas pagas ficam como estavam (compras, valor e datas), a não ser que você marque para reorganizá-las também. Fatura informada pelo banco mantém o total e as datas.
- A janela de **Editar cartão** aberta pelo painel de importação podia ficar fora da tela.
- **Parcela com a data da compra original** ia para a fatura do mês da compra, ou sumia sem aviso quando vinha sem ano. Agora ela entra na fatura do arquivo (achada pelo vencimento, pelo período ou pelas compras à vista). O que não dá para saber aparece em **Confira antes de confirmar**, inclusive linha com data ilegível. O que já estava gravado não é movido: o app avisa.
- **Estorno em fatura de CSV ou PDF aumentava o total.** Linha de crédito (sinal contrário ao das compras, ou que diga estorno, devolução ou reembolso) agora entra como **Estorno** e diminui a fatura. Pagamento da fatura continua de fora. Nada que já estava gravado muda sozinho: ao reimportar um arquivo cujo estorno tinha entrado como compra, o app avisa e não soma nada; para corrigir, exclua a compra e importe de novo.

### Adicionado

- **Sincronização com o banco** (só no modo nuvem, só para o dono do site, desligada por padrão), no topo da aba **Importar Extrato**: traz conta, compras, estornos, parcelas e faturas oficiais pela Pluggy (Open Finance), com pré-visualização antes de gravar. O pagamento da fatura é reconhecido e não conta duas vezes, a conta nunca vira **Crédito**, e o que você desmarca ou apaga não volta. As credenciais ficam só no servidor (`functions/api/bank.ts`). Para publicar, veja [`docs/deploy/cloudflare.md`](docs/deploy/cloudflare.md#sincronização-com-o-banco-opcional).
- **Estorno** no cartão: diminui a fatura e a categoria, tanto no que vem do banco quanto na fatura importada por CSV ou PDF. O que já estava no app soma como antes.
- **Fatura oficial**: quando o banco informa a fatura, valem o total e as datas dela. A diferença até a soma das compras aparece como **Ajustes da fatura**.
- **Categorização com IA** (só no modo nuvem, desligada por padrão), na aba **Regras**: sugere categoria para o que as regras deixaram em **Outros**, usando a API da Anthropic (`claude-haiku-5-5`, trocável por `ANTHROPIC_MODEL`). O texto exato é mostrado antes do envio, com CPF, CNPJ, e-mail, telefone e números longos mascarados, e PIX e transferências desmarcados. As sugestões são revisadas antes de aplicar, cada categoria confirmada vira uma regra, e a troca entre crédito e débito vem desmarcada. A chave fica só no servidor (`functions/api/categorize.ts`). Para publicar, veja [`docs/deploy/cloudflare.md`](docs/deploy/cloudflare.md).
- **Orçamento por categoria** na aba nova **Orçamento**: teto mensal por categoria, sugestão de cada teto pela média ponderada dos últimos meses fechados (arredondada para cima, em múltiplos de R$ 10) e o botão **Usar as sugestões** para as categorias ainda sem teto. Para o mês escolhido, cada categoria mostra o gasto contra o teto (conta + faturas do mês), com **Atenção** a partir de 80% e **Estourou** a partir de 100%. O painel ganhou um resumo do orçamento do mês. Os tetos ficam no cofre cifrado, entram no backup e se juntam por categoria na sincronização entre aparelhos.
- **Gráficos de gastos no painel**: rosca com as categorias do mês escolhido (conta + faturas) e barras empilhadas com as 5 maiores categorias dos últimos 6 meses. Cada categoria mantém a mesma cor nos dois gráficos; o resto vira **Outros**.
- **Projeção de gastos** para o mês atual e os 2 seguintes, com faixa provável, média mensal, tendência e o total **já comprometido no cartão**. A projeção usa só meses fechados e nunca fica abaixo das faturas que já existem para cada mês.
- **Plano de evolução** para finanças pessoais completas: [`docs/PLANO-DE-EVOLUCAO.md`](docs/PLANO-DE-EVOLUCAO.md).

- **Instalar como aplicativo (PWA)**: ícone na tela inicial do celular e do computador, janela própria e abertura **sem internet**. No modo local o app funciona inteiro offline; no modo nuvem ele abre pelo cache e mostra **Sem sincronizar**. Só os arquivos do app ficam guardados: nenhuma resposta do servidor, nem o cofre cifrado, entra em cache. Versão nova nunca é aplicada sozinha — aparece o aviso **Nova versão do FinançasPro disponível** com o botão **Atualizar agora**.
- **Kit de recuperação renovável.** Em **Configurações → Kit de recuperação → Gerar kit novo**, o app pede a senha da conta, mostra uma folha imprimível com id curto e data, pede **3 palavras sorteadas** e só então gira a chave dos dados e grava. O kit anterior deixa de abrir a conta.
- **Folha imprimível do kit**, com id, data, as 12 palavras numeradas e instruções de uso, no cadastro e a cada kit novo.
- **Modo nuvem opcional** (Supabase + Cloudflare), ligado por `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`: conta por e-mail com confirmação, cofre cifrado na nuvem, sincronização entre aparelhos, **Esqueci a senha** e **Abrir dados com o kit**. Sem essas variáveis, o app continua 100% local e o código de nuvem nem entra no arquivo publicado.
- **Selo de sincronização** no topo (**Sincronizado**, **Sincronizando...**, **Sem sincronizar**).
- **Fusão automática entre aparelhos**: quando dois aparelhos editam ao mesmo tempo, o app junta as alterações por registro e avisa quantos conflitos houve (nesses, fica a versão deste aparelho). O diálogo de escolha continua para o que a fusão não resolve.
- **Política de privacidade e termos do beta** dentro do app, em português simples: o que o servidor guarda, onde ficam os dados, a transferência internacional, prazos, direitos e como pedir a exclusão. Abrem pelo rodapé do login, por Configurações ou pelos endereços `#/privacidade` e `#/termos`.
- **Responsável e e-mail de contato** preenchidos na política de privacidade e nos termos do beta; o aviso em amarelo de dados faltando saiu das páginas.
- **Consentimento no cadastro da nuvem**: duas caixas separadas e desmarcadas (documentos e transferência internacional). Sem as duas, o botão de criar conta fica desabilitado. A data e a versão do texto aceito ficam gravadas junto da conta.
- **Dar opinião dentro do app** (só no modo nuvem): botão no topo, tipo (defeito, ideia, elogio, outro), mensagem de até 2.000 caracteres com contador, e envio automático do nome da tela e da versão do app. Nenhum dado financeiro é enviado.
- **Beta fechado por lista de e-mails**: quem não está na tabela `beta_allowlist` não consegue criar conta.
- **Tela de erro quando o cofre não abre**, com **Tentar de novo**, **Sair da conta** e **Restaurar backup**. Antes de restaurar, o app guarda no navegador uma cópia dos dados que não abriram.
- **Aviso fixo quando uma gravação falha** (armazenamento cheio, por exemplo), com a opção de tentar de novo. Os dados pendentes continuam na fila em vez de serem descartados.
- **Banco de dados versionado**: `supabase/migrations/0001_init.sql` (tabelas, políticas e funções) e `supabase/tests/0001_init_check.sql` para conferir o esquema num projeto de teste.
- **Guias de publicação**: [`docs/deploy/supabase.md`](docs/deploy/supabase.md) e [`docs/deploy/cloudflare.md`](docs/deploy/cloudflare.md).
- **Site publicado no Cloudflare Pages** a partir da `main` (build `npm run build`, saída `dist`); o `wrangler.jsonc` ficou só como caminho alternativo para quem quiser migrar para Workers.
- **Guia de recuperação de conta para quem usa o app**: [`docs/RECUPERACAO-DE-CONTA.md`](docs/RECUPERACAO-DE-CONTA.md).
- **Guarda de bundle** (`npm run check:bundle`): o build falha se uma chave secreta do Supabase (`sb_secret_...` ou `service_role`) aparecer no site, e a CI ainda exige que o build local não contenha código de nuvem.
- Cabeçalhos de segurança (`public/_headers`), CSP montada no build com a origem do Supabase, `wrangler.jsonc` e `.env.example`.
- Importação de fatura de cartão de crédito na aba **Cartão de Crédito** → **Importar fatura**. Aceita CSV ou PDF com texto selecionável. O fluxo pede para escolher ou cadastrar o cartão e mostra uma pré-visualização agrupada por fatura, com fechamento, vencimento e o mês em que cada total entra nos gastos. Antes, o leitor de fatura existia no código, mas nenhuma tela o usava.
- A importação de fatura respeita os formatos aceitos por cartão (CSV, PDF ou os dois). Se você trocar de cartão com uma pré-visualização aberta, o arquivo é lido de novo.
- A mensagem de resultado da importação (extrato e fatura) informa quantos lançamentos entraram e quantos foram ignorados por já existirem, com a lista dos ignorados.
- A pré-visualização de uma importação fica em memória ao trocar de aba. Com uma pré-visualização pendente, o navegador pede confirmação antes de fechar ou recarregar a página.
- Erros de leitura mostram um botão com a ação de recuperação (escolher outro arquivo, escolher banco, cadastrar ou editar cartão).
- No extrato, um arquivo enviado antes de escolher o banco é lido assim que o banco é escolhido.
- Guia [`docs/IMPORTACAO-E-CALCULOS.md`](docs/IMPORTACAO-E-CALCULOS.md) explica como o app conta o dinheiro, a regra de repetidos e as limitações conhecidas.

### Alterado

- **Política de privacidade e termos** (versão 2026-12-26): descrevem a categorização com IA e a sincronização com o banco como exceções à promessa de que o servidor não vê os dados. Quem já tinha ligado a IA precisa aceitar o texto novo para continuar usando.
- O painel e a aba **Cartão de Crédito** abrem, no máximo, no mês seguinte ao atual: parcelas futuras não levam mais a tela para daqui a muitos meses. Os outros meses continuam na lista.
- **Regras na importação**: as regras salvas passam a valer já na importação para os lançamentos que ficariam em **Outros**.
- A guarda de bundle também recusa uma chave da Anthropic (`sk-ant-`) ou o nome de uma credencial da Pluggy no site.
- **Backup (formato v2).** O arquivo exportado passa a abrir com **o kit de recuperação ou com a senha da conta**, as duas coisas como estavam no dia da exportação. **A senha separada de backup deixou de existir**: o app não pede mais uma senha na exportação. Backups antigos (v1) continuam abrindo com a senha própria deles, e o JSON legado continua sendo aceito.
- **Cadastro pede 3 palavras do kit** em vez da caixa "eu anotei". O kit também passou a ter id curto e data.
- **O cofre nunca é sobrescrito quando não abre.** Antes, uma falha de leitura podia ser tratada como cofre vazio; agora ela vira um erro tipado e uma tela de erro.
- **Nada é gravado com uma chave velha.** Depois de uma troca de senha ou de kit (nesta aba ou em outra), a gravação antiga é recusada e os dados esperam a sessão nova.
- Contas na nuvem exigem senha de **pelo menos 12 caracteres**, recusam senhas comuns e senhas que contenham o e-mail. Contas locais seguem com o mínimo de 6.
- **Regra de repetidos.** Lançamentos idênticos no mesmo arquivo agora são mantidos: o app compara quantidades, então se o cofre tem 1 e o arquivo traz 2 iguais, entra 1. A descrição passa a ser comparada sem diferenciar maiúsculas e ignorando espaços extras.
- **Regra de repetidos da fatura.** O nome do arquivo deixou de fazer parte da comparação. Reenviar a mesma fatura com outro nome não duplica as compras.
- **Aplicar** (aba **Regras**) passa a recalcular também o tipo dos lançamentos de extrato, não só a categoria.
- Interface mais compacta (escala de espaçamento `--spacing: 0.22rem`). Modais têm altura máxima e rolam em telas baixas.

### Corrigido

- **Tela em branco ao abrir sem internet** quando o servidor responde os arquivos do app com o cabeçalho `Vary`: o app achava os arquivos guardados, mas os descartava.
- Lançamentos de débito (ex.: `COMPRA CARTAO DEBITO`), boletos com data na descrição (ex.: `BOLETO 01/08`) e entradas de dinheiro (ex.: `CREDITO SALARIO`) eram classificados como Crédito e ficavam fora de todos os totais.
- Um reset de CSS fora de `@layer` zerava todo padding e margin do Tailwind no app inteiro.
- Em telas baixas, a navegação do menu lateral rola em vez de se sobrepor ao topo e ao rodapé do menu.

### Segurança

- O leitor de PDF (`pdfjs-dist`) foi atualizado para a versão 6, que corrige a execução de JavaScript ao abrir um PDF malicioso ([GHSA-hq66-cqwq-w95j](https://github.com/advisories/GHSA-hq66-cqwq-w95j)). Também foram atualizados `papaparse`, `zod` e `es-toolkit`, que tinham alertas de severidade alta.

### Atenção ao atualizar

- **O backup mudou de formato.** A exportação não pede mais uma senha: o arquivo novo abre com **o kit de recuperação ou com a senha que a conta tinha no dia da exportação**. Ao restaurar, o app pergunta qual das duas você vai usar. **Backups v1 antigos continuam válidos** e continuam abrindo com a senha de backup que você escolheu na época.
- **Gerar um kit novo invalida o anterior de verdade.** A operação gira a chave dos dados: depois de confirmada, o kit antigo não abre mais a conta. Ele ainda abre os **backups exportados antes** da troca. Guarde a folha nova e destrua a antiga só depois de conferir os backups que quiser manter.
- **Contas locais existentes continuam abrindo sem nenhuma migração.** Nada a fazer: o formato do cofre e da conta no navegador não mudou.
- **O modo nuvem é opcional e não liga sozinho.** Sem `VITE_SUPABASE_URL` e `VITE_SUPABASE_ANON_KEY`, nada muda no seu uso: os dados continuam só no seu navegador.
- **No modo nuvem, o link de "Esqueci a senha" só funciona no navegador em que você o pediu**, e **trocar o e-mail da conta quebra o login** (o salt da senha deriva do e-mail).
- **Totais podem mudar.** Com a correção da classificação, lançamentos que antes sumiam passam a contar em **Entradas** ou **Saídas em conta**.
- **Dados já importados mantêm o tipo antigo.** Reimportar o mesmo extrato não corrige, porque as linhas são reconhecidas como repetidas. Para recalcular, abra a aba **Regras** e clique em **Aplicar**. O botão fica desativado quando a lista de regras está vazia; nesse caso, clique antes em **Regras prontas**.
- Veja as [limitações conhecidas da importação de fatura](docs/IMPORTACAO-E-CALCULOS.md#5-limitações-conhecidas) antes de importar: estornos aumentam o total da fatura, e compras importadas não podem ser excluídas individualmente.
