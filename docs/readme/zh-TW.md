<h1 align="center">IIPark</h1>

<p align="center">
  <a href="../../README.md">English</a> · <a href="zh-CN.md">简体中文</a> · <strong>繁體中文</strong> · <a href="ja.md">日本語</a> · <a href="ko.md">한국어</a> · <a href="es.md">Español</a><br>
  <a href="fr.md">Français</a> · <a href="de.md">Deutsch</a> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="it.md">Italiano</a> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  在桌面上的像素風辦公室，帶領自己的 AI 團隊。<br>
  <a href="https://iipark.work">官方網站</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">下載</a> · <a href="https://iipark.work/#work">觀看任務執行過程</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="園區導覽 1"> <img width="32%" src="../images/park-2.webp" alt="園區導覽 2"> <img width="32%" src="../images/park-3.webp" alt="園區導覽 3"></a>
</p>

<p align="center"><a href="#team">團隊協作</a> · <a href="#campus">園區玩法</a> · <a href="#source">原始碼</a> · <a href="#architecture">技術架構</a></p>

你把專案交給 Mina，告訴她做到什麼程度才算完成。她會拆解任務、調度 AI 助理執行，再親自檢查成果。遇到需要你決定的事，Mina 會來辦公室找你。點進她的工作室，隨時都能查看指令的執行過程、開啟檔案或檢查程式碼變更。

## 第一次交辦任務

> 請在音樂節首頁加上售票倒數計時。開賣時，把計時器換成「**立即購票**」按鈕，讓訪客選擇單日票或週末套票。請讓我看看倒數歸零前一秒和後一秒的畫面。

1. **選擇專案。** 開啟本機資料夾，在設定中連結 AI 代理帳號，再選一位員工。授予她存取專案的權限，並附上參考檔案。
2. **確認工作範圍。** 請秘書 Iris 擬定計畫，確認前可以調整負責人、目標和專案權限。也可以直接走進 Mina 的工作室，把任務交給她。
3. **追蹤進度。** 一位助理負責實作倒數計時，另一位檢查開賣時的畫面切換。如果計時器卡在零，Mina 可以把問題交回原來的助理，沿用先前的對話確認修正結果。
4. **決定要交付哪些變更。** 開啟報告，從連結查看檔案和程式碼差異。你可以要求補測漏掉的手機情境，也可以直接驗收。接著在 Git 面板中，選擇要提交的暫存變更。

看看[售票頁示範](https://iipark.work/#work)，從發現購票按鈕沒出現，到再次修改、確認成果，走過完整流程。

| 把任務告訴秘書 Iris。 | 按鈕準時出現。點一下就能選單日票或週末票。 |
| --- | --- |
| [![把任務告訴秘書 Iris。](../images/secretary.webp)](https://iipark.work/#work) | [![按鈕準時出現。點一下就能選單日票或週末票。](../images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## 與團隊一起工作

### 招募、技能與記憶

| | 職務 | 交辦範例 |
| :---: | --- | --- |
| <img alt="" width="50" src="../images/crew/01.png"> | **前端工程師** | 把這張設計稿做成在手機上也好用的網頁。 |
| <img alt="" width="50" src="../images/crew/02.png"> | **產品經理** | 幫本週的需求排出優先順序，列出下一版要做的功能。 |
| <img alt="" width="50" src="../images/crew/03.png"> | **資料分析師** | 比較這兩週的數據，找出使用者最容易在哪一步離開。 |
| <img alt="" width="50" src="../images/crew/04.png"> | **測試工程師** | 跑一遍註冊流程，列出重現問題的步驟。 |
| <img alt="" width="50" src="../images/crew/05.png"> | **視覺設計師** | 替新產品設計三套不同風格的圖示。 |
| <img alt="" width="50" src="../images/crew/06.png"> | **內容編輯** | 把這次更新寫成一篇使用者看得懂的公告。 |
| <img alt="" width="50" src="../images/crew/07.png"> | **後端工程師** | 替訂單清單新增能依日期篩選的 API。 |
| <img alt="" width="50" src="../images/crew/08.png"> | **使用者研究員** | 整理訪談紀錄，找出使用者最常提到的三個問題。 |

描述你需要的角色，或從預設職務開始。舉例來說，招募測試工程師時，可以指定每次回報都要附上重現步驟、受影響的畫面和一段簡短錄影。員工使用的模型與助理預設使用的模型可以分別設定。

技能庫彙整公司、員工、專案和代理工具提供的操作指引。你可以匯入工作流程、將專案技能指派給員工，或為特定專案停用某項技能。發佈檢查清單可以跟著 Git 儲存庫走，編輯的文風指南則留給編輯自己使用。

每位員工都有可編輯的工作指引，另外還有一本記錄工作經驗的筆記。驗收時給予回饋，再看看員工記下了什麼。如果結論過於籠統，可以復原這次修改。例如，「倒數歸零時要檢查購票按鈕」適用於這個專案，而「凡是涉及時間，都要測試臨界點」也許能用在其他專案。

### 讓會議結論變成可執行的任務

邀請產品經理、工程師和測試人員，加入相關專案與議程。以音樂節為例，可以討論該分批釋出票券，還是採用排隊機制。你可以點名請某人發言、暫停討論、指定下一位發言者繼續會議，最後請團隊整理結論。

假設結帳系統**每分鐘能處理 200 人**，就可以從這項結論分出兩個任務。請一位員工控制每分鐘能進入結帳頁的人數，另一位驗證重新整理頁面後，訪客能否保留排隊順位。先修改建議的後續事項，只指派你核准的項目。

| 要分批釋票，還是讓大家線上排隊？ | 團隊決定採用線上排隊，每分鐘放行 200 人。 |
| --- | --- |
| [![要分批釋票，還是讓大家線上排隊？](../images/meeting.webp)](https://iipark.work/#work) | [![團隊決定採用線上排隊，每分鐘放行 200 人。](../images/summary.webp)](https://iipark.work/#work) |

### 工作室、決策與驗收

- **園區。** 從名錄找人或房間。在地圖上開啟工作室，或直接點選在老闆辦公室等候的員工，查看需要你處理的事項。
- **工作室。** 沿著時間軸查看助理使用了哪些工具，並開啟相關檔案。提問是請你補充資訊，核准請求則是詢問你是否允許執行某個具體操作。
- **辦公室。** 同一位員工可以同時負責多個事項。針對個別事項回答問題、要求修改或驗收報告。閱讀、驗收與封存是三個獨立的操作，封存後也能還原。

| 查看進度 | 複查通過，Mina 主動來報告。 |
| --- | --- |
| [![查看進度](../images/studio.webp)](https://iipark.work/#work) | [![複查通過，Mina 主動來報告。](../images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## 打造你的專屬園區

| [為團隊換造型](https://iipark.work/#style) | [重新設計園區](https://iipark.work/#build) |
| --- | --- |
| [![在工作室試穿新造型](../images/style.webp)](https://iipark.work/#style) | [![太空站設計預覽](../images/build.webp)](https://iipark.work/#build) |
| 請造型師為 Mina 設計「月光女巫」和「太空貓」兩套造型。逐一試穿、儲存喜歡的造型，看看她在辦公室走動的模樣。隨時都能換回先前的造型，也可以請造型師重新設計你自己的角色。 | 選取地塊，描述你心中的園區。把工作室搬上太空船，用步道串起各個房間，再加上一座發光的核心。將設計提案與現有配置並排比較，請設計師修改，滿意後再套用。改造完成後也可以復原。 |

| [天氣與氛圍](https://iipark.work/#weather) | [工作之餘的生活](https://iipark.work/#life) |
| --- | --- |
| [![天氣與氛圍](../images/weather.webp)](https://iipark.work/#weather) | [![工作之餘的生活](../images/life.webp)](https://iipark.work/#life) |
| 讓園區反映當地天氣，再請設計師把雨滴變成閃閃發光的星星。先看看金色和藍色的倒影映在步道上的效果，再決定是否採用。 | 在你等候工作成果時，Mina 也許會邀你到屋頂看流星雨。你的回應會影響好感度與信任感，一直沒回覆也可能讓好感度下降。打開她的個人檔案，重溫你們的約定與共同回憶。 |

| [在霓虹賽道上飆車](https://iipark.work/#venues) | [旁觀一場狼人殺](https://iipark.work/#werewolf) |
| --- | --- |
| [![園區賽道上的夜間競速](../images/venue.webp)](https://iipark.work/#venues) | [![十二人狼人殺圓桌](../images/wolf-game.webp)](https://iipark.work/#werewolf) |
| 請設計師規劃賽道，確認興建位置後，就能進入場館親自開車。 | 蓋一間月光下的小木屋，由 Iris 主持，讓十二位員工參加。觀察夜間行動，比對白天的發言與投票結果，最後揭曉每個人的身分。 |

## 連接 AI 代理

| 整合項目 | 連接方式 |
| --- | --- |
| Codex、Antigravity | 分別透過專用介面連接 `codex` 和 `agy` 命令列工具。 |
| Claude Code、Hermes Agent、WorkBuddy Code、Qoder、Cursor、OpenCode、GitHub Copilot、Kimi Code、Kiro | 透過 Agent Client Protocol（ACP）整合。Claude Code 使用 Claude Agent ACP。 |
| 自訂 ACP 代理 | 在設定中指定執行檔和參數。代理須能透過標準輸入與標準輸出進行 ACP 通訊。 |

啟用想使用的工具，依照指示登入，再選擇可用的模型。模型、工具與配額取決於服務供應商和帳號。執行實際任務時，代理可能會將專案相關內容傳送給供應商、消耗帳號配額、執行指令及修改本機檔案。請仔細選擇專案與存取權限。

<a id="source"></a>

## 從原始碼執行

以下指令適用於 macOS 的命令列環境。請先安裝 Git、**Node.js 22.12 以上版本**、npm 和 Xcode Command Line Tools。原生定位模組需要 Node 標頭檔，位置是相對於 Node 執行檔所在目錄的 `../include/node`。

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

想先體驗操作，可以結束應用程式，再從儲存庫根目錄執行以下指令。公司畫面會載入範例資料，並透過暫存設定檔目錄，將這次體驗與日常工作區分開。

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## 運作原理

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

**從一次點擊追蹤程式執行流程。** React 畫面透過 Electron 的隔離式預載橋接介面呼叫 [`window.iipark.company`][bridge]。[IPC 處理程式][ipc]在非同步呼叫前後都會核對目前使用中的 `spaceKey`。[執行環境][runtime]負責串接公司服務、專案儲存、代理工作階段和本機的 Model Context Protocol（MCP）伺服器。

| API | 使用時機 |
| --- | --- |
| `snapshot(spaceKey)` | 一次載入員工名冊、園區配置、任務、等候佇列和會議。 |
| `command(query)` | 送出具有型別定義的 `CompanyQuery`，例如 `meeting_pause` 或 `secretary_confirm`。 |
| `onEvent(callback)` | 訂閱變更。保留回傳的函式，在關閉畫面時呼叫它以取消訂閱。 |
| `taskDetail(spaceKey, taskId)` | 讀取目標、關聯專案、時間軸、工作事項和助理清單。 |
| `robotTrace(spaceKey, taskId, robotId)` | 查看某位助理在該任務中的活動紀錄。 |

以下程式碼在渲染程序中執行，從目前畫面取得 `spaceKey` 和 `taskId`，列出所選任務中需要你決定的事項。

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

[公司事件][types]會帶有工作區識別碼和序號。地圖隱藏時可以暫停繪製動畫，介面其他部分仍會收到任務與佇列事件。[CampusCanvas][canvas] 使用 Canvas 2D 繪製等角投影場景，透過 `requestAnimationFrame` 安排逐格繪製，並將指標座標對應回場景中的人物與房間。

### 從提出需求到驗收成果

1. [`office_item`][items] 記錄標題與 `done_means`，也就是員工必須達成的完成條件。同一個對話可以分別追蹤多個事項。
2. [`subagent_spawn`][mcp] 透過 `item_id` 將執行工作的助理綁定到事項。`subagent_wait` 在相關事件發生時喚醒等待中的工作。助理可以用 `subagent_ask_parent` 釐清需求，或用 `subagent_report_done` 回傳成果。
3. 助理的報告會交回員工審查。若仍有未回答的問題，或助理仍在執行工作，系統可能會暫時阻止交付。員工可以用 `subagent_send` 讓原本的助理接續處理。
4. [工作事項][employee]的狀態可以是 `in_progress`、`waiting`、`needs_you`、`done` 或 `cancelled`。交付報告後，狀態為 `done`。老闆驗收與封存的時間分別記錄在 `acceptedAt` 和 `archivedAt`。

### 工作區與 Git

| 助理的工作模式 | 變更寫入的位置 |
| --- | --- |
| `shared` | 直接在選定的工作目錄中修改。其他使用該目錄的程序也能看到變更。 |
| `worktree` | 建立獨立的 Git 工作樹，方便平行修改。未指定 `base_branch` 時，可設定 `copy_changes: false`，從已提交的 `HEAD` 開始，不帶入本機尚未提交的變更。 |
| `existing` | 明確指定且已獲准使用的目錄或連結的工作樹。 |

[Git 審查介面][git]會區分已暫存、未暫存和分支變更。提交選取的項目之前，會先核對分支、`HEAD` 與所選的索引項目。藉由單獨建立暫時的 Git 索引，提交只會包含已選取的暫存內容，後續修改仍會留在工作樹中。

### 本機資料

預設的使用者資料目錄是 `~/.iipark-community`。啟動前可設定 `IIPARK_COMMUNITY_DATA_DIR` 改用其他目錄。個人工作區位於 `workspaces/personal/`，結構如下。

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

[員工筆記][notes]將工作指引存放在 `soul.md`，參考筆記則存放在 `memory.md`。兩個檔案都無法授予工具使用權限。請妥善保護使用者資料目錄，分享診斷資訊前，務必移除登入憑證、提示詞與專案內容。

## 開發指南

`npm run build` 會依序建置[通訊協定的型別與結構定義][protocol]、[連接器][connector]與桌面應用程式。桌面端會編譯以 TypeScript 撰寫的主程序，使用 esbuild 封裝預載指令碼，再透過 Vite 建置 React 介面。

| 指令 | 用途 |
| --- | --- |
| `npm run typecheck` | 檢查各工作區的型別，涵蓋主程序、預載指令碼與渲染程序。 |
| `npm test` | 使用 Node 測試執行器與 `tsx` 執行桌面端測試。 |
| `npm run dev:renderer` | 在連接埠 5175 啟動 Vite。完成首次建置後，另開一個終端機執行 `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start`。 |
| `npm run package:macos` | 在 `build/local-preview/` 產生以臨時簽章（ad hoc）簽署的本機預覽程式。 |

**從哪裡開始修改。** 要新增公司操作，先查看 [`CompanyCommand`][types]，追蹤到[服務層][service]，再連接[渲染程序的狀態管理模組][store]。若要整合新的 AI 代理，請參考[供應商定義][providers]與 [ACP 設定][acp]。若要調整語言支援，請從 [`SUPPORTED_LOCALES`][locales] 和[語系訊息目錄][messages]開始。

## 授權條款

桌面應用程式與本專案其餘自行撰寫的程式碼採用 [AGPL-3.0-only][license]，其中 [protocol][protocol-license] 和 [connector][connector-license] 採用 Apache-2.0。第三方授權聲明請參閱 [ORCA][orca] 和 [agent-browser][agent-browser]。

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
