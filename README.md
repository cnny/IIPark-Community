<h1 align="center">IIPark</h1>

<p align="center">
  <strong>English</strong> · <a href="docs/readme/zh-CN.md">简体中文</a> · <a href="docs/readme/zh-TW.md">繁體中文</a> · <a href="docs/readme/ja.md">日本語</a> · <a href="docs/readme/ko.md">한국어</a> · <a href="docs/readme/es.md">Español</a><br>
  <a href="docs/readme/fr.md">Français</a> · <a href="docs/readme/de.md">Deutsch</a> · <a href="docs/readme/pt-BR.md">Português (Brasil)</a> · <a href="docs/readme/it.md">Italiano</a> · <a href="docs/readme/ru.md">Русский</a> · <a href="docs/readme/ar.md">العربية</a>
</p>

<p align="center">
  Run an AI team in a pixel-art office on your desktop.<br>
  <a href="https://iipark.work">Website</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">Download</a> · <a href="https://iipark.work/#work">Watch a task unfold</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="docs/images/park-1.webp" alt="Campuses 1"> <img width="32%" src="docs/images/park-2.webp" alt="Campuses 2"> <img width="32%" src="docs/images/park-3.webp" alt="Campuses 3"></a>
</p>

<p align="center"><a href="#team">Team</a> · <a href="#campus">Campus</a> · <a href="#source">Source</a> · <a href="#architecture">Architecture</a></p>

You give Mina a project and decide what a good result looks like. She breaks the job into pieces, brings in AI assistants to do the work, checks what they produced and comes to your office when she needs a decision. Click into her studio to follow a command, open a file or inspect the changes yourself.

## Your first assignment

> Add a countdown to the festival home page. When ticket sales open, replace the timer with a **Buy now** button. Let visitors choose a day pass or a weekend pass. Show me what happens one second before and after zero.

1. **Pick a project.** Open a local folder, connect an agent account in Settings and choose an employee. Give the employee access to the project and attach any reference files.
2. **Set the scope.** Ask your secretary Iris to propose a plan. Edit the assignee, goal and project access before confirming, or walk into Mina’s studio and give her the task directly.
3. **Follow the work.** One assistant can implement the timer while another checks the transition. If the counter gets stuck at zero, Mina can send the finding back to the same assistant and review the fix in context.
4. **Decide what ships.** Open the report, follow the file links and read the diff. Ask for the missed mobile case or accept the delivery. Pick which staged changes to commit in the Git panel.

Try the [ticketing demo](https://iipark.work/#work) to see the missed button, the second pass and the handoff.

| Brief your secretary, Iris. | “Buy now” appears on time. One click shows the ticket options. |
| --- | --- |
| [![Brief your secretary, Iris.](docs/images/secretary.webp)](https://iipark.work/#work) | [![“Buy now” appears on time. One click shows the ticket options.](docs/images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## Working with your team

### Hiring, skills and memory

| | Role | Sample task |
| :---: | --- | --- |
| <img alt="" width="50" src="docs/images/crew/01.png"> | **Frontend engineer** | Turn this mockup into a web page that works well on phones too. |
| <img alt="" width="50" src="docs/images/crew/02.png"> | **Product manager** | Prioritize this week’s requests and list the features for our next release. |
| <img alt="" width="50" src="docs/images/crew/03.png"> | **Data analyst** | Compare the last two weeks and find the step where we lose the most users. |
| <img alt="" width="50" src="docs/images/crew/04.png"> | **QA engineer** | Go through sign-up and list the steps to reproduce each issue. |
| <img alt="" width="50" src="docs/images/crew/05.png"> | **Visual designer** | Design three different icon styles for our new product. |
| <img alt="" width="50" src="docs/images/crew/06.png"> | **Editor** | Write a release announcement our users can understand. |
| <img alt="" width="50" src="docs/images/crew/07.png"> | **Backend engineer** | Add an API to filter orders by date. |
| <img alt="" width="50" src="docs/images/crew/08.png"> | **User researcher** | Read the interview notes and find the three most common complaints. |

Describe the role you need or start from a preset. For a QA engineer, specify the expected output, such as reproduction steps, affected screens and a short recording. Choose the employee’s model and the default model for their assistants separately.

The skill library collects instructions from the company, employees, projects and agent tools. Import a workflow, link a project’s skills to an employee or disable a skill for a project. A release checklist can travel with the repository while an editor’s tone guide stays with the editor.

Employees have editable working instructions and a separate notebook for things learned on the job. Give feedback on a delivery, inspect the resulting notes and undo a change if the lesson is too broad. “Check the ticket button at zero” belongs to this project. “Always test time boundaries” may be useful across projects.

### Meetings that lead to work

Invite a product manager, an engineer and a tester. Add the relevant projects and an agenda. For the festival, ask whether to release tickets in batches or use a queue. Mention a participant to bring them in, pause the discussion, resume with a chosen speaker and ask for a conclusion.

If checkout can handle **200 people per minute**, turn that decision into two tasks. Have one employee limit admissions and another verify that refreshing keeps a visitor’s place. Edit the proposed follow-ups and dispatch only the ones you approve.

| Release tickets in batches or use a virtual queue? | The team chooses a queue and lets 200 people through each minute. |
| --- | --- |
| [![Release tickets in batches or use a virtual queue?](docs/images/meeting.webp)](https://iipark.work/#work) | [![The team chooses a queue and lets 200 people through each minute.](docs/images/summary.webp)](https://iipark.work/#work) |

### Studios, decisions and delivery

- **Campus.** Find people and rooms in the directory. Open a studio from the map or select a visitor waiting at the boss’s office to go straight to the item that needs you.
- **Studio.** Follow the timeline, inspect an assistant’s tool activity and open related files. A question asks you for information. An approval asks for permission to perform a specific operation.
- **Office.** One employee can have several work items. Answer the relevant question, request changes or accept a report. Reading, accepting and archiving are separate actions. You can restore an archived delivery.

| Check how Mina’s two AI assistants split the work. | The check passes. Mina comes to you with her report. |
| --- | --- |
| [![Check how Mina’s two AI assistants split the work.](docs/images/studio.webp)](https://iipark.work/#work) | [![The check passes. Mina comes to you with her report.](docs/images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## Make the campus yours

| [Style the team](https://iipark.work/#style) | [Redesign the campus](https://iipark.work/#build) |
| --- | --- |
| [![Trying a new look in the studio](docs/images/style.webp)](https://iipark.work/#style) | [![Preview of a space station](docs/images/build.webp)](https://iipark.work/#build) |
| Ask the stylist for two looks for Mina, a moon witch and a space cat. Try each on, save a favorite and see it move around the office. You can revisit the previous look or ask the stylist to redesign your own character. | Select plots and describe the place you want. Move the studios onto a spaceship, connect them with paths and add a glowing core. Compare the proposal with the current layout, ask for changes, then apply it or undo the renovation. |

| [Weather and atmosphere](https://iipark.work/#weather) | [Life between assignments](https://iipark.work/#life) |
| --- | --- |
| [![Weather and atmosphere](docs/images/weather.webp)](https://iipark.work/#weather) | [![Life between assignments](docs/images/life.webp)](https://iipark.work/#life) |
| Let local weather set the scene, then ask the designer to make raindrops look like glowing stars. Check how the gold and blue reflections read against the paths before settling on the effect. | While you wait for work, Mina might invite you to watch a meteor shower on the roof. Your reply can shape affection and trust. Ignoring an invitation can lower affection. Open her profile to revisit promises and shared memories. |

| [Drive a neon circuit](https://iipark.work/#venues) | [Watch a Werewolf game](https://iipark.work/#werewolf) |
| --- | --- |
| [![Night race on the campus circuit](docs/images/venue.webp)](https://iipark.work/#venues) | [![A twelve-player table](docs/images/wolf-game.webp)](https://iipark.work/#werewolf) |
| Ask the designer for a racetrack, approve its placement and enter the venue to drive. | Build a moonlit cabin and let Iris host twelve employees. Follow night actions, compare daytime claims with the votes and see the roles revealed at the end. |

## Connect an agent

| Integration | How it connects |
| --- | --- |
| Codex, Antigravity | Dedicated adapters for the `codex` and `agy` command-line tools |
| Claude Code, Hermes Agent, WorkBuddy Code, Qoder, Cursor, OpenCode, GitHub Copilot, Kimi Code, Kiro | Agent Client Protocol (ACP) integrations. Claude Code uses Claude Agent ACP. |
| Custom ACP agent | Set the executable and arguments in Settings. Use an agent that speaks ACP over standard input and output. |

Enable the tool you want, follow its sign-in flow and select an available model. Available models, tools and quotas depend on the provider and account. A real task can send project context to that provider, use your quota, run commands and change local files. Choose the project and access level deliberately.

<a id="source"></a>

## Run from source

The commands below use a macOS shell. Install Git, **Node.js 22.12+**, npm and Xcode Command Line Tools. The native location module needs Node headers in `../include/node` relative to the directory containing the Node executable.

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

For a first look, quit the app and run the following from the repository root. The company view loads sample data. A temporary profile keeps this session separate from your everyday workspace.

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## How it works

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

**Follow a click through the code.** The React renderer calls [`window.iipark.company`][bridge] through Electron’s isolated preload bridge. [IPC handlers][ipc] check the active `spaceKey` before and after an asynchronous call. [The runtime][runtime] connects company services, project storage, agent sessions and the local Model Context Protocol (MCP) server.

| API | When to use it |
| --- | --- |
| `snapshot(spaceKey)` | Load the roster, layout, tasks, queue and meetings together. |
| `command(query)` | Submit a typed `CompanyQuery` such as `meeting_pause` or `secretary_confirm`. |
| `onEvent(callback)` | Subscribe to changes. Keep the returned function to unsubscribe when the view closes. |
| `taskDetail(spaceKey, taskId)` | Read the goal, attached projects, timeline, work items and assistants. |
| `robotTrace(spaceKey, taskId, robotId)` | Inspect one assistant’s activity on that task. |

This renderer snippet lists the decisions waiting for you on the selected task. It takes the active `spaceKey` and `taskId` from the view.

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

[Company events][types] carry a space key and sequence number. Animation frames can stop while the map is hidden. Task and queue events still reach the rest of the interface. [CampusCanvas][canvas] draws the isometric scene with Canvas 2D, schedules frames with `requestAnimationFrame` and maps pointer coordinates back to people and rooms.

### From a request to an accepted result

1. [`office_item`][items] records a title and `done_means`, the condition the employee must meet. A single chat can track several items independently.
2. [`subagent_spawn`][mcp] binds a worker to the item through `item_id`. `subagent_wait` wakes on a relevant event. An assistant can use `subagent_ask_parent` for clarification or `subagent_report_done` to return a result.
3. A worker’s report goes back to the employee for review. Outstanding questions and active workers can block delivery. The employee can use `subagent_send` to continue with the original worker.
4. The [work item][employee] records `in_progress`, `waiting`, `needs_you`, `done` or `cancelled`. A delivered report is `done`. The owner’s acceptance and archiving have their own timestamps, `acceptedAt` and `archivedAt`.

### Workspaces and Git

| Worker mode | Where the work lands |
| --- | --- |
| `shared` | The selected checkout. Changes are visible to other processes using that directory. |
| `worktree` | A separate Git working tree for parallel edits. With no `base_branch`, set `copy_changes: false` to start from committed `HEAD` without local edits. |
| `existing` | An explicitly selected, permitted directory or linked worktree. |

[Git review][git] distinguishes staged, unstaged and branch changes. Before committing a selection, it checks the branch, `HEAD` and the selected index entries. A temporary Git index lets the commit include only those staged entries while keeping later edits in the working tree.

### Local data

The default profile is `~/.iipark-community`. Set `IIPARK_COMMUNITY_DATA_DIR` before launch to use another directory. The personal workspace has this layout under `workspaces/personal/`.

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

[The notebook][notes] keeps working instructions in `soul.md` and reference notes in `memory.md`. Neither file grants tool permissions. Treat the profile as private. Remove credentials, prompts and project contents from any diagnostics you share.

## Development

`npm run build` builds [protocol types and schemas][protocol], [connectors][connector] and the desktop app in order. The desktop build compiles the TypeScript main process, bundles the preload script with esbuild and builds the React interface with Vite.

| Command | Purpose |
| --- | --- |
| `npm run typecheck` | Check the workspaces, including main, preload and renderer code. |
| `npm test` | Run desktop tests with the Node test runner and `tsx`. |
| `npm run dev:renderer` | Start Vite on port 5175. In a second terminal run `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start` after the first build. |
| `npm run package:macos` | Build an ad hoc signed local preview in `build/local-preview/`. |

**Where to make a change.** For a new company action, start with [`CompanyCommand`][types], follow it through the [service][service] and connect it to the [renderer store][store]. For an agent integration, inspect the [provider definitions][providers] and [ACP configuration][acp]. For a language change, start with [`SUPPORTED_LOCALES`][locales] and the [message catalogs][messages].

## License

[AGPL-3.0-only][license] applies to the desktop application and the rest of the project’s own code, except for [protocol][protocol-license] and [connector][connector-license], which use Apache-2.0. See the notices for [ORCA][orca] and [agent-browser][agent-browser].

[bridge]: apps/desktop/src/preload/index.ts
[ipc]: apps/desktop/src/main/company/ipc.ts
[runtime]: apps/desktop/src/main/runtime.ts
[types]: apps/desktop/src/shared/company.ts
[canvas]: apps/desktop/src/renderer/campus/CampusCanvas.tsx
[items]: apps/desktop/src/main/agents/work-items.ts
[mcp]: apps/desktop/src/main/agents/subagent-mcp-server.ts
[employee]: apps/desktop/src/shared/employees.ts
[git]: apps/desktop/src/main/workspace/git-review.ts
[notes]: apps/desktop/src/main/company/notebook-repo.ts
[protocol]: packages/protocol/src
[connector]: packages/connector/src
[service]: apps/desktop/src/main/company/service-base.ts
[store]: apps/desktop/src/renderer/state/store.ts
[providers]: apps/desktop/src/main/agents/providers.ts
[acp]: apps/desktop/src/main/agents/external-agents.ts
[locales]: packages/protocol/src/i18n.ts
[messages]: apps/desktop/src/shared/messages
[license]: LICENSE
[protocol-license]: packages/protocol/LICENSE
[connector-license]: packages/connector/LICENSE
[orca]: apps/desktop/ORCA-LICENSE
[agent-browser]: apps/desktop/AGENT-BROWSER-LICENSE
