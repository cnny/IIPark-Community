<h1 align="center">IIPark Community</h1>

<p align="center">
  <a href="../../README.md">English</a> · <a href="zh-CN.md">简体中文</a> · <a href="zh-TW.md">繁體中文</a> · <a href="ja.md">日本語</a> · <a href="ko.md">한국어</a> · <a href="es.md">Español</a><br>
  <a href="fr.md">Français</a> · <strong>Deutsch</strong> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="it.md">Italiano</a> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  Leite ein KI-Team im Pixel-Art-Büro auf deinem Desktop.<br>
  <a href="https://iipark.work">Website</a> · <a href="https://iipark.work/#work">Einen Auftrag mitverfolgen</a> · <a href="https://linux.do/">LINUX DO</a>
</p>

<p align="center">
  <strong>Open-Source-Edition (AGPL-3.0-only / Apache-2.0)</strong><br>
  Aus dem Quellcode bauen und starten mit Node.js 22+: <code>npm ci &amp;&amp; npm run build &amp;&amp; npm start</code><br>
  Auf der Suche nach der separat lizenzierten kommerziellen Vollversion <strong>IIPark</strong>? Besuche <a href="https://iipark.work">iipark.work</a>.
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="Campus 1"> <img width="32%" src="../images/park-2.webp" alt="Campus 2"> <img width="32%" src="../images/park-3.webp" alt="Campus 3"></a>
</p>

<p align="center"><a href="#team">Team</a> · <a href="#editions">Editionen</a> · <a href="#architecture">Architektur</a> · <a href="#development">Entwicklung</a></p>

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

<a id="editions"></a>

## Community Edition vs. kommerzielles IIPark

Dieses Repository enthält den vollständigen Quellcode von **IIPark Community** (`com.iipark.community`) mit Fokus auf lokale KI-Team-Produktivität: Agenten-Integrationen, Kontenverwaltung, Projekte und Git-Review, Skill-Bibliothek, Sekretärinnen-Planung, Mitarbeiter-Studios, Meetings, Aufgabenübergabe sowie lokale `soul.md`- / `memory.md`-Notizbücher.

Die separat vertriebene kommerzielle Edition **IIPark** (verfügbar über [iipark.work](https://iipark.work)) ist proprietäre Software unter einer eigenen kommerziellen Endbenutzer-Lizenzvereinbarung (`LICENSE-COMMERCIAL.md`) und nicht unter AGPL-3.0 lizenziert. Optionale Erweiterungen für Campus-Umbau, Styling, Alltag/Beziehungen, interaktive Venues und Cloud-Konten sind ausschließlich Teil der kommerziellen Edition und nicht Bestandteil dieses Repositories.

## Einen Agenten verbinden

| Integration | Verbindung |
| --- | --- |
| Codex, Antigravity | Eigene Adapter für die Kommandozeilenwerkzeuge `codex` und `agy` |
| Claude Code, Hermes Agent, WorkBuddy Code, Qoder, Cursor, OpenCode, GitHub Copilot, Kimi Code, Kiro | Anbindung über das Agent Client Protocol (ACP). Claude Code verwendet Claude Agent ACP. |
| Eigener ACP-Agent | Trage in den Einstellungen das ausführbare Programm und die Argumente ein. Der Agent muss ACP über die Standardein- und -ausgabe unterstützen. |

Aktiviere das gewünschte Werkzeug, melde dich wie angegeben an und wähle ein verfügbares Modell. Welche Modelle, Werkzeuge und Nutzungskontingente dir zur Verfügung stehen, hängt vom Anbieter und deinem Konto ab. Bei einem echten Auftrag können Projektinformationen an den Anbieter gesendet, Kontingente verbraucht, Befehle ausgeführt und lokale Dateien geändert werden. Wähle Projekt und Zugriffsrechte entsprechend aus.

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

<a id="development"></a>

## Entwicklung

`npm run build` baut nacheinander die [Protokolltypen und Schemata][protocol] und die Desktop-App. Beim Desktop-Build wird der TypeScript-Code des Hauptprozesses kompiliert, das Preload-Skript mit esbuild gebündelt und die React-Oberfläche mit Vite erstellt.

| Befehl | Zweck |
| --- | --- |
| `npm run build` | `@iipark/protocol` und die Community-Desktop-App bauen. |
| `npm run typecheck` | Typen in den Workspaces prüfen, einschließlich Hauptprozess, Preload und Renderer. |
| `npm test` | Desktop-Tests mit dem Test-Runner von Node und `tsx` ausführen. |
| `npm run check:boundary` | Prüfen, dass keine Closed-Source- oder entfernten Paketreferenzen in die Community-Edition gelangen. |
| `npm start` | Die lokale IIPark-Community-Desktop-App starten. |

**Einstiegspunkte für Änderungen.** Beginne für eine neue Unternehmensaktion bei [`CompanyCommand`][types], verfolge sie im [Dienst][service] und binde sie an den [Renderer-Store][store] an. Für eine Agentenanbindung sieh dir die [Anbieterdefinitionen][providers] und die [ACP-Konfiguration][acp] an. Für Sprachänderungen sind [`SUPPORTED_LOCALES`][locales] und die [Textkataloge][messages] die ersten Anlaufstellen.

## Lizenz

**IIPark Community** ist Open-Source-Software:

- [AGPL-3.0-only][license] gilt für die Desktop-App `IIPark-Community` (`apps/desktop`) und den übrigen projekteigenen Code dieses Repositories.
- [Apache-2.0][protocol-license] gilt für [`@iipark/protocol`][protocol].
- Siehe die Drittanbieter-Hinweise für [ORCA][orca] und [agent-browser][agent-browser].

Die separat vertriebene kommerzielle Edition **IIPark** unterliegt einer eigenen proprietären Lizenz und ist von diesem AGPL-3.0-only-Community-Repository getrennt.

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
[service]: ../../apps/desktop/src/main/company/service-base.ts
[store]: ../../apps/desktop/src/renderer/state/store.ts
[providers]: ../../apps/desktop/src/main/agents/providers.ts
[acp]: ../../apps/desktop/src/main/agents/external-agents.ts
[locales]: ../../packages/protocol/src/i18n.ts
[messages]: ../../apps/desktop/src/shared/messages
[license]: ../../LICENSE
[protocol-license]: ../../packages/protocol/LICENSE
[orca]: ../../apps/desktop/ORCA-LICENSE
[agent-browser]: ../../apps/desktop/AGENT-BROWSER-LICENSE
