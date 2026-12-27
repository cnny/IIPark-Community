<h1 align="center">IIPark</h1>

<p align="center">
  <a href="../../README.md">English</a> · <strong>简体中文</strong> · <a href="zh-TW.md">繁體中文</a> · <a href="ja.md">日本語</a> · <a href="ko.md">한국어</a> · <a href="es.md">Español</a><br>
  <a href="fr.md">Français</a> · <a href="de.md">Deutsch</a> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="it.md">Italiano</a> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  在电脑上开一家自己的像素 AI 公司。<br>
  <a href="https://iipark.work">官网</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">下载安装包</a> · <a href="https://iipark.work/#work">看一次完整交付</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="园区漫游 1"> <img width="32%" src="../images/park-2.webp" alt="园区漫游 2"> <img width="32%" src="../images/park-3.webp" alt="园区漫游 3"></a>
</p>

<p align="center"><a href="#team">团队协作</a> · <a href="#campus">园区玩法</a> · <a href="#source">源码运行</a> · <a href="#architecture">技术架构</a></p>

你把项目交给工程师 Mina，和她说清楚做到什么程度算完成。Mina 负责拆任务、调度 AI 助手、检查成果。遇到需要你定夺的事，她会来办公室找你。想知道工作进展，随时可以走进工作室，看看助手跑了什么命令、动了哪些文件，点开改动逐行检查。

## 试着交办第一件事

> 给音乐节首页加个开票倒计时。开票时，倒计时要原地换成 **「立即购票」** 按钮。点进去能选单日票或周末票。把归零前一秒和后一秒的画面都给我看看。

1. **选好项目。** 在设置里接入 AI 代理账号，添加本地项目目录，给负责的员工分配项目权限。有设计稿或需求文档的话，可以作为附件一起发过去。
2. **敲定分工。** 找秘书 Iris 商量，让她提出分工方案。你可以调整负责人、任务目标和项目权限再确认。知道该找谁的时候，直接去 Mina 的工作室交办就行。
3. **跟进和返工。** 一个助手写倒计时，另一个检查开票瞬间的页面变化。要是倒计时停在了零，Mina 可以把问题交回原来的助手，让它接着修，再把流程跑一遍。
4. **验收成果。** 从汇报里打开交付文件、查看代码差异。如果还缺手机上的效果，可以在原对话里继续追问。满意后收下交付，再去 Git 面板选择要提交的暂存改动。

[观看开票演示](https://iipark.work/#work)，看看 Mina 怎么发现遗漏、安排返工，最后带着成果来汇报。

| 请秘书 Iris 安排一项开发任务。 | 按钮准时出现。点开后，可以选单日票或周末票。 |
| --- | --- |
| [![请秘书 Iris 安排一项开发任务。](../images/secretary.webp)](https://iipark.work/#work) | [![按钮准时出现。点开后，可以选单日票或周末票。](../images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## 带一支 AI 团队

### 招聘、技能与工作记忆

| | 岗位 | 交办示例 |
| :---: | --- | --- |
| <img alt="" width="50" src="../images/crew/01.png"> | **前端工程师** | 把这张设计稿做成手机上也好用的网页。 |
| <img alt="" width="50" src="../images/crew/02.png"> | **产品经理** | 把本周的需求排个优先级，列出下一版要做的功能。 |
| <img alt="" width="50" src="../images/crew/03.png"> | **数据分析师** | 对比两周的数据，找出用户最容易在哪一步离开。 |
| <img alt="" width="50" src="../images/crew/04.png"> | **测试工程师** | 走一遍注册流程，列出复现问题的步骤。 |
| <img alt="" width="50" src="../images/crew/05.png"> | **视觉设计师** | 给新产品设计三套不同风格的图标。 |
| <img alt="" width="50" src="../images/crew/06.png"> | **内容编辑** | 把这次更新写成一篇用户能看懂的公告。 |
| <img alt="" width="50" src="../images/crew/07.png"> | **后端工程师** | 给订单列表加个按日期筛选的接口。 |
| <img alt="" width="50" src="../images/crew/08.png"> | **用户研究员** | 整理访谈记录，找出用户最常提到的三个问题。 |

你可以从预设岗位开始，也可以直接描述想招的人。比如招一名测试工程师，约定每次报告都要写明复现步骤、受影响的页面，附上操作录屏。员工用哪个模型来安排和检查工作，助手默认用哪个模型来执行，可以分别设置。

技能库汇集了公司、员工、项目和代理工具里的操作指南。你可以导入已有流程，把项目技能关联给员工，也可以在单个项目中停用某项技能。比如上线检查清单跟着代码仓库走，写作风格指南留给负责文案的编辑。

每名员工都有可编辑的工作准则和单独的经验笔记。验收时给出反馈，之后可以查看写入了哪些内容，必要时撤销。比如「开票时检查购票按钮」适合记在音乐节项目里，「涉及时间的功能都要检查临界点」则可以留给以后的项目。

### 把会议结论变成任务

选好主持人，邀请产品经理、工程师和测试工程师，关联项目并附上议程。开票前可以先讨论「分批放票还是在线排队」。你能点名请某人回答，暂停讨论，指定下一位发言人，或者让主持人收拢结论。

假设大家确认结账系统**每分钟能处理 200 人**，就可以把结论拆成两件事。工程师实现限流，测试工程师验证刷新网页后排队位置是否保留。你可以修改负责人、目标和涉及的项目，只派发已经确认的事项。

| 分批放票还是线上排队？ | 大家选了线上排队，每分钟放行 200 人。 |
| --- | --- |
| [![分批放票还是线上排队？](../images/meeting.webp)](https://iipark.work/#work) | [![大家选了线上排队，每分钟放行 200 人。](../images/summary.webp)](https://iipark.work/#work) |

### 在园区里跟进、接见和验收

- **园区全景。** 用目录搜索员工和房间，点地图进入工作室。有人在老板办公室等你时，点那个人就能打开对应事项。
- **工作室。** 顺着时间线查看进展，展开某个助手的工具调用，打开相关文件。员工提问时，你补充信息。遇到操作审批时，你决定是否允许这次操作。
- **老板办公室。** 同一个员工可以同时跟进多件事。你可以逐项回答、退回修改或收下成果。已读、验收和归档分别记录，归档后还能恢复。

| 在工作室查看两名 AI 助手的分工和进度。 | 复查通过，Mina 主动来找你汇报。 |
| --- | --- |
| [![在工作室查看两名 AI 助手的分工和进度。](../images/studio.webp)](https://iipark.work/#work) | [![复查通过，Mina 主动来找你汇报。](../images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## 设计自己的园区

| [找化妆师设计造型](https://iipark.work/#style) | [找装修师改造园区](https://iipark.work/#build) |
| --- | --- |
| [![在工作室试穿太空猫造型](../images/style.webp)](https://iipark.work/#style) | [![预览太空站装修方案](../images/build.webp)](https://iipark.work/#build) |
| 让化妆师给 Mina 设计一套月亮女巫和一套太空猫。逐套试装，保存喜欢的造型，再回到工作室看看她走动时的样子。想换回去，可以恢复上次装扮。老板本人想变身，也去找化妆师。 | 选中要改造的地块，告诉装修师想把工作室搬上飞船、用道路连起来，再放一颗发光的星核。预览时对比改造前后，哪里不合适就继续提要求。满意后应用方案，改完也能撤销。 |

| [天气与特效](https://iipark.work/#weather) | [工作之余的相处](https://iipark.work/#life) |
| --- | --- |
| [![天气与特效](../images/weather.webp)](https://iipark.work/#weather) | [![工作之余的相处](../images/life.webp)](https://iipark.work/#life) |
| 让园区跟随当地天气，再请装修师把雨滴换成发光的星星。看看金色和蓝色的星雨映在路面上时，能不能看清通往工作室的路，再决定保留哪种效果。 | 等待工作结果时，Mina 可能来邀你上屋顶看流星。你怎么回应，会影响她对你的好感和信任。忽略邀请也可能降低好感。打开她的档案，可以翻看之前的约定和共同回忆。 |

| [开一圈霓虹赛车](https://iipark.work/#venues) | [旁观一局狼人杀](https://iipark.work/#werewolf) |
| --- | --- |
| [![园区里的霓虹赛车场](../images/venue.webp)](https://iipark.work/#venues) | [![十二位员工围坐在狼人杀桌前](../images/wolf-game.webp)](https://iipark.work/#werewolf) |
| 让装修师设计一条赛道，确认位置和造型，把赛车场建进园区。走进场馆就能亲自试驾。 | 建一座月下小屋，邀请 12 位员工入座，让秘书 Iris 主持。夜里看各自行动，白天听发言，对照投票记录找破绽，终局再核对所有人的身份。 |

## 接入 AI 代理

| 支持的工具 | 接入方式 |
| --- | --- |
| Codex、Antigravity | 分别通过专用适配器调用 `codex` 和 `agy` 命令行工具。 |
| Claude Code、Hermes Agent、WorkBuddy Code、Qoder、Cursor、OpenCode、GitHub Copilot、Kimi Code、Kiro | 通过 Agent Client Protocol（ACP）接入。Claude Code 使用 Claude Agent ACP。 |
| 自定义 ACP 代理 | 在设置中填写可执行文件和启动参数，使用能通过标准输入、输出进行 ACP 通信的程序。 |

在设置里启用代理，按提示完成登录，再选择账号可用的模型。可用工具、模型和额度取决于代理及账号。执行真实任务时，代理可能把项目上下文发送给服务商，消耗账号额度，并在本机运行命令、修改文件。交办前请核对项目目录和读写权限。

<a id="source"></a>

## 从源码运行

下面以 macOS 为例。需要 Git、**Node.js 22.12 或更高版本**、npm 和 Xcode Command Line Tools。编译定位模块时，构建脚本会从 Node 可执行文件所在目录的 `../include/node` 查找头文件。

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

想先看看已有团队工作的样子，可以退出应用，在仓库根目录执行下面的命令。园区会加载演示数据，临时目录将这次体验和日常工作区分开。

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## 技术架构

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

**点开一条任务时，数据从哪里来？** React 界面通过 Electron 的预加载脚本访问 [`window.iipark.company`][bridge]。[进程间通信（IPC）处理器][ipc] 在异步调用前后都会核对当前工作空间的 `spaceKey`，避免切换空间后把旧结果显示出来。[主进程运行时][runtime] 负责组织公司服务、项目存储、代理会话和本地模型上下文协议（MCP）服务。

| 接口 | 用途 |
| --- | --- |
| `snapshot(spaceKey)` | 一次读取员工名册、园区布局、任务、待接见队列和会议。 |
| `command(query)` | 发送带类型的 `CompanyQuery`，比如暂停会议 `meeting_pause` 或确认秘书方案 `secretary_confirm`。 |
| `onEvent(callback)` | 订阅后续变化。保留返回的函数，视图关闭时调用它取消订阅。 |
| `taskDetail(spaceKey, taskId)` | 获取目标、挂载项目、任务时间线、工作事项和助手列表。 |
| `robotTrace(spaceKey, taskId, robotId)` | 单独查看某个助手在这项任务里的执行记录。 |

下面的渲染进程代码从当前视图取得 `spaceKey` 和 `taskId`，列出这项任务里等你拍板的事项及其验收条件。

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

[园区事件][types] 带有工作空间标识和序号。当地图不可见时，动画帧可以暂停，任务和待接见队列仍会更新。[CampusCanvas][canvas] 用 Canvas 2D 绘制等距视角的园区，通过 `requestAnimationFrame` 安排重绘，再根据点击坐标找出对应的人物和房间。

### 一件工作怎样从交办走到验收

1. [`office_item`][items] 记录事项标题和完成条件 `done_means`。同一段对话可以同时追踪多件事。
2. [`subagent_spawn`][mcp] 通过 `item_id` 将助手绑定到具体事项。`subagent_wait` 在相关事件发生时唤醒等待方。助手可以用 `subagent_ask_parent` 询问员工，也可以用 `subagent_report_done` 交回执行结果。
3. 员工收到结果后复核。仍有未回答的问题或助手还在工作，都可能阻止交付。需要返工时，员工可以用 `subagent_send` 让原助手接着做。
4. [工作事项][employee] 有 `in_progress`（进行中）、`waiting`（等待外部结果）、`needs_you`（需要你决定）、`done`（已交付）和 `cancelled`（已取消）五种状态。`done` 表示员工已经交付。你收下成果和归档的时间分别记在 `acceptedAt`、`archivedAt`。

### 工作目录与 Git

| 助手工作模式 | 文件改到哪里 |
| --- | --- |
| `shared` | 直接使用所选工作目录，其他使用这个目录的进程也能看到改动。 |
| `worktree` | 为并行修改创建独立的 Git 工作树。没有指定 `base_branch` 时，可用 `copy_changes: false` 从已提交的 `HEAD` 开始，不带入本地未提交的改动。 |
| `existing` | 进入明确指定且符合访问条件的现有目录或已关联的 Git 工作树。 |

[Git 审阅模块][git] 分开显示已暂存、未暂存和分支改动。提交所选文件前，它会核对当前分支、`HEAD` 和所选文件的暂存记录。提交时使用临时 Git 索引，即使你在暂存后又改了同一个文件，后改的内容也会留在工作区。

### 本地数据

默认数据目录为 `~/.iipark-community`，可以在启动前设置 `IIPARK_COMMUNITY_DATA_DIR` 改到其他位置。个人工作空间位于该目录的 `workspaces/personal/` 下。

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

[员工笔记模块][notes] 将工作准则写在 `soul.md`，把可供参考的经验留在 `memory.md`。这两个文件都不能授予工具权限。数据目录可能包含私人信息，对外分享诊断资料前请移除凭据、对话和项目内容。

## 开发指南

`npm run build` 依次构建[协议类型与校验规则][protocol]、[连接器][connector]和桌面应用。桌面端用 TypeScript 编译主进程，esbuild 打包预加载脚本，Vite 构建 React 界面。

| 命令 | 用途 |
| --- | --- |
| `npm run typecheck` | 检查各工作区的类型，覆盖主进程、预加载脚本和渲染进程。 |
| `npm test` | 使用 Node 测试运行器和 `tsx` 执行桌面端测试。 |
| `npm run dev:renderer` | 在 5175 端口启动 Vite。完成首次构建后，在另一个终端运行 `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start` 即可连接。 |
| `npm run package:macos` | 在 `build/local-preview/` 生成使用临时签名的本地预览包。 |

**改功能时从哪里读起？** 新增公司操作，先看 [`CompanyCommand`][types]，顺着[公司服务][service]找到[界面状态管理][store]。接入新代理，从[代理定义][providers]和 [ACP 配置][acp] 开始。增加界面语言，先看 [`SUPPORTED_LOCALES`][locales] 和[文案词库][messages]。

## 许可证

桌面应用和仓库中其余自有代码采用 [AGPL-3.0-only][license]，[协议][protocol-license]和[连接器][connector-license]采用 Apache-2.0。第三方声明见 [ORCA][orca] 和 [agent-browser][agent-browser]。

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
