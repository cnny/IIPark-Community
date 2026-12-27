<h1 align="center">IIPark</h1>

<p align="center">
  <a href="../../README.md">English</a> · <a href="zh-CN.md">简体中文</a> · <a href="zh-TW.md">繁體中文</a> · <a href="ja.md">日本語</a> · <a href="ko.md">한국어</a> · <a href="es.md">Español</a><br>
  <a href="fr.md">Français</a> · <strong>Deutsch</strong> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="it.md">Italiano</a> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  Leite ein KI-Team im Pixel-Art-Büro auf deinem Desktop.<br>
  <a href="https://iipark.work">Website</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">Download</a> · <a href="https://iipark.work/#work">Einen Auftrag mitverfolgen</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="Campus 1"> <img width="32%" src="../images/park-2.webp" alt="Campus 2"> <img width="32%" src="../images/park-3.webp" alt="Campus 3"></a>
</p>

<p align="center"><a href="#team">Team</a> · <a href="#campus">Campus</a> · <a href="#source">Quellcode</a> · <a href="#architecture">Architektur</a></p>

Du vertraust Mina ein Projekt an und legst fest, woran du ein gutes Ergebnis erkennst. Sie teilt die Arbeit auf, beauftragt KI-Assistenten und prüft deren Ergebnisse. Braucht sie eine Entscheidung, kommt sie in dein Büro. Ein Klick auf ihr Studio genügt, um einen Befehl mitzuverfolgen, eine Datei zu öffnen oder die Änderungen selbst zu prüfen.

## Dein erster Auftrag

> Baue auf der Festival-Startseite einen Countdown ein. Sobald der Vorverkauf beginnt, soll anstelle der Uhr die Schaltfläche **Tickets kaufen** erscheinen. Biete Tages- und Wochenendtickets zur Auswahl an. Zeig mir die Seite jeweils eine Sekunde vor und nach Ablauf des Countdowns.

1. **Projekt auswählen.** Öffne einen lokalen Ordner, verbinde in den Einstellungen ein Agentenkonto und wähle ein Teammitglied aus. Gib ihm Zugriff auf das Projekt und hänge bei Bedarf Referenzdateien an.
2. **Auftrag eingrenzen.** Bitte deine Sekretärin Iris um einen Vorschlag für die Arbeitsteilung. Vor der Bestätigung kannst du Zuständigkeit, Ziel und Projektzugriff anpassen. Du kannst auch direkt in Minas Studio gehen und ihr den Auftrag persönlich geben.
3. **Fortschritt verfolgen.** Ein Assistent kann den Countdown umsetzen, während ein anderer den Übergang zum Ticketverkauf prüft. Bleibt die Uhr bei null stehen, kann Mina den Fehler an den ursprünglichen Assistenten zurückgeben und die Korrektur im selben Arbeitskontext prüfen.
4. **Über die Freigabe entscheiden.** Öffne den Bericht, folge den Dateilinks und lies den Diff. Fordere bei Bedarf noch den fehlenden Test auf dem Smartphone an oder nimm die Arbeit ab. Im Git-Bereich wählst du aus, welche vorgemerkten Änderungen in den Commit kommen.

Die [Demo zum Ticketverkauf](https://iipark.work/#work) zeigt, wie Mina die fehlende Schaltfläche bemerkt, die Nachbesserung prüft und das Ergebnis übergibt.

| Gib deiner Sekretärin Iris den Auftrag. | „Jetzt kaufen“ erscheint pünktlich. Ein Klick zeigt die Ticketarten. |
| --- | --- |
| [![Gib deiner Sekretärin Iris den Auftrag.](../images/secretary.webp)](https://iipark.work/#work) | [![„Jetzt kaufen“ erscheint pünktlich. Ein Klick zeigt die Ticketarten.](../images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## Mit deinem Team arbeiten

### Personal einstellen, Skills verwalten und Erfahrungen festhalten

| | Rolle | Beispielauftrag |
| :---: | --- | --- |
| <img alt="" width="50" src="../images/crew/01.png"> | **Frontend-Entwicklung** | Mach aus diesem Entwurf eine Webseite, die auch auf dem Handy gut funktioniert. |
| <img alt="" width="50" src="../images/crew/02.png"> | **Produktmanagement** | Sortiere die Anfragen dieser Woche nach Priorität und liste die Funktionen für die nächste Version auf. |
| <img alt="" width="50" src="../images/crew/03.png"> | **Datenanalyse** | Vergleiche die letzten beiden Wochen. Bei welchem Schritt springen die meisten Leute ab? |
| <img alt="" width="50" src="../images/crew/04.png"> | **Qualitätssicherung** | Teste die Registrierung und beschreibe, wie sich jeder Fehler reproduzieren lässt. |
| <img alt="" width="50" src="../images/crew/05.png"> | **Grafikdesign** | Entwirf für unser neues Produkt Icons in drei verschiedenen Stilen. |
| <img alt="" width="50" src="../images/crew/06.png"> | **Redaktion** | Schreibe eine verständliche Ankündigung für dieses Update. |
| <img alt="" width="50" src="../images/crew/07.png"> | **Backend-Entwicklung** | Ergänze eine API, mit der sich Bestellungen nach Datum filtern lassen. |
| <img alt="" width="50" src="../images/crew/08.png"> | **UX-Forschung** | Finde in den Interviews die drei am häufigsten genannten Probleme. |

Beschreibe die zu besetzende Stelle oder wähle eine Vorlage. Lege bei einer Stelle in der Qualitätssicherung zum Beispiel fest, was ein Fehlerbericht enthalten soll. Hilfreich sind Schritte zum Nachstellen, die betroffenen Ansichten und eine kurze Bildschirmaufnahme. Du kannst das Modell für das Teammitglied und das Standardmodell für seine Assistenten getrennt wählen.

Die Skill-Bibliothek bündelt Anleitungen aus dem Unternehmen, von Teammitgliedern, aus Projekten und aus Agentenwerkzeugen. Du kannst einen Ablauf importieren, einem Teammitglied die Skills eines Projekts zuweisen oder einen Skill für ein Projekt deaktivieren. So bleibt die Release-Checkliste beim Repository und der persönliche Stilleitfaden bei der Redakteurin.

Jedes Teammitglied hat bearbeitbare Arbeitsanweisungen und ein eigenes Notizbuch für Erfahrungen aus dem Arbeitsalltag. Gib Feedback zu einer Abgabe, prüfe die daraus entstandenen Notizen und mache eine Änderung rückgängig, wenn sie zu weit geht. „Bei null die Ticketschaltfläche prüfen“ gehört zu diesem Projekt. „Zeitliche Grenzfälle immer testen“ kann auch in anderen Projekten nützlich sein.

### Von der Besprechung zum Auftrag

Lade jemanden aus Produktmanagement, Entwicklung und Qualitätssicherung ein. Füge die passenden Projekte und eine Tagesordnung hinzu. Beim Festival könnte es darum gehen, ob ihr Tickets in mehreren Kontingenten freigebt oder eine Warteschlange einrichtet. Per Erwähnung holst du eine bestimmte Person ins Gespräch. Du kannst die Diskussion unterbrechen, gezielt jemandem das Wort geben und um ein Fazit bitten.

Wenn die Kasse **200 Personen pro Minute** bedienen kann, ergeben sich daraus zwei Aufgaben. Ein Teammitglied begrenzt den Zugang zur Kasse. Ein anderes prüft, ob Besucher beim Neuladen ihren Platz in der Warteschlange behalten. Bearbeite die vorgeschlagenen Aufgaben und vergib nur die, denen du zustimmst.

| Tickets in Etappen verkaufen oder online anstehen lassen? | Das Team wählt die Online-Warteschlange für 200 Personen pro Minute. |
| --- | --- |
| [![Tickets in Etappen verkaufen oder online anstehen lassen?](../images/meeting.webp)](https://iipark.work/#work) | [![Das Team wählt die Online-Warteschlange für 200 Personen pro Minute.](../images/summary.webp)](https://iipark.work/#work) |

### Studios, Entscheidungen und Abnahme

- **Campus.** Suche im Verzeichnis nach Personen und Räumen. Öffne ein Studio auf der Karte oder wähle jemanden aus, der vor deinem Büro wartet. So gelangst du direkt zum offenen Anliegen.
- **Studio.** Verfolge den zeitlichen Ablauf, sieh dir die Werkzeugaufrufe eines Assistenten an und öffne zugehörige Dateien. Bei einer Rückfrage fehlen Informationen. Bei einer Freigabe geht es um die Erlaubnis für einen konkreten Vorgang.
- **Büro.** Ein Teammitglied kann mehrere Vorgänge gleichzeitig bearbeiten. Beantworte die jeweilige Frage, fordere Änderungen an oder nimm das Ergebnis ab. Lesen, Abnehmen und Archivieren sind separate Schritte. Archivierte Abgaben lassen sich wiederherstellen.

| Fortschritt verfolgen | Alles stimmt. Mina meldet sich bei dir. |
| --- | --- |
| [![Fortschritt verfolgen](../images/studio.webp)](https://iipark.work/#work) | [![Alles stimmt. Mina meldet sich bei dir.](../images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## Gestalte deinen Campus

| [Neue Looks fürs Team](https://iipark.work/#style) | [Den Campus umbauen](https://iipark.work/#build) |
| --- | --- |
| [![Anprobe eines neuen Looks im Studio](../images/style.webp)](https://iipark.work/#style) | [![Vorschau einer Raumstation](../images/build.webp)](https://iipark.work/#build) |
| Bitte den Stylisten um zwei Entwürfe für Mina, einmal als Mondhexe und einmal als Weltraumkatze. Probiere beide aus, speichere deinen Favoriten und schau zu, wie sich Mina damit durchs Büro bewegt. Du kannst zu ihrem vorigen Look zurückkehren oder auch deine eigene Figur neu gestalten lassen. | Wähle Grundstücke aus und beschreibe deinen Wunschort. Verlege die Studios auf ein Raumschiff, verbinde sie mit Wegen und ergänze einen leuchtenden Kern. Vergleiche den Entwurf mit dem aktuellen Campus und bitte um Anpassungen. Du kannst den Umbau übernehmen und später wieder rückgängig machen. |

| [Wetter und Atmosphäre](https://iipark.work/#weather) | [Das Leben zwischen den Aufträgen](https://iipark.work/#life) |
| --- | --- |
| [![Wetter und Atmosphäre](../images/weather.webp)](https://iipark.work/#weather) | [![Das Leben zwischen den Aufträgen](../images/life.webp)](https://iipark.work/#life) |
| Lass das Wetter an deinem Standort die Szenerie bestimmen. Bitte dann den Designer, die Regentropfen in leuchtende Sterne zu verwandeln. Schau dir an, wie die goldenen und blauen Reflexe auf den Wegen wirken, bevor du dich für den Effekt entscheidest. | Während du auf Ergebnisse wartest, lädt Mina dich vielleicht ein, auf dem Dach Sternschnuppen zu beobachten. Deine Antwort kann Zuneigung und Vertrauen beeinflussen. Wenn du eine Einladung ignorierst, kann die Zuneigung sinken. In ihrem Profil findest du eure Verabredungen und gemeinsamen Erinnerungen wieder. |

| [Auf der Neonrennstrecke fahren](https://iipark.work/#venues) | [Eine Runde Werwölfe verfolgen](https://iipark.work/#werewolf) |
| --- | --- |
| [![Nachtrennen auf der Strecke des Campus](../images/venue.webp)](https://iipark.work/#venues) | [![Spieltisch mit zwölf Personen](../images/wolf-game.webp)](https://iipark.work/#werewolf) |
| Lass den Designer eine Rennstrecke entwerfen, bestätige ihren Standort und betrete die Anlage, um selbst zu fahren. | Bau eine Hütte im Mondschein und lass Iris eine Runde mit zwölf Teammitgliedern leiten. Beobachte die nächtlichen Aktionen und vergleiche die Aussagen am Tag mit dem Abstimmungsverhalten. Am Ende werden alle Rollen aufgedeckt. |

## Einen Agenten verbinden

| Integration | Verbindung |
| --- | --- |
| Codex, Antigravity | Eigene Adapter für die Kommandozeilenwerkzeuge `codex` und `agy` |
| Claude Code, Hermes Agent, WorkBuddy Code, Qoder, Cursor, OpenCode, GitHub Copilot, Kimi Code, Kiro | Anbindung über das Agent Client Protocol (ACP). Claude Code verwendet Claude Agent ACP. |
| Eigener ACP-Agent | Trage in den Einstellungen das ausführbare Programm und die Argumente ein. Der Agent muss ACP über die Standardein- und -ausgabe unterstützen. |

Aktiviere das gewünschte Werkzeug, melde dich wie angegeben an und wähle ein verfügbares Modell. Welche Modelle, Werkzeuge und Nutzungskontingente dir zur Verfügung stehen, hängt vom Anbieter und deinem Konto ab. Bei einem echten Auftrag können Projektinformationen an den Anbieter gesendet, Kontingente verbraucht, Befehle ausgeführt und lokale Dateien geändert werden. Wähle Projekt und Zugriffsrechte entsprechend aus.

<a id="source"></a>

## Aus dem Quellcode starten

Die folgenden Befehle sind für die macOS-Shell gedacht. Installiere Git, **Node.js 22.12+**, npm und die Xcode Command Line Tools. Das native Modul zur Standortbestimmung benötigt die Node-Header unter `../include/node`, ausgehend vom Verzeichnis der ausführbaren Node-Datei.

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

Zum Ausprobieren kannst du die App schließen und im Stammverzeichnis des Repositorys den folgenden Befehl ausführen. Die Unternehmensansicht lädt Beispieldaten. Ein temporäres Profil trennt diese Sitzung von deinem gewohnten Arbeitsbereich.

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## Technischer Aufbau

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

**Der Weg eines Klicks durch den Code.** Der React-Renderer ruft [`window.iipark.company`][bridge] über die isolierte Preload-Brücke von Electron auf. Die [IPC-Handler][ipc] prüfen den aktiven `spaceKey` vor und nach jedem asynchronen Aufruf. Die [Laufzeitumgebung][runtime] verbindet die Unternehmensdienste, den Projektspeicher, die Agentensitzungen und den lokalen Server für das Model Context Protocol (MCP).

| API | Einsatzzweck |
| --- | --- |
| `snapshot(spaceKey)` | Teamliste, Raumplan, Aufgaben, Warteschlange und Besprechungen gemeinsam laden. |
| `command(query)` | Eine typisierte `CompanyQuery` senden, etwa `meeting_pause` oder `secretary_confirm`. |
| `onEvent(callback)` | Änderungen abonnieren. Mit der zurückgegebenen Funktion lässt sich das Abonnement beim Schließen der Ansicht beenden. |
| `taskDetail(spaceKey, taskId)` | Ziel, verknüpfte Projekte, zeitlichen Verlauf, Vorgänge und Assistenten abrufen. |
| `robotTrace(spaceKey, taskId, robotId)` | Die Aktivitäten eines einzelnen Assistenten bei dieser Aufgabe prüfen. |

Dieses Beispiel für den Renderer listet alle Vorgänge der ausgewählten Aufgabe auf, bei denen deine Entscheidung aussteht. Die Ansicht liefert den aktiven `spaceKey` und die `taskId`.

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

[Unternehmensereignisse][types] enthalten die Kennung des Arbeitsbereichs und eine Sequenznummer. Ist die Karte ausgeblendet, können die Animationen pausieren. Ereignisse zu Aufgaben und zur Warteschlange erreichen die übrige Oberfläche weiterhin. [CampusCanvas][canvas] zeichnet die isometrische Szene mit Canvas 2D, plant die Einzelbilder mit `requestAnimationFrame` und ordnet die Zeigerkoordinaten Personen und Räumen zu.

### Vom Auftrag bis zur Abnahme

1. [`office_item`][items] erfasst einen Titel und das Abnahmekriterium `done_means`. In einem Chat lassen sich mehrere Vorgänge unabhängig voneinander verfolgen.
2. [`subagent_spawn`][mcp] verknüpft einen Assistenten über `item_id` mit dem Vorgang. `subagent_wait` reagiert auf relevante Ereignisse. Der Assistent kann mit `subagent_ask_parent` nachfragen oder mit `subagent_report_done` ein Ergebnis zurückmelden.
3. Das zuständige Teammitglied prüft den Bericht des Assistenten. Offene Fragen und noch aktive Assistenten können die Übergabe verhindern. Mit `subagent_send` kann das Teammitglied die Arbeit mit demselben Assistenten fortsetzen.
4. Ein [Vorgang][employee] hat den Status `in_progress`, `waiting`, `needs_you`, `done` oder `cancelled`. Ein übergebener Bericht gilt als `done`. Für deine Abnahme und die Archivierung gibt es separate Zeitstempel, `acceptedAt` und `archivedAt`.

### Arbeitsbereiche und Git

| Modus des Assistenten | Arbeitsverzeichnis |
| --- | --- |
| `shared` | Der ausgewählte Checkout. Andere Prozesse, die dasselbe Verzeichnis nutzen, sehen die Änderungen. |
| `worktree` | Ein eigener Git-Arbeitsbaum für parallele Änderungen. Ohne `base_branch` kannst du mit `copy_changes: false` direkt beim Commit `HEAD` beginnen, ohne lokale Änderungen zu übernehmen. |
| `existing` | Ein ausdrücklich ausgewähltes, erlaubtes Verzeichnis oder ein verknüpfter Arbeitsbaum. |

Die [Git-Prüfung][git] unterscheidet zwischen vorgemerkten Änderungen, noch nicht vorgemerkten Änderungen und Branch-Änderungen. Vor einem selektiven Commit prüft sie den Branch, `HEAD` und die ausgewählten Indexeinträge. Durch einen temporären Git-Index enthält der Commit nur diese vorgemerkten Einträge. Spätere Bearbeitungen bleiben im Arbeitsbaum erhalten.

### Lokale Daten

Das Standardprofil liegt unter `~/.iipark-community`. Setze vor dem Start `IIPARK_COMMUNITY_DATA_DIR`, um ein anderes Verzeichnis zu verwenden. Der persönliche Arbeitsbereich unter `workspaces/personal/` ist wie folgt aufgebaut.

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

Das [Notizbuch][notes] speichert Arbeitsanweisungen in `soul.md` und Hintergrundinformationen in `memory.md`. Keine der beiden Dateien erteilt Berechtigungen für Werkzeuge. Behandle das Profil vertraulich. Entferne Zugangsdaten, Prompts und Projektinhalte, bevor du Diagnosedaten weitergibst.

## Entwicklung

`npm run build` baut nacheinander die [Protokolltypen und Schemata][protocol], die [Konnektoren][connector] und die Desktop-App. Beim Desktop-Build wird der TypeScript-Code des Hauptprozesses kompiliert, das Preload-Skript mit esbuild gebündelt und die React-Oberfläche mit Vite erstellt.

| Befehl | Zweck |
| --- | --- |
| `npm run typecheck` | Typen in den Workspaces prüfen, einschließlich Hauptprozess, Preload und Renderer. |
| `npm test` | Desktop-Tests mit dem Test-Runner von Node und `tsx` ausführen. |
| `npm run dev:renderer` | Vite auf Port 5175 starten. Führe nach dem ersten Build in einem zweiten Terminal `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start` aus. |
| `npm run package:macos` | Eine lokale Vorschau mit Ad-hoc-Signatur in `build/local-preview/` erstellen. |

**Einstiegspunkte für Änderungen.** Beginne für eine neue Unternehmensaktion bei [`CompanyCommand`][types], verfolge sie im [Dienst][service] und binde sie an den [Renderer-Store][store] an. Für eine Agentenanbindung sieh dir die [Anbieterdefinitionen][providers] und die [ACP-Konfiguration][acp] an. Für Sprachänderungen sind [`SUPPORTED_LOCALES`][locales] und die [Textkataloge][messages] die ersten Anlaufstellen.

## Lizenz

Für die Desktop-App und den übrigen projekteigenen Code gilt [AGPL-3.0-only][license]. Die Pakete [protocol][protocol-license] und [connector][connector-license] stehen unter Apache-2.0. Beachte die Hinweise zu [ORCA][orca] und [agent-browser][agent-browser].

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
