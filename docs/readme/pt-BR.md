<h1 align="center">IIPark</h1>

<p align="center">
  <a href="../../README.md">English</a> · <a href="zh-CN.md">简体中文</a> · <a href="zh-TW.md">繁體中文</a> · <a href="ja.md">日本語</a> · <a href="ko.md">한국어</a> · <a href="es.md">Español</a><br>
  <a href="fr.md">Français</a> · <a href="de.md">Deutsch</a> · <strong>Português (Brasil)</strong> · <a href="it.md">Italiano</a> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  Lidere uma equipe de IA em um escritório de pixel art no seu computador.<br>
  <a href="https://iipark.work">Site</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">Baixar</a> · <a href="https://iipark.work/#work">Acompanhar uma tarefa do início ao fim</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="Campus 1"> <img width="32%" src="../images/park-2.webp" alt="Campus 2"> <img width="32%" src="../images/park-3.webp" alt="Campus 3"></a>
</p>

<p align="center"><a href="#team">Equipe</a> · <a href="#campus">Campus</a> · <a href="#source">Código</a> · <a href="#architecture">Arquitetura</a></p>

Você entrega um projeto à Mina e explica o que espera do resultado. Ela divide a tarefa em etapas, distribui o trabalho entre assistentes de IA, confere o que fizeram e vai até a sua sala quando precisa de uma decisão. Entre no estúdio dela para acompanhar a execução de um comando, abrir um arquivo ou revisar as alterações por conta própria.

## Sua primeira tarefa

> Adicione uma contagem regressiva à página inicial do festival. Quando a venda de ingressos começar, troque o contador por um botão de **Comprar ingressos**. Deixe o público escolher entre o passe de um dia e o de fim de semana. Mostre o que acontece um segundo antes e um segundo depois de o contador chegar a zero.

1. **Escolha um projeto.** Abra uma pasta local, conecte uma conta de agente em Configurações e escolha alguém da equipe. Dê a essa pessoa acesso ao projeto e anexe os arquivos de referência.
2. **Defina o escopo.** Peça à sua secretária, Iris, uma proposta de trabalho. Antes de confirmar, ajuste o responsável, o objetivo e as permissões de acesso ao projeto. Você também pode ir direto ao estúdio da Mina e passar a tarefa para ela.
3. **Acompanhe a execução.** Um assistente pode implementar o contador enquanto outro verifica a transição. Se o contador travar no zero, Mina pode avisar o mesmo assistente e revisar a correção sem perder o contexto.
4. **Decida o que publicar.** Abra o relatório, siga os links para os arquivos e confira o diff. Se faltou testar no celular, peça essa verificação antes de aceitar a entrega. No painel do Git, escolha quais alterações da área de preparação entrarão no commit.

Veja na [demonstração da venda de ingressos](https://iipark.work/#work) como Mina percebe que o botão não apareceu, revisa a correção e apresenta o resultado.

| Explique a tarefa à secretária Iris. | “Comprar” aparece na hora certa. Um clique mostra os tipos de ingresso. |
| --- | --- |
| [![Explique a tarefa à secretária Iris.](../images/secretary.webp)](https://iipark.work/#work) | [![“Comprar” aparece na hora certa. Um clique mostra os tipos de ingresso.](../images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## Trabalhe com a sua equipe

### Contratação, habilidades e memória

| | Função | Exemplo de tarefa |
| :---: | --- | --- |
| <img alt="" width="50" src="../images/crew/01.png"> | **Desenvolvimento front-end** | Transforme este layout em uma página que seja fácil de usar também no celular. |
| <img alt="" width="50" src="../images/crew/02.png"> | **Gestão de produto** | Organize os pedidos da semana por prioridade e liste os recursos da próxima versão. |
| <img alt="" width="50" src="../images/crew/03.png"> | **Análise de dados** | Compare as duas últimas semanas e descubra em que etapa perdemos mais usuários. |
| <img alt="" width="50" src="../images/crew/04.png"> | **Testes de software** | Teste o cadastro e descreva como reproduzir cada erro. |
| <img alt="" width="50" src="../images/crew/05.png"> | **Design visual** | Crie três estilos de ícones para o novo produto. |
| <img alt="" width="50" src="../images/crew/06.png"> | **Edição de conteúdo** | Escreva um comunicado sobre a atualização em uma linguagem fácil de entender. |
| <img alt="" width="50" src="../images/crew/07.png"> | **Desenvolvimento back-end** | Adicione uma API para filtrar pedidos por data. |
| <img alt="" width="50" src="../images/crew/08.png"> | **Pesquisa com usuários** | Leia as entrevistas e identifique os três problemas mais citados pelos usuários. |

Descreva a função de que precisa ou comece com um perfil pronto. Para contratar alguém de QA, especifique o que espera receber, como os passos para reproduzir o erro, as telas afetadas e uma gravação curta. Você pode escolher separadamente o modelo de cada funcionário e o modelo padrão dos assistentes dele.

A biblioteca de habilidades reúne instruções da empresa, dos funcionários, dos projetos e das ferramentas dos agentes. Importe um fluxo de trabalho, vincule as habilidades de um projeto a um funcionário ou desative uma habilidade em determinado projeto. Uma lista de verificação para lançamentos pode acompanhar o repositório, enquanto o guia de tom de voz fica com quem edita os textos.

Cada funcionário tem instruções de trabalho editáveis e um caderno separado para o que aprende no dia a dia. Dê feedback sobre uma entrega, confira as anotações geradas e desfaça a mudança se a conclusão for abrangente demais. “Verificar o botão de compra quando a contagem chegar a zero” é uma orientação para este projeto. “Sempre testar o instante de transição” pode ser útil em vários projetos.

### Reuniões que viram tarefas

Convide uma pessoa de produto, uma de engenharia e uma de testes. Inclua os projetos relevantes e a pauta. Para o festival, pergunte se é melhor liberar os ingressos em lotes ou usar uma fila. Mencione um participante para chamá-lo à conversa, pause a discussão, escolha quem fala na retomada e peça uma conclusão.

Se o sistema de pagamento atende **200 pessoas por minuto**, transforme essa decisão em duas tarefas. Peça a um funcionário que limite o fluxo de entrada e a outro que confira se o visitante mantém a posição na fila ao atualizar a página. Edite as propostas e distribua apenas as que aprovar.

| Liberar ingressos em lotes ou criar uma fila virtual? | A equipe escolhe a fila virtual e libera 200 pessoas por minuto. |
| --- | --- |
| [![Liberar ingressos em lotes ou criar uma fila virtual?](../images/meeting.webp)](https://iipark.work/#work) | [![A equipe escolhe a fila virtual e libera 200 pessoas por minuto.](../images/summary.webp)](https://iipark.work/#work) |

### Estúdios, decisões e entregas

- **Campus.** Encontre pessoas e salas no diretório. Abra um estúdio pelo mapa ou selecione quem aguarda na sua sala para ir direto ao assunto que precisa da sua atenção.
- **Estúdio.** Acompanhe a linha do tempo, veja quais ferramentas o assistente usou e abra os arquivos relacionados. Uma pergunta pede informações. Um pedido de aprovação solicita permissão para executar uma operação específica.
- **Sua sala.** Um funcionário pode cuidar de vários assuntos ao mesmo tempo. Responda à pergunta correspondente, peça alterações ou aceite o relatório. Ler, aceitar e arquivar são ações independentes. Você pode restaurar uma entrega arquivada.

| Acompanhe o progresso | Tudo certo. Mina vem mostrar o resultado. |
| --- | --- |
| [![Acompanhe o progresso](../images/studio.webp)](https://iipark.work/#work) | [![Tudo certo. Mina vem mostrar o resultado.](../images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## Deixe o campus com a sua cara

| [Crie o visual da equipe](https://iipark.work/#style) | [Reforme o campus](https://iipark.work/#build) |
| --- | --- |
| [![Experimentando um novo visual no estúdio](../images/style.webp)](https://iipark.work/#style) | [![Prévia de uma estação espacial](../images/build.webp)](https://iipark.work/#build) |
| Peça ao estilista dois visuais para a Mina, uma bruxa lunar e um gato espacial. Experimente os dois, salve o favorito e veja como ela se movimenta pelo escritório. Você pode recuperar o visual anterior ou pedir ao estilista que redesenhe seu próprio personagem. | Selecione os terrenos e descreva o lugar que imaginou. Leve os estúdios para uma nave espacial, conecte-os com caminhos e adicione um núcleo luminoso. Compare a proposta com a disposição atual, peça ajustes e aplique as mudanças. Se quiser, desfaça a reforma. |

| [Clima e ambiente](https://iipark.work/#weather) | [A vida entre as tarefas](https://iipark.work/#life) |
| --- | --- |
| [![Clima e ambiente](../images/weather.webp)](https://iipark.work/#weather) | [![A vida entre as tarefas](../images/life.webp)](https://iipark.work/#life) |
| Deixe o campus acompanhar o clima da sua região e peça ao designer que transforme as gotas de chuva em estrelas brilhantes. Veja como ficam os reflexos dourados e azuis nos caminhos antes de escolher o efeito. | Enquanto você espera uma entrega, Mina pode convidar você para assistir a uma chuva de meteoros no terraço. Sua resposta pode influenciar o carinho e a confiança entre vocês. Ignorar um convite pode diminuir o carinho. Abra o perfil dela para relembrar os combinados e os momentos que viveram juntos. |

| [Pilote em um circuito de neon](https://iipark.work/#venues) | [Assista a uma partida de Lobisomem](https://iipark.work/#werewolf) |
| --- | --- |
| [![Corrida noturna no circuito do campus](../images/venue.webp)](https://iipark.work/#venues) | [![Mesa com doze jogadores](../images/wolf-game.webp)](https://iipark.work/#werewolf) |
| Peça ao designer uma pista de corrida, aprove o local e entre para assumir o volante. | Construa uma cabana ao luar e deixe Iris conduzir a partida com doze funcionários. Acompanhe as ações noturnas, compare as falas do dia com os votos e descubra o papel de cada participante no final. |

## Conecte um agente

| Integração | Como funciona a conexão |
| --- | --- |
| Codex, Antigravity | Adaptadores específicos para as ferramentas de linha de comando `codex` e `agy`. |
| Claude Code, Hermes Agent, WorkBuddy Code, Qoder, Cursor, OpenCode, GitHub Copilot, Kimi Code, Kiro | Integrações via Agent Client Protocol (ACP). O Claude Code usa o Claude Agent ACP. |
| Agente ACP personalizado | Defina o executável e os argumentos em Configurações. Use um agente que se comunique por ACP pela entrada e saída padrão. |

Ative a ferramenta desejada, siga as instruções de login e selecione um modelo disponível. A oferta de modelos, as ferramentas e os limites de uso dependem do provedor e da conta. Uma tarefa real pode enviar contexto do projeto ao provedor, consumir sua cota, executar comandos e alterar arquivos locais. Escolha com cuidado o projeto e o nível de acesso.

<a id="source"></a>

## Execute a partir do código-fonte

Os comandos abaixo usam o terminal do macOS. Instale Git, **Node.js 22.12+**, npm e Xcode Command Line Tools. O módulo nativo de geolocalização precisa dos arquivos de cabeçalho do Node em `../include/node`, caminho relativo ao diretório que contém o executável do Node.

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

Para conhecer a interface com dados de exemplo, feche o aplicativo e execute o comando abaixo na raiz do repositório. A visualização da empresa carrega esses dados em um perfil temporário, separado do seu espaço de trabalho habitual.

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## Como funciona

```mermaid
flowchart TD
  UI["React · CampusCanvas"] <-->|window.iipark| Preload["Electron preload"]
  Preload <-->|IPC| Runtime["createIIParkRuntime"]
  Runtime --> Company["CompanyService"]
  Runtime --> Agents["LocalAgentEngine"]
  Runtime --> Projects["ProjectStore · Git"]
  Company -.->|CompanyStreamEvent| Preload
  Agents <--> MCP["SubagentMcpServer"]
  Agents --> Tools["Codex · Antigravity · ACP"]
```

**Acompanhe o caminho de um clique pelo código.** O processo de renderização do React chama [`window.iipark.company`][bridge] pela ponte isolada do script de pré-carregamento do Electron. Os [manipuladores de IPC][ipc] verificam a chave ativa `spaceKey` antes e depois de uma chamada assíncrona. O [ambiente de execução][runtime] conecta os serviços da empresa, o armazenamento dos projetos, as sessões dos agentes e o servidor local de Model Context Protocol (MCP).

| API | Quando usar |
| --- | --- |
| `snapshot(spaceKey)` | Carrega de uma vez a equipe, a disposição do campus, as tarefas, a fila e as reuniões. |
| `command(query)` | Envia um objeto do tipo `CompanyQuery` com uma ação como `meeting_pause` ou `secretary_confirm`. |
| `onEvent(callback)` | Inscreve a interface para receber alterações. Guarde a função retornada para cancelar a inscrição ao fechar a tela. |
| `taskDetail(spaceKey, taskId)` | Consulta o objetivo, os projetos vinculados, a linha do tempo, os itens de trabalho e os assistentes. |
| `robotTrace(spaceKey, taskId, robotId)` | Mostra a atividade de um assistente específico na tarefa. |

Este trecho do processo de renderização lista as decisões que aguardam sua resposta na tarefa selecionada. Os valores ativos de `spaceKey` e `taskId` vêm da tela atual.

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

Os [eventos da empresa][types] carregam uma chave de espaço e um número de sequência. A animação pode parar quando o mapa está oculto. Os eventos das tarefas e da fila continuam chegando ao restante da interface. [CampusCanvas][canvas] desenha a cena isométrica com Canvas 2D, agenda os quadros com `requestAnimationFrame` e identifica a pessoa ou sala sob o ponteiro a partir das coordenadas.

### Do pedido ao aceite

1. [`office_item`][items] registra um título e o campo `done_means`, que descreve a condição que o funcionário precisa cumprir. Uma conversa pode acompanhar vários itens de forma independente.
2. [`subagent_spawn`][mcp] vincula o assistente ao item por meio de `item_id`. A espera de `subagent_wait` termina quando ocorre um evento relevante. Um assistente pode pedir esclarecimentos com `subagent_ask_parent` ou devolver um resultado com `subagent_report_done`.
3. O funcionário recebe o relatório do assistente para revisão. Perguntas em aberto e assistentes ainda em atividade podem impedir a entrega. O funcionário pode continuar a conversa com o assistente original usando `subagent_send`.
4. Cada [item de trabalho][employee] registra um dos estados `in_progress`, `waiting`, `needs_you`, `done` ou `cancelled`. Um relatório entregue fica em `done`. O aceite e o arquivamento têm registros de data e hora próprios, `acceptedAt` e `archivedAt`.

### Espaços de trabalho e Git

| Modo do assistente | Onde ficam as alterações |
| --- | --- |
| `shared` | Na cópia de trabalho selecionada. Outros processos que usam esse diretório veem as alterações. |
| `worktree` | Em uma árvore de trabalho separada do Git, para edições em paralelo. Se omitir `base_branch`, use `copy_changes: false` para começar pelo commit de `HEAD` sem copiar as alterações locais. |
| `existing` | Em um diretório autorizado ou uma árvore de trabalho vinculada que você selecionou explicitamente. |

A [revisão do Git][git] distingue as alterações preparadas, as que ainda não foram preparadas e as da branch. Antes de criar um commit com a seleção, o aplicativo confere a branch, o `HEAD` e as entradas escolhidas no índice. Um índice temporário do Git permite incluir no commit apenas essas entradas e preservar na árvore de trabalho as edições posteriores.

### Dados locais

O perfil padrão fica em `~/.iipark-community`. Para usar outro diretório, defina `IIPARK_COMMUNITY_DATA_DIR` antes de abrir o aplicativo. O espaço de trabalho pessoal segue esta estrutura em `workspaces/personal/`.

```text
projects.json
sessions/
company/
├── company.json
├── people.json
├── meetings/
├── secretary/threads/
└── notes/<botId>/
    ├── soul.md
    ├── memory.md
    └── history/
```

O [caderno][notes] guarda as instruções de trabalho em `soul.md` e as notas de referência em `memory.md`. Nenhum desses arquivos concede permissões para usar ferramentas. Mantenha o perfil privado. Antes de compartilhar dados de diagnóstico, remova as credenciais, as instruções enviadas ao modelo e o conteúdo do projeto.

## Desenvolvimento

`npm run build` compila, na ordem, os [tipos e esquemas do protocolo][protocol], os [conectores][connector] e o aplicativo de desktop. A etapa do aplicativo compila o processo principal em TypeScript, empacota o script de pré-carregamento com esbuild e gera a interface React com Vite.

| Comando | Finalidade |
| --- | --- |
| `npm run typecheck` | Verifica os tipos dos espaços de trabalho, incluindo o processo principal, o pré-carregamento e a renderização. |
| `npm test` | Roda os testes do aplicativo de desktop com o executor de testes do Node e `tsx`. |
| `npm run dev:renderer` | Inicia o Vite na porta 5175. Após a primeira compilação, execute `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start` em outro terminal. |
| `npm run package:macos` | Gera uma compilação local de prévia com assinatura ad hoc em `build/local-preview/`. |

**Onde alterar o código.** Para adicionar uma ação à empresa, comece por [`CompanyCommand`][types], acompanhe seu percurso pelo [serviço][service] e conecte-a ao [armazenamento de estado do processo de renderização][store]. Para integrar um agente, consulte as [definições dos provedores][providers] e a [configuração de ACP][acp]. Para trabalhar nas traduções, comece por [`SUPPORTED_LOCALES`][locales] e pelos [catálogos de mensagens][messages].

## Licença

A licença [AGPL-3.0-only][license] se aplica ao aplicativo de desktop e ao restante do código próprio do projeto, com exceção dos pacotes [protocol][protocol-license] e [connector][connector-license], que usam Apache-2.0. Consulte os avisos de [ORCA][orca] e [agent-browser][agent-browser].

[bridge]: ../../apps/desktop/src/preload/index.ts
[ipc]: ../../apps/desktop/src/main/company/ipc.ts
[runtime]: ../../apps/desktop/src/main/runtime.ts
[types]: ../../apps/desktop/src/shared/company.ts
[canvas]: ../../apps/desktop/src/renderer/campus/CampusCanvas.tsx
[items]: ../../apps/desktop/src/main/agents/work-items.ts
[mcp]: ../../apps/desktop/src/main/agents/subagent-mcp-server.ts
[employee]: ../../apps/desktop/src/shared/employees.ts
[git]: ../../apps/desktop/src/main/workspace/git-review.ts
[notes]: ../../apps/desktop/src/main/company/notebook-repo.ts
[protocol]: ../../packages/protocol/src
[connector]: ../../packages/connector/src
[service]: ../../apps/desktop/src/main/company/service-base.ts
[store]: ../../apps/desktop/src/renderer/state/store.ts
[providers]: ../../apps/desktop/src/main/agents/providers.ts
[acp]: ../../apps/desktop/src/main/agents/external-agents.ts
[locales]: ../../packages/protocol/src/i18n.ts
[messages]: ../../apps/desktop/src/shared/messages
[license]: ../../LICENSE
[protocol-license]: ../../packages/protocol/LICENSE
[connector-license]: ../../packages/connector/LICENSE
[orca]: ../../apps/desktop/ORCA-LICENSE
[agent-browser]: ../../apps/desktop/AGENT-BROWSER-LICENSE
