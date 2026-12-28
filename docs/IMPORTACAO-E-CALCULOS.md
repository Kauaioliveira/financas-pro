# Importação e cálculos: como o FinançasPro conta o seu dinheiro

Este guia é para quem usa o app e quer entender por que um valor aparece no mês em que aparece. Ele explica como importar extratos e faturas, quais lançamentos o app considera repetidos e onde os números podem sair diferentes do que o banco mostra.

As regras foram conferidas no código-fonte. Quem mantém o projeto encontra, no fim, a tabela [Onde está cada regra](#onde-está-cada-regra).

## Resumo

- **Compra no cartão não conta no dia da compra.** Ela entra nos gastos somada ao total da fatura, no **mês de vencimento** dessa fatura.
- A fatura conta nos gastos do mês de vencimento **mesmo que você não a marque como paga**.
- Compra feita **depois** do dia de fechamento vai para a fatura seguinte. Compra feita **no** dia de fechamento fica na fatura atual.
- **Compras abertas** são as compras cuja fatura vence depois do mês que você está vendo. Elas aparecem separadas e ficam fora do total de gastos do mês.
- No extrato bancário, o **pagamento da fatura** e os lançamentos do tipo **Crédito** ficam fora dos gastos. O cartão já é contado pela fatura, então contar os dois duplicaria o valor.
- Ao importar, o app ignora lançamentos que já estão salvos. Lançamentos idênticos vindos do mesmo arquivo são mantidos.
- **Estorno** diminui a fatura, venha do arquivo ou do banco. Na [sincronização com o banco](#sincronizar-com-o-banco-só-para-o-dono-do-site), vale ainda o total oficial do banco.

---

## 1. Compras no cartão de crédito

### Em qual fatura cada compra cai

O app decide pela data da compra e pelos dias de fechamento e vencimento cadastrados no cartão (aba **Cartão de Crédito** → **Novo cartao** ou o lápis de edição).

| Data da compra | Fatura |
|---|---|
| Até o dia de fechamento, inclusive | Fatura que fecha neste mês |
| Depois do dia de fechamento | Fatura que fecha no mês seguinte |

O vencimento é calculado a partir do mês de fechamento:

| Configuração do cartão | Vencimento |
|---|---|
| Dia de vencimento **maior** que o de fechamento (ex.: fecha 3, vence 10) | No mesmo mês do fechamento |
| Dia de vencimento **menor ou igual** ao de fechamento (ex.: fecha 25, vence 5) | No mês seguinte ao fechamento |

Se o dia configurado não existe no mês (por exemplo, dia 31 em abril), o app usa o último dia do mês.

**Exemplo 1**: cartão que fecha no dia 3 e vence no dia 10.

| Compra | Fecha em | Vence em | Entra nos gastos de |
|---|---|---|---|
| 02/09/2026 | 03/09/2026 | 10/09/2026 | setembro de 2026 |
| 03/09/2026 | 03/09/2026 | 10/09/2026 | setembro de 2026 |
| 04/09/2026 | 03/10/2026 | 10/10/2026 | outubro de 2026 |

**Exemplo 2**: cartão que fecha no dia 25 e vence no dia 5.

| Compra | Fecha em | Vence em | Entra nos gastos de |
|---|---|---|---|
| 20/03/2026 | 25/03/2026 | 05/04/2026 | abril de 2026 |
| 26/03/2026 | 25/04/2026 | 05/05/2026 | maio de 2026 |

A pré-visualização da importação mostra essa distribuição antes de salvar. Cada fatura aparece com as datas de fechamento e vencimento, e cada compra aparece com a coluna **Entra nos gastos de**.

### Quando a fatura entra nos gastos

O valor que entra nos gastos do mês é o **total da fatura** que vence naquele mês. O total é a soma das compras importadas para aquela fatura. Não conta o total impresso no PDF do banco (veja [Limitações](#5-limitações-conhecidas)). A exceção é a fatura trazida pela sincronização com o banco, que usa o total oficial.

Marcar a fatura como paga **não muda** o mês nem o valor dos gastos. Uma fatura que venceu em setembro e não foi marcada como paga continua contando em setembro.

### Compras abertas

Quando você escolhe um mês no Dashboard ou na aba **Cartão de Crédito**, o card **Compras abertas** soma as compras que atendem às duas condições:

1. a fatura da compra vence **depois** do mês escolhido;
2. essa fatura **não** está marcada como paga.

Essas compras não entram em **Faturas no mês** nem no total de gastos do mês escolhido. Elas passam a contar no mês em que a fatura vencer.

Na prática, se você olha o mês atual, **Compras abertas** mostra o ciclo em andamento. Também inclui uma fatura que já fechou mas só vence no mês seguinte.

### O que "Marcar como paga" muda

Na lista **Faturas do ciclo** (aba **Cartão de Crédito**), abra a fatura e clique em **Marcar como paga**. Isso:

- tira as compras dessa fatura de **Compras abertas** e de **Compras em aberto**;
- tira o total dela de **Faturas pendentes**;
- **não** altera os gastos do mês de vencimento.

### Mudar o fechamento ou o vencimento

Ao salvar dias novos, as compras já gravadas vão para as faturas desses dias. Antes, o app mostra quantas mudam e o valor de cada fatura afetada.

- **Faturas pagas** ficam como estavam: compras, valor e datas. Uma compra que entraria ou sairia de uma fatura paga fica onde está. Para reorganizar tudo, marque **Reorganizar também as faturas pagas**. Ao marcar uma fatura guardada como pendente, as compras voltam a seguir os dias do cartão.
- **Fatura informada pelo banco** mantém total e datas, e continua paga se estava. A diferença até a soma das compras aparece em **Ajustes da fatura**.
- Voltar aos dias anteriores reorganiza de novo pela data de cada compra.

### Excluir compra ou cartão

Na aba **Cartão de Crédito**, a lixeira de cada compra (dentro da fatura aberta na lista) e a de cada cartão pedem confirmação. Faturas e totais são recalculados na hora, inclusive os de meses passados.

- A compra excluída pode voltar **importando o arquivo de novo** ou restaurando um backup. Não volta pela sincronização com o banco nem pela fusão entre aparelhos.
- Excluir o cartão leva as compras e faturas dele. A conta do banco que o alimentava passa a **Não trazer** (mude em **Sincronizar**, no **Alterar** dela).
- O pagamento da fatura que está no extrato continua marcado como **Pagamento de Fatura**, fora dos gastos.
- Em fatura com total informado pelo banco, excluir uma compra não muda o total: a diferença passa para **Ajustes da fatura**.

---

## 2. Extrato bancário

### Como o tipo de cada lançamento é decidido

Ao importar um extrato, o app classifica cada linha pela descrição e pelo sinal do valor. A regra para na primeira condição verdadeira:

| Ordem | Condição (a descrição contém, sem diferenciar maiúsculas) | Tipo |
|---|---|---|
| 1 | `pagamento fatura`, `pagto fatura`, `pgto fatura` ou `pagamento da fatura` | Transferência (e categoria **Pagamento de Fatura**) |
| 2 | `pix` | PIX |
| 3 | Valor **negativo**, descrição sem `debito` e com `cartao`, `credito`, `fatura`, `parcela` ou `parc ` | Crédito |
| 4 | `transferencia`, `ted`, `doc` ou `transf` | Transferência |
| 5 | Qualquer outra | Débito |

Lançamentos de entrada (valor positivo) nunca viram Crédito. Por isso `CREDITO SALARIO` é classificado como Débito e conta como entrada.

### O que entra em cada número

| Número | O que soma |
|---|---|
| **Entradas** | Lançamentos do mês com valor positivo (exceto os do tipo Crédito, que só existem em dados importados antes desta versão) |
| **Saídas em conta** | Lançamentos do mês com valor negativo, tipo Débito, PIX ou Transferência, exceto pagamento de fatura |
| **Faturas no mês** | Total das faturas de cartão que vencem no mês |
| Gastos do mês (gráfico **Entradas vs gastos** e comparação com o mês anterior) | **Saídas em conta** + **Faturas no mês** |
| **Saldo do mes** | **Entradas** − gastos do mês |

### O que fica fora dos gastos e por quê

- **Lançamentos do tipo Crédito.** O app entende que são compras no cartão de crédito, que já são contadas pela fatura.
- **Pagamento da fatura.** Um lançamento fica fora quando a descrição contém um dos textos da linha 1 da tabela acima **ou** quando a categoria é **Pagamento de Fatura**. Pagar a fatura pela conta não soma de novo o que já foi contado pela fatura.

### Se um lançamento caiu no lugar errado

Não dá para editar o tipo ou a categoria de um lançamento na aba **Transações** (lá só é possível excluir). O caminho é criar uma regra:

1. Abra a aba **Regras** e clique em **Nova regra**. Em **Texto para procurar**, coloque um trecho da descrição do lançamento.
2. Para tirar um pagamento de fatura dos gastos (por exemplo, um PIX para o cartão), coloque **Pagamento de Fatura** em **Categoria**. A comparação ignora maiúsculas.
3. Clique em **Salvar**. Você deve ver "Regras salvas no cofre."
4. Clique em **Aplicar**. O app recalcula a categoria de todos os lançamentos e compras já importados, e o **tipo** dos lançamentos de extrato. Você deve ver "Regras salvas e aplicadas nas transações existentes."

As regras salvas também valem **na importação**, para o que o app deixaria em **Outros**. Os demais lançamentos continuam com a categoria automática até você clicar em **Aplicar**.

Clique em **Salvar** antes de **Aplicar**. Hoje, **Aplicar** usa as regras que já estavam salvas antes do clique. Uma regra nova ou editada só vale no clique seguinte.

> **Dados importados antes desta versão.** Versões anteriores marcavam como Crédito lançamentos de débito, boletos com data na descrição e algumas entradas, que por isso sumiam dos totais. Reimportar o mesmo arquivo não corrige, porque as linhas são reconhecidas como repetidas. Para recalcular os tipos, clique em **Aplicar** na aba **Regras**. O botão fica desativado enquanto não houver pelo menos uma regra. Se você não tem nenhuma, clique em **Regras prontas** (elas já são salvas) e depois em **Aplicar**.

---

### Organizar "Outros" com IA (só no modo nuvem)

Na aba **Regras**, o painel **Organizar "Outros" com IA** vem desligado. Depois de ligado:

1. **Ver o que seria enviado** mostra o texto exato de cada descrição. PIX e transferências vêm desmarcados.
2. **Enviar** pede as sugestões (até 50 descrições por vez). A IA pode errar.
3. Revise e clique em **Aplicar o que está marcado**. Cada categoria aplicada vira uma regra, quando a descrição tem um trecho que identifica o lugar.

A IA também pode sugerir trocar **Débito** por **Crédito**, ou o contrário. A caixa vem desmarcada porque muda os números:

- como **Crédito**, o lançamento sai dos gastos do extrato. Ele só conta pelo total da fatura, no mês do vencimento. A troca **não** cria a compra na fatura: sem importar a fatura, o valor some dos totais;
- como **Débito**, passa a contar na data do lançamento. Se a mesma compra está numa fatura importada, conta duas vezes.

O tipo que você escolheu não é recalculado pelo botão **Aplicar**.

---

## 3. Importar

### Extrato bancário

1. Abra a aba **Importar Extrato**.
2. Em **Selecione o Banco**, clique em **Escolher** e escolha o banco. O último banco usado fica salvo.
3. Arraste o arquivo ou clique para escolher. Formatos aceitos:
   - **CSV, OFX e QFX** de qualquer banco da lista. O leitor é o mesmo para todos, e o banco escolhido só identifica a origem dos lançamentos.
   - **PDF** só de **Neon** e **Banrisul**, com texto selecionável. Para outros bancos aparece a mensagem "PDF bancario ainda nao suportado para <banco>. Use CSV, OFX ou QFX."
4. Confira a **Pré-visualização**. Nada foi salvo ainda.
5. Clique em **Importar**. Você deve ver, por exemplo, "12 transações importadas · 3 já existiam e foram ignoradas."

### Fatura do cartão

1. Abra a aba **Cartão de Crédito** e clique em **Importar fatura**.
2. Em **Cartão da fatura**, escolha o cartão. Se não houver nenhum, clique em **Cadastrar cartão** e informe os dias de fechamento e vencimento. Com um único cartão cadastrado, ele já vem escolhido.
3. Em **Arquivo da fatura**, envie um **CSV** ou um **PDF com texto selecionável**. PDF escaneado ou foto não funciona. O cartão só aceita os formatos marcados no cadastro dele.
4. Confira a **Pré-visualização**. Ela mostra as compras agrupadas por fatura, com fechamento, vencimento e o mês em que cada total entra nos gastos.
5. Clique em **Confirmar importação**. Você deve ver, por exemplo, "25 compras importadas." e "Entram nos gastos de setembro de 2026, pelo total de cada fatura."

Na leitura da fatura, o app **descarta** as linhas cuja descrição contém `pagamento`, `fatura`, `limite`, `saldo anterior`, `total`, `encargos`, `juros` ou `anuidade`.

**Estorno e crédito.** Uma linha diminui a fatura quando o sinal dela é o contrário do sinal das compras, ou quando a descrição diz estorno, devolução, reembolso ou compra cancelada. O sinal das compras é descoberto no próprio arquivo: positivo, a não ser que a maioria das linhas seja negativa e nenhum pagamento venha negativo. Linha de crédito que parece pagamento (`PGTO`, `PAG BOLETO`, `DEB EM CONTA`) é descartada, não vira estorno. A pré-visualização marca cada estorno.

Erros comuns:

| Mensagem | O que fazer |
|---|---|
| "Esse PDF está protegido por senha…" | Baixe a fatura sem senha no app do banco, ou envie o CSV. |
| "Nenhuma compra encontrada nesse arquivo…" | Todas as linhas lidas caíram no filtro acima ou não tinham data, descrição e valor. Confira se é a fatura do cartão. |
| "Não encontramos compras nesse PDF…" | Confira se é a fatura do cartão (não o extrato) e se o PDF tem texto selecionável. |
| "Esse PDF parece ser o extrato da conta Neon…" | Importe o arquivo na aba **Importar Extrato**. |
| "Não encontramos as colunas de data, descrição e valor nesse CSV…" | Use o CSV exportado pelo banco, sem linhas extras antes do cabeçalho. |
| "Envie a fatura em CSV ou PDF. Arquivos OFX e QFX são de extrato bancário…" | OFX/QFX vão na aba **Importar Extrato**. |
| "O cartão <nome> está configurado para aceitar só …" | Envie no formato aceito ou clique em **Editar cartão** e marque o outro formato. |

### Sincronizar com o banco (só para o dono do site)

No modo nuvem, o responsável pelo site pode trazer conta e cartões direto do banco, sem arquivo. O painel **Sincronizar com o banco** fica no topo da aba **Importar Extrato**, vem desligado e não aparece para outras contas. A configuração está em [`docs/deploy/cloudflare.md`](deploy/cloudflare.md#sincronização-com-o-banco-opcional).

1. Ligue o recurso, depois de ler o que muda na privacidade, e clique em **Sincronizar**.
2. O app lê as contas e vai direto para a conferência. No caso comum não há nada a preencher: cada conta mostra para onde vai, os dias do cartão, de onde vieram e a partir de que dia os lançamentos entram. **Alterar**, ao lado de cada conta, abre os campos, inclusive **Não trazer**. Trocar o banco de uma conta já ligada leva junto o que veio dela e o banco ainda informa; o que você digitou ou importou, e não foi reconhecido no que veio dela, fica no banco em que estava. No cartão, escolha **Criar um cartão novo**: as compras vão para ele, e o antigo fica para você excluir.
3. Confira o que vai entrar, os **reconhecidos** e desmarque o que não quiser. Nada foi salvo ainda.
4. Clique em **Adicionar**. Se algo ficou em **Outros**, o botão **Organizar com IA** leva à aba **Regras**.

#### O que o app decide sozinho

| Decisão | Como |
|---|---|
| Banco | Pelo código do banco (COMPE) da conta corrente; senão pelo nome da conexão ou da conta (nome que é palavra comum, como Original, Pan ou Next, só vale sozinho no nome da conexão); senão por um cartão do app com o mesmo final ou nome; para o cartão, pelo banco da conta corrente da mesma conexão. Sem nada disso, pergunta **só o banco**, e a resposta da conta corrente vale para o cartão |
| Cartão | Se há no app um cartão do mesmo banco, com vencimento compatível (até 3 dias), liga nele. Senão cria um, como **Nubank final 1234**. Pergunta **só qual é** quando dois servem igualmente, quando o vencimento do único não combina ou quando um cartão de outro banco já tem 3 ou mais das mesmas compras |
| Vencimento | O da conta; senão o dia mais repetido entre as faturas recentes. Sem nenhum, pergunta **só o dia** |
| Fechamento | O da conta; senão o das faturas; senão deduzido de em qual fatura cada compra caiu (parcelas não contam); senão **estimado** em 7 dias antes do vencimento |
| Data de início | O dia seguinte ao último lançamento que já existe no cartão ou banco (nunca depois de hoje); sem nenhum, o dia 1º de dois meses atrás |

Um fechamento **estimado** pelo app é corrigido sozinho quando uma sincronização posterior permite deduzi-lo, e as compras vão para as faturas do dia novo (faturas pagas e totais do banco não mudam). Um dia que **você** digitou nunca é trocado: se o banco indicar outro, a conferência só sugere, com a caixa desmarcada.

#### O que já estava no app

Um lançamento digitado ou importado é **reconhecido** no que vem do banco quando é do mesmo cartão ou banco, tem o mesmo valor em centavos e a data está a até 2 dias. É um para um: duas compras iguais continuam duas. O que já estava fica com a data, a descrição e a categoria que tinha. A conferência lista os reconhecidos; marque **É outro lançamento** para o do banco entrar também.

Vale no sentido contrário: ao importar um arquivo de um período que já veio do banco, a pré-visualização lista as linhas reconhecidas, que não entram, a não ser que você marque **Incluir mesmo assim**.

Parcelas só casam com a parcela de mesmo número (`3/10` com `3/10`), ainda que o arquivo e o banco a datem em meses diferentes.

O que muda na conta, em relação aos arquivos:

| Caso | Regra |
|---|---|
| Estorno no cartão | Entra como **Estorno** e **diminui** a fatura e a categoria |
| Pagamento da fatura visto no cartão | Não é compra e não entra. A pré-visualização mostra quantos foram reconhecidos, pelo texto ou por ter o valor e a data (até 3 dias) de um pagamento da fatura |
| Pagamento da fatura visto na conta | Entra como **Pagamento de Fatura**, fora dos gastos. É reconhecido pelo texto ou por ter o mesmo valor, até 3 dias de distância. Cada pagamento explica **uma** saída só |
| Saída que já estava no app e parece esse pagamento | A pré-visualização oferece corrigir. Desmarcada, continua como gasto e não é perguntada de novo |
| Pagamento de uma fatura que **não está** no app (anterior à data de início) | Continua como gasto quando só o valor o liga à fatura: é o único registro dela |
| Tipo na conta | Nunca é **Crédito**: o banco informa que é a conta. **Aplicar**, na aba **Regras**, não desfaz |
| Agendamento na conta | Não entra enquanto não acontece |
| Compra da fatura aberta e parcela futura | Entra como **Provisória**. Nas próximas vezes é atualizada, ou trocada se o banco não a trouxer mais |
| Fatura fechada | Valem o total, o fechamento e o vencimento do banco. A diferença até a soma das compras aparece como **Ajustes da fatura**: encargos, saldo anterior ou compra que não está no app |
| Fatura sem nenhuma compra no app | Conta pelo total do banco |

O que você desmarca, ou apaga depois na aba **Transações**, não volta. As próximas sincronizações releem 45 dias, para pegar o que o banco lançou atrasado. Uma provisória só é retirada quando a conexão está atualizada, todas as páginas foram lidas e veio alguma coisa. Um lançamento que não seja provisório nunca é retirado.

### Trocar de aba no meio da importação

A pré-visualização (de extrato ou de fatura) fica guardada **só na memória** enquanto você navega entre as abas. Ela nunca é gravada no navegador em texto legível. Ao voltar para a aba, a importação continua de onde parou.

A pré-visualização é descartada quando você sai da conta ou recarrega a página. Com uma pré-visualização pendente, o navegador pede confirmação antes de fechar ou recarregar a aba.

### Lançamentos repetidos

A cada importação, o app compara o arquivo com o que já está salvo e só adiciona o que é novo.

| Importação | Dois lançamentos são iguais quando têm os mesmos… |
|---|---|
| Extrato bancário | data + descrição + valor + banco |
| Fatura do cartão | cartão + data + descrição + valor |

Contra o que veio da [sincronização com o banco](#o-que-já-estava-no-app), o arquivo é comparado também por valor e data, porque a descrição muda.

- A descrição é comparada **sem diferenciar maiúsculas** e **ignorando espaços extras** (`Padaria  Pão` e `PADARIA PÃO` são iguais). Acentos contam: `Pão` e `Pao` são diferentes.
- Na fatura, o **nome do arquivo e o formato não contam**. Reenviar a mesma fatura com outro nome, ou em PDF depois de ter enviado o CSV, não duplica as compras.
- **Lançamentos idênticos no mesmo arquivo são mantidos.** O app compara quantidades: se você já tem 1 café de R$ 8,00 no dia 10 e o arquivo traz 2 iguais, entra 1.
- Reimportar o mesmo arquivo, ou um arquivo com período sobreposto, não duplica nada.

Depois de importar, a mensagem de resultado diz quantos lançamentos foram ignorados. Clique em **Ver as N transações ignoradas** (ou **Ver as N compras ignoradas**) para ver a lista.

---

## 4. Números da aba Cartão de Crédito

| Card | O que soma |
|---|---|
| **Compras em aberto** (topo) | Todas as compras de faturas não marcadas como pagas, de qualquer mês |
| **Faturas pendentes** (topo) | Total de todas as faturas não marcadas como pagas |
| **Fatura do mes** | Total das faturas que vencem no **Mes analisado** |
| **Compras abertas** | Compras cuja fatura vence depois do **Mes analisado** e não está paga |
| **Apos fechamento** | Mesmo valor e mesma contagem de **Compras abertas** |

---

## 5. Limitações conhecidas

### Estorno e crédito na fatura por arquivo

- **Crédito sem nome de pagamento** (sinal contrário e descrição que não diz o que é) entra como estorno. Se for o pagamento da fatura anterior escrito de um jeito que o app não reconhece, a fatura fica menor. Confira os estornos na pré-visualização antes de confirmar.
- **Importações antigas.** Versões anteriores gravavam o estorno como compra. Nada muda sozinho: ao reimportar o arquivo, o app avisa que o estorno não entrou. Exclua a compra errada e importe de novo.
- **Mais créditos que compras, sem linha de pagamento**: o app pode entender que as compras são as negativas. Confira a pré-visualização.

### Juros, encargos, anuidade e algumas compras não entram

As linhas com `juros`, `encargos` ou `anuidade` são descartadas. Então o total da fatura no app pode ficar **abaixo** do cobrado pelo banco. O filtro compara pedaços de texto. Por isso também descarta compras reais cujo nome contenha uma dessas palavras: `TOTALPASS` contém `total` e é descartada. IOF não é descartado.

### Parcelas com a data da compra original

Quando a descrição traz o número da parcela (`PARC 03/10`, `Parcela 3/10`, `(3/10)` ou `3/10` no fim) e a data é anterior à fatura do arquivo, a parcela entra na **fatura do arquivo**. O app descobre qual é essa fatura pelo vencimento escrito no PDF, pelo período ou pelas compras à vista. Data sem ano ganha o ano a partir do número da parcela.

A pré-visualização mostra **Confira antes de confirmar** quando:

- não deu para saber a fatura (arquivo de vários meses, ou que não diz nada): a parcela fica na fatura da data;
- o arquivo só tem parcelas: ela é colocada pelo número (data da compra + parcelas já passadas);
- a mesma compra aparece em duas parcelas (parcela futura impressa junto, ou antecipação): a menor fica na fatura do arquivo e as outras vão para as seguintes;
- uma linha tem data que o app não entende: ela **não entra**.

Parcela que uma versão anterior gravou na fatura antiga não é movida: exclua a compra e importe de novo.

Se o banco não imprimir o número da parcela na descrição, o app não tem como reconhecê-la. Ela fica na fatura da data e, no mês seguinte, é ignorada como repetida.

### Duas compras diferentes podem ser tratadas como uma

A regra de repetidos da fatura não considera o arquivo de origem. Duas compras realmente diferentes com mesmo cartão, data, descrição e valor, vindas de **arquivos diferentes**, viram uma só: a do segundo arquivo é ignorada. Dentro de um mesmo arquivo isso não acontece. A lista de compras ignoradas, mostrada depois da importação, permite conferir.

### No extrato, compra no débito descrita como "cartão" some dos gastos

Um lançamento negativo com `cartao`, `credito`, `fatura`, `parcela` ou `parc ` na descrição, sem a palavra `debito`, é classificado como Crédito e fica fora dos gastos. Exemplo: `COMPRA CARTAO MERCADO`. O mesmo vale para um pagamento de fatura escrito de outro jeito que contenha `fatura`.

Um pagamento de fatura feito por PIX (`PIX ENVIADO … FATURA`) é classificado como PIX e **conta** nos gastos, duplicando a fatura. Nos dois casos, corrija com uma regra (veja [Se um lançamento caiu no lugar errado](#se-um-lançamento-caiu-no-lugar-errado)).

### Transferência entre contas próprias vira gasto e entrada

Uma transferência de uma conta sua para outra aparece como gasto (Transferência) no extrato de origem e como entrada no de destino.

### A aba Transações soma diferente do Dashboard

O card **Saídas** da aba **Transações** soma todo valor negativo exceto pagamento de fatura, **incluindo** lançamentos do tipo Crédito. Por isso pode mostrar mais do que **Saídas em conta** no Dashboard.

### Sincronização com o banco

- **Saldo anterior conta nos dois meses.** Se você paga só parte de uma fatura, o que faltou vem somado no total oficial da seguinte. Como cada mês usa o total oficial, essa parte aparece nas duas.
- **Depois de reconectar o banco**, todos os ids mudam. O que é igual é reconhecido pelo conteúdo, mas o que você tinha desmarcado pode aparecer de novo, e uma provisória antiga que o banco não traz mais fica no app.
- **O reconhecimento pode errar para os dois lados.** Duas compras diferentes de mesmo valor, no mesmo cartão e a até 2 dias, parecem a mesma: confira a lista de reconhecidos. A mesma compra datada com mais de 2 dias de diferença, ou uma parcela sem número em nenhum dos lados com datas distantes, entra duas vezes: desmarque na conferência ou exclua depois.
- **Fechamento estimado ou deduzido pode errar por um ou dois dias**, sobretudo com poucas compras. Só pesa nas compras sem fatura do banco (a aberta e as parcelas futuras). Confira o dia na aba **Cartão de Crédito**.
- **Pagamento sem nome.** Um crédito no cartão que não diz que é pagamento, e que não bate com nenhum pagamento da fatura, aparece como **Estorno**. Confira os estornos na pré-visualização e desmarque o que não for.

### Bancos suportados

A lista tem os bancos, carteiras, cooperativas e emissores de cartão de uso comum no Brasil (`src/data/banks.ts`), em ordem alfabética, e **Outro banco** no fim, para o que não estiver nela.

| Importação | Formato | Suporte |
|---|---|---|
| Extrato | CSV, OFX, QFX | Leitor genérico, igual para todos os bancos |
| Extrato | PDF | Só Neon e Banrisul, cada um com leitor próprio |
| Fatura | CSV, PDF | Leitor genérico, igual para todos os bancos |

O leitor de fatura procura colunas (CSV) ou linhas (PDF) com data, descrição e valor. Não há leitor específico por banco. Os testes do repositório usam arquivos sintéticos, não faturas reais de nenhum banco. Por isso o resultado depende do layout do arquivo: confira sempre a pré-visualização.

---

## Onde está cada regra

| Regra | Arquivo | Função |
|---|---|---|
| Fatura de cada compra, fechamento e vencimento | `src/utils/credit.ts` | `getCardCycleMonth`, `getInvoiceCloseDate`, `getInvoiceDueDate`, `buildCardPurchase` |
| Status da fatura (aberta, fechada, paga) | `src/utils/credit.ts` | `getInvoiceStatus` |
| Montagem das faturas e total, estorno e fatura oficial | `src/utils/credit.ts` | `recalculateInvoices`, `purchaseValue`, `placeOnOfficialBills` |
| Detalhamento por categoria e "Ajustes da fatura" | `src/utils/breakdown.ts` | `createExpenseBreakdown`, `adjustmentEntries` |
| Sincronização com o banco: o que entra, atualiza e sai | `src/lib/bank/sync.ts` | `planBankSync`, `commitBankSync`, `splitCardEntries`, `suggestCutoff` |
| Banco, cartão e data de início de cada conta | `src/lib/bank/mapping.ts`, `identify.ts` | `configureAccounts`, `identifyBank` |
| Dias de fechamento e vencimento | `src/lib/bank/days.ts` | `deriveClosingDay`, `deriveDueDay` |
| Reconhecer o mesmo lançamento | `src/utils/recognize.ts` | `recognize` |
| Faturas do mês | `src/context/FinanceContext.tsx` | `getCardInvoicesByMonth` |
| Compras abertas | `src/context/FinanceContext.tsx` | `getOpenPurchasesForMonth`, `getCardMonthSnapshot` |
| Gastos do extrato no mês | `src/context/FinanceContext.tsx` | `getMonthExpenseTransactions` |
| Entradas, saídas, faturas e total de gastos | `src/context/FinanceContext.tsx` | `getMonthSummary` |
| Tipo do lançamento e pagamento de fatura | `src/utils/categorize.ts` | `categorizeTransaction`, `isInvoicePaymentTransaction` |
| Sugestões da IA: o que sai e o que muda ao confirmar | `src/lib/ai/mask.ts`, `src/lib/ai/review.ts` | `prepareDescription`, `buildCandidates`, `applyReview` |
| Reorganização ao mudar os dias do cartão | `src/utils/reallocate.ts` | `reallocateCard` |
| Exclusão de compra e cartão | `src/utils/cardDeletion.ts` | `removeCardPurchase`, `removeCard`, `applyDeletions` |
| Parcela com a data original | `src/utils/installments.ts` | `placeInstallments` |
| Repetidos | `src/utils/importMerge.ts` | `transactionKey`, `cardPurchaseKey`, `mergeImported` |
| Leitura de fatura (CSV/PDF) e linhas descartadas | `src/utils/parser.ts` | `parseGenericCardCSV`, `parseGenericCardPdf`, `shouldIgnoreCardRow` |
| Leitura de extrato | `src/utils/parser.ts` | `parseBankStatementFile`, `parseCSV`, `parseOFX` |
| Pré-visualização da fatura e mensagens | `src/utils/cardImport.ts`, `src/components/CardStatementImport.tsx` | `groupPurchasesByInvoice`, `describeCardStatementError` |
| Rascunho entre abas | `src/context/ImportDraftContext.tsx` | `ImportDraftProvider` |
