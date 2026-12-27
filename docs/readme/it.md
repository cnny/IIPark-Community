<h1 align="center">IIPark</h1>

<p align="center">
  <a href="../../README.md">English</a> · <a href="zh-CN.md">简体中文</a> · <a href="zh-TW.md">繁體中文</a> · <a href="ja.md">日本語</a> · <a href="ko.md">한국어</a> · <a href="es.md">Español</a><br>
  <a href="fr.md">Français</a> · <a href="de.md">Deutsch</a> · <a href="pt-BR.md">Português (Brasil)</a> · <strong>Italiano</strong> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  Guida un team di agenti IA in un ufficio in pixel art sul tuo desktop.<br>
  <a href="https://iipark.work">Sito web</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">Scarica</a> · <a href="https://iipark.work/#work">Segui un incarico dall’inizio alla fine</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="Campus 1"> <img width="32%" src="../images/park-2.webp" alt="Campus 2"> <img width="32%" src="../images/park-3.webp" alt="Campus 3"></a>
</p>

<p align="center"><a href="#team">Team</a> · <a href="#campus">Campus</a> · <a href="#source">Codice</a> · <a href="#architecture">Architettura</a></p>

Affidi un progetto a Mina e le spieghi come valuterai il risultato. Lei suddivide il lavoro, assegna le attività agli assistenti IA e verifica ciò che hanno prodotto. Quando serve una tua decisione, viene nel tuo ufficio. Entra nel suo studio con un clic per seguire l’esecuzione di un comando, aprire un file o esaminare le modifiche di persona.

## Il tuo primo incarico

> Aggiungi un conto alla rovescia alla pagina iniziale del festival. Quando si aprono le vendite, sostituisci il timer con un pulsante **Acquista biglietti**. Chi visita il sito deve poter scegliere tra un biglietto giornaliero e un pass per il fine settimana. Fammi vedere cosa succede un secondo prima e un secondo dopo lo zero.

1. **Scegli un progetto.** Apri una cartella locale, collega l’account di un agente nelle impostazioni e scegli a chi affidare il lavoro. Concedi l’accesso al progetto e allega gli eventuali file di riferimento.
2. **Definisci l’incarico.** Chiedi a Iris, la tua segretaria, di proporti un piano. Prima di confermare puoi cambiare il responsabile, l’obiettivo e i permessi sul progetto. Puoi anche entrare nello studio di Mina e affidarle l’incarico direttamente.
3. **Segui il lavoro.** Un assistente può implementare il timer mentre un altro verifica il passaggio alla vendita. Se il contatore rimane bloccato sullo zero, Mina può segnalare il problema allo stesso assistente e verificare la correzione nel contesto originale.
4. **Decidi cosa pubblicare.** Apri il resoconto, segui i collegamenti ai file e leggi il diff. Se manca una verifica su smartphone, chiedi di aggiungerla. Quando il risultato ti soddisfa, accetta la consegna. Dal pannello Git scegli quali modifiche già aggiunte all’indice includere nel commit.

Nella [demo della biglietteria](https://iipark.work/#work) puoi vedere come Mina si accorge che manca il pulsante, fa correggere il problema e ti consegna il lavoro.

| Spiega il compito a Iris, la segretaria. | «Acquista» appare in tempo. Un clic mostra i tipi di biglietto. |
| --- | --- |
| [![Spiega il compito a Iris, la segretaria.](../images/secretary.webp)](https://iipark.work/#work) | [![«Acquista» appare in tempo. Un clic mostra i tipi di biglietto.](../images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## Lavorare con il team

### Assunzioni, competenze e memoria

| | Ruolo | Esempio di incarico |
| :---: | --- | --- |
| <img alt="" width="50" src="../images/crew/01.png"> | **Sviluppo front-end** | Trasforma questa bozza in una pagina web facile da usare anche sul telefono. |
| <img alt="" width="50" src="../images/crew/02.png"> | **Gestione prodotto** | Ordina per priorità le richieste della settimana ed elenca le funzioni per la prossima versione. |
| <img alt="" width="50" src="../images/crew/03.png"> | **Analisi dei dati** | Confronta le ultime due settimane e individua il passaggio in cui perdiamo più utenti. |
| <img alt="" width="50" src="../images/crew/04.png"> | **Controllo qualità** | Prova la registrazione e spiega come riprodurre ogni errore. |
| <img alt="" width="50" src="../images/crew/05.png"> | **Design visivo** | Disegna le icone del nuovo prodotto in tre stili diversi. |
| <img alt="" width="50" src="../images/crew/06.png"> | **Redazione** | Scrivi un annuncio chiaro per presentare questo aggiornamento agli utenti. |
| <img alt="" width="50" src="../images/crew/07.png"> | **Sviluppo back-end** | Aggiungi un’API per filtrare gli ordini per data. |
| <img alt="" width="50" src="../images/crew/08.png"> | **Ricerca sugli utenti** | Leggi le interviste e trova i tre problemi citati più spesso. |

Descrivi la figura che stai cercando o parti da un profilo predefinito. Per chi si occupa di qualità del software, ad esempio, puoi chiedere che ogni segnalazione includa i passaggi per riprodurre il problema, le schermate interessate e una breve registrazione. Scegli separatamente il modello del membro del team e quello predefinito per i suoi assistenti.

La raccolta delle competenze riunisce le istruzioni dell’azienda, delle singole persone, dei progetti e degli strumenti degli agenti. Puoi importare una procedura, associare le competenze di un progetto a un membro del team o disattivare una competenza per un progetto. Così la lista di controllo per i rilasci può seguire il repository, mentre la guida al tono di voce resta a disposizione di chi cura i testi.

Ogni membro del team dispone di istruzioni di lavoro modificabili e di un taccuino separato per ciò che impara sul campo. Dopo una consegna, lascia un commento, verifica le note che ne derivano e annulla la modifica se la regola è troppo generale. «Controlla che allo zero appaia il pulsante di acquisto» riguarda questo progetto. «Verifica sempre i casi limite temporali» può tornare utile in altri progetti.

### Dalla riunione agli incarichi

Invita un responsabile di prodotto, un ingegnere e un addetto ai test. Aggiungi i progetti interessati e un ordine del giorno. Per il festival, chiedi se conviene mettere in vendita i biglietti a scaglioni o gestire una coda. Menziona una persona per coinvolgerla nella discussione. Puoi sospendere la riunione, scegliere a chi dare la parola alla ripresa e chiedere una conclusione.

Se il sistema di pagamento riesce a gestire **200 persone al minuto**, trasforma la decisione in due incarichi. Affida a una persona il compito di limitare gli accessi alla cassa e a un’altra quello di verificare che chi aggiorna la pagina mantenga il proprio posto in coda. Modifica le attività proposte e assegna solo quelle che approvi.

| Vendere i biglietti a scaglioni o usare una coda virtuale? | Il team sceglie la coda virtuale. Passano 200 persone al minuto. |
| --- | --- |
| [![Vendere i biglietti a scaglioni o usare una coda virtuale?](../images/meeting.webp)](https://iipark.work/#work) | [![Il team sceglie la coda virtuale. Passano 200 persone al minuto.](../images/summary.webp)](https://iipark.work/#work) |

### Studi, decisioni e consegne

- **Campus.** Cerca persone e stanze nell’elenco. Apri uno studio dalla mappa oppure seleziona una persona in attesa davanti al tuo ufficio per passare direttamente alla questione che richiede il tuo intervento.
- **Studio.** Segui la cronologia, esamina gli strumenti usati da un assistente e apri i file collegati. Una domanda serve a ottenere informazioni. Una richiesta di autorizzazione riguarda il permesso di eseguire una specifica operazione.
- **Ufficio.** Puoi affidare più incarichi alla stessa persona. Rispondi alla domanda pertinente, chiedi modifiche o accetta la consegna. La lettura, l’accettazione e l’archiviazione sono azioni distinte. Puoi ripristinare una consegna archiviata.

| Segui i progressi | Tutto a posto. Mina viene a mostrarti il risultato. |
| --- | --- |
| [![Segui i progressi](../images/studio.webp)](https://iipark.work/#work) | [![Tutto a posto. Mina viene a mostrarti il risultato.](../images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## Personalizza il campus

| [Cambia il look del team](https://iipark.work/#style) | [Riprogetta il campus](https://iipark.work/#build) |
| --- | --- |
| [![Prova di un nuovo look nello studio](../images/style.webp)](https://iipark.work/#style) | [![Anteprima di una stazione spaziale](../images/build.webp)](https://iipark.work/#build) |
| Chiedi allo stilista due proposte per Mina, una da strega della luna e una da gatta spaziale. Provale entrambe, salva quella che preferisci e osserva Mina muoversi in ufficio con il nuovo look. Puoi recuperare quello precedente o chiedere allo stilista di cambiare anche il tuo personaggio. | Seleziona i lotti e descrivi il luogo che hai in mente. Trasferisci gli studi su un’astronave, collegali con dei percorsi e aggiungi un nucleo luminoso. Confronta la proposta con la disposizione attuale, chiedi ritocchi e applica il progetto. Puoi annullare la ristrutturazione in seguito. |

| [Meteo e atmosfera](https://iipark.work/#weather) | [La vita tra un incarico e l’altro](https://iipark.work/#life) |
| --- | --- |
| [![Meteo e atmosfera](../images/weather.webp)](https://iipark.work/#weather) | [![La vita tra un incarico e l’altro](../images/life.webp)](https://iipark.work/#life) |
| Lascia che il tempo della tua zona si rifletta sul campus, poi chiedi al progettista di trasformare le gocce di pioggia in stelle luminose. Prima di decidere, osserva i riflessi dorati e blu sui vialetti. | Mentre aspetti i risultati di un lavoro, Mina potrebbe invitarti sul tetto a guardare le stelle cadenti. La tua risposta può influire sull’affetto e sulla fiducia. Ignorare un invito può ridurre l’affetto. Apri il suo profilo per ritrovare le promesse e i ricordi condivisi. |

| [Guida su un circuito al neon](https://iipark.work/#venues) | [Assisti a una partita a Lupi mannari](https://iipark.work/#werewolf) |
| --- | --- |
| [![Gara notturna sul circuito del campus](../images/venue.webp)](https://iipark.work/#venues) | [![Tavolo per dodici giocatori](../images/wolf-game.webp)](https://iipark.work/#werewolf) |
| Chiedi al progettista una pista da corsa, conferma la posizione ed entra nel circuito per metterti al volante. | Costruisci una baita al chiaro di luna e lascia che Iris conduca la partita per dodici membri del team. Segui le azioni notturne, confronta le dichiarazioni diurne con i voti e scopri alla fine il ruolo di ogni giocatore. |

## Collegare un agente

| Integrazione | Modalità di collegamento |
| --- | --- |
| Codex, Antigravity | Adattatori dedicati agli strumenti da riga di comando `codex` e `agy` |
| Claude Code, Hermes Agent, WorkBuddy Code, Qoder, Cursor, OpenCode, GitHub Copilot, Kimi Code, Kiro | Integrazioni tramite Agent Client Protocol (ACP). Claude Code utilizza Claude Agent ACP. |
| Agente ACP personalizzato | Indica l’eseguibile e gli argomenti nelle impostazioni. L’agente deve supportare ACP tramite i flussi standard di input e output. |

Abilita lo strumento che ti interessa, segui la procedura di accesso e scegli un modello disponibile. I modelli, gli strumenti e le quote d’uso dipendono dal fornitore e dall’account. Durante un incarico reale, l’agente può inviare al fornitore informazioni sul progetto, consumare la tua quota, eseguire comandi e modificare file locali. Scegli con cura il progetto e il livello di accesso.

<a id="source"></a>

## Avvio dal codice sorgente

I comandi seguenti usano una shell di macOS. Installa Git, **Node.js 22.12+**, npm e gli strumenti da riga di comando di Xcode. Il modulo nativo di geolocalizzazione richiede i file di intestazione di Node in `../include/node` rispetto alla directory che contiene l’eseguibile di Node.

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

Per una prima prova, chiudi l’app ed esegui il comando seguente dalla radice del repository. La vista dell’azienda caricherà dati di esempio. Un profilo temporaneo terrà la sessione separata dal tuo ambiente di lavoro abituale.

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## Come funziona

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

**Segui un clic nel codice.** Il processo di rendering di React chiama [`window.iipark.company`][bridge] tramite il ponte isolato esposto dallo script di preload di Electron. I [gestori IPC][ipc] controllano la chiave attiva `spaceKey` prima e dopo ogni chiamata asincrona. L’[ambiente di esecuzione][runtime] collega i servizi dell’azienda, l’archivio dei progetti, le sessioni degli agenti e il server locale Model Context Protocol (MCP).

| API | Quando usarla |
| --- | --- |
| `snapshot(spaceKey)` | Caricare insieme l’elenco del personale, la planimetria, le attività, la coda e le riunioni. |
| `command(query)` | Inviare una richiesta tipizzata `CompanyQuery`, ad esempio `meeting_pause` o `secretary_confirm`. |
| `onEvent(callback)` | Ricevere gli aggiornamenti. Conserva la funzione restituita per annullare la sottoscrizione alla chiusura della vista. |
| `taskDetail(spaceKey, taskId)` | Consultare l’obiettivo, i progetti collegati, la cronologia, gli incarichi e gli assistenti. |
| `robotTrace(spaceKey, taskId, robotId)` | Esaminare le operazioni di un singolo assistente per quell’attività. |

Questo frammento di codice per il processo di rendering elenca le decisioni in sospeso per l’attività selezionata. I valori correnti di `spaceKey` e `taskId` provengono dalla vista.

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

Gli [eventi dell’azienda][types] contengono la chiave dello spazio di lavoro e un numero di sequenza. Quando la mappa è nascosta, la generazione dei fotogrammi può fermarsi. Il resto dell’interfaccia continua a ricevere gli eventi delle attività e della coda. [CampusCanvas][canvas] disegna la scena isometrica con Canvas 2D, pianifica i fotogrammi con `requestAnimationFrame` e individua persone e stanze a partire dalle coordinate del puntatore.

### Dalla richiesta all’accettazione del risultato

1. [`office_item`][items] registra il titolo e il criterio di completamento `done_means` che il responsabile deve soddisfare. Una stessa chat può seguire più incarichi in modo indipendente.
2. [`subagent_spawn`][mcp] collega un assistente all’incarico tramite `item_id`. L’attesa di `subagent_wait` termina quando si verifica un evento pertinente. L’assistente può chiedere chiarimenti con `subagent_ask_parent` o restituire un risultato con `subagent_report_done`.
3. Il resoconto dell’assistente torna al responsabile per la verifica. Le domande senza risposta e gli assistenti ancora al lavoro possono impedire la consegna. Il responsabile può usare `subagent_send` per proseguire con l’assistente originale.
4. L’[incarico][employee] può trovarsi nello stato `in_progress`, `waiting`, `needs_you`, `done` o `cancelled`. Una volta consegnato il resoconto, lo stato è `done`. L’accettazione da parte tua e l’archiviazione hanno marcature temporali distinte, `acceptedAt` e `archivedAt`.

### Spazi di lavoro e Git

| Modalità dell’assistente | Dove avviene il lavoro |
| --- | --- |
| `shared` | Nel checkout selezionato. Le modifiche sono visibili agli altri processi che usano la stessa directory. |
| `worktree` | In un albero di lavoro Git separato per le modifiche in parallelo. Se non specifichi `base_branch`, imposta `copy_changes: false` per partire dal commit `HEAD` senza includere le modifiche locali. |
| `existing` | In una directory autorizzata o in un albero di lavoro collegato, scelti esplicitamente. |

La [revisione Git][git] distingue le modifiche nell’indice, quelle ancora fuori dall’indice e quelle del ramo. Prima di creare un commit selettivo, controlla il ramo, `HEAD` e le voci selezionate nell’indice. Grazie a un indice Git temporaneo, il commit include solo le voci selezionate e le modifiche successive rimangono nell’albero di lavoro.

### Dati locali

Il profilo predefinito si trova in `~/.iipark-community`. Per usare un’altra directory, imposta `IIPARK_COMMUNITY_DATA_DIR` prima dell’avvio. Lo spazio di lavoro personale in `workspaces/personal/` ha la struttura seguente.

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

Il [taccuino][notes] conserva le istruzioni di lavoro in `soul.md` e le note di riferimento in `memory.md`. Nessuno dei due file concede permessi per usare gli strumenti. Il profilo contiene dati privati. Prima di condividere informazioni diagnostiche, elimina credenziali, prompt e contenuti dei progetti.

## Sviluppo

`npm run build` compila nell’ordine i [tipi e gli schemi del protocollo][protocol], i [connettori][connector] e l’app desktop. La build desktop compila il codice TypeScript del processo principale, crea il bundle dello script di preload con esbuild e prepara l’interfaccia React con Vite.

| Comando | Scopo |
| --- | --- |
| `npm run typecheck` | Controllare i tipi nei workspace, compresi il processo principale, lo script di preload e il processo di rendering. |
| `npm test` | Eseguire i test desktop con il test runner di Node e `tsx`. |
| `npm run dev:renderer` | Avviare Vite sulla porta 5175. Dopo la prima build, esegui `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start` in un secondo terminale. |
| `npm run package:macos` | Creare un’anteprima locale con firma ad hoc in `build/local-preview/`. |

**Dove intervenire nel codice.** Per aggiungere un’azione dell’azienda, parti da [`CompanyCommand`][types], segui l’implementazione nel [servizio][service] e collega l’azione allo [store del processo di rendering][store]. Per integrare un agente, consulta le [definizioni dei fornitori][providers] e la [configurazione ACP][acp]. Per lavorare sulle lingue, parti da [`SUPPORTED_LOCALES`][locales] e dai [cataloghi dei messaggi][messages].

## Licenza

La licenza [AGPL-3.0-only][license] si applica all’app desktop e al resto del codice originale del progetto, ad eccezione dei pacchetti [protocol][protocol-license] e [connector][connector-license], distribuiti sotto licenza Apache-2.0. Consulta le note relative a [ORCA][orca] e [agent-browser][agent-browser].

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
