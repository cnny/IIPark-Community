<h1 align="center">IIPark</h1>

<p align="center">
  <a href="../../README.md">English</a> · <a href="zh-CN.md">简体中文</a> · <a href="zh-TW.md">繁體中文</a> · <strong>日本語</strong> · <a href="ko.md">한국어</a> · <a href="es.md">Español</a><br>
  <a href="fr.md">Français</a> · <a href="de.md">Deutsch</a> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="it.md">Italiano</a> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  デスクトップに広がるドット絵のオフィスで、自分の AI チームを率いよう。<br>
  <a href="https://iipark.work">公式サイト</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">ダウンロード</a> · <a href="https://iipark.work/#work">仕事の流れを動画で見る</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="キャンパス 1"> <img width="32%" src="../images/park-2.webp" alt="キャンパス 2"> <img width="32%" src="../images/park-3.webp" alt="キャンパス 3"></a>
</p>

<p align="center"><a href="#team">チーム</a> · <a href="#campus">キャンパス</a> · <a href="#source">ソース</a> · <a href="#architecture">設計</a></p>

Mina にプロジェクトを任せ、何ができたら完了なのかを伝えます。Mina は作業を切り分けて AI アシスタントに依頼し、成果をチェックします。あなたの判断が必要になると、社長室まで相談に来ます。Mina のスタジオを開けば、実行中のコマンドを追ったり、ファイルを開いたり、変更内容を自分の目で確かめたりできます。

## 最初の仕事を依頼する

> 音楽フェスのトップページにチケット販売開始までのカウントダウンを追加して。販売開始と同時にタイマーを「**チケットを購入**」ボタンに切り替えて、1 日券と週末通し券を選べるようにしてほしい。ゼロになる 1 秒前と 1 秒後の画面を見せて。

1. **プロジェクトを選ぶ。** ローカルフォルダを開き、設定でエージェントのアカウントを接続します。担当する社員を選び、プロジェクトへのアクセス権を付与して、参考資料を添付します。
2. **作業範囲を決める。** 秘書の Iris に計画を立ててもらい、担当者、目標、プロジェクトへのアクセス権を調整してから確定します。Mina のスタジオで直接依頼することもできます。
3. **進み具合を確認する。** あるアシスタントがタイマーを実装する間に、別のアシスタントが画面の切り替えを検証できます。表示がゼロのまま止まったら、Mina は元の担当者に問題を伝え、これまでのやり取りを踏まえて修正結果を確認できます。
4. **採用する変更を決める。** 報告を開き、リンク先のファイルや差分を確認します。スマートフォンでの確認が抜けていれば追加を依頼し、問題がなければ成果を受け入れます。Git パネルで、ステージ済みの変更からコミットするものを選びます。

[チケット販売ページのデモ](https://iipark.work/#work)では、購入ボタンが表示されない問題の発見から、修正と再確認、納品までを追えます。

| 秘書の Iris に依頼。 | 「今すぐ購入」が時間どおりに表示され、押すと券種が出ます。 |
| --- | --- |
| [![秘書の Iris に依頼。](../images/secretary.webp)](https://iipark.work/#work) | [![「今すぐ購入」が時間どおりに表示され、押すと券種が出ます。](../images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## チームと働く

### 採用、スキル、記憶

| | 職種 | 依頼例 |
| :---: | --- | --- |
| <img alt="" width="50" src="../images/crew/01.png"> | **フロントエンドエンジニア** | このデザインをもとに、スマホでも使いやすいWebページを作って。 |
| <img alt="" width="50" src="../images/crew/02.png"> | **プロダクトマネージャー** | 今週の要望に優先順位をつけて、次のバージョンに入れる機能をまとめて。 |
| <img alt="" width="50" src="../images/crew/03.png"> | **データアナリスト** | 直近2週間のデータを週ごとに比べて、離脱が一番多いステップを見つけて。 |
| <img alt="" width="50" src="../images/crew/04.png"> | **QAエンジニア** | 新規登録を試して、不具合の再現手順をまとめて。 |
| <img alt="" width="50" src="../images/crew/05.png"> | **ビジュアルデザイナー** | 新製品のアイコンを、雰囲気の違う3パターンで提案して。 |
| <img alt="" width="50" src="../images/crew/06.png"> | **編集者** | 今回のアップデート内容を、ユーザーにわかりやすいお知らせにして。 |
| <img alt="" width="50" src="../images/crew/07.png"> | **バックエンドエンジニア** | 注文一覧を日付で絞り込めるAPIを追加して。 |
| <img alt="" width="50" src="../images/crew/08.png"> | **UXリサーチャー** | インタビューの記録から、ユーザーの声が特に多かった課題を3つ挙げて。 |

必要な役割を自分の言葉で伝えるか、用意された職種から選びます。たとえば QA エンジニアを採用するときは、再現手順、影響のある画面、短い画面録画など、報告に含めてほしいものを指定します。社員が使うモデルと、アシスタントが標準で使うモデルは個別に選択できます。

スキルライブラリには、会社、社員、プロジェクト、エージェントツールの作業手順が集まります。ワークフローを取り込んだり、プロジェクトのスキルを社員に割り当てたり、特定のプロジェクトだけでスキルを無効にしたりできます。たとえば、リリース用のチェックリストはリポジトリで共有し、文章のトーンに関するガイドは編集担当者に持たせられます。

社員には、編集可能な業務指針と、仕事で学んだことを記録するノートがあります。納品物にフィードバックを送り、ノートに何が残ったかを確認しましょう。教訓を広く捉えすぎていたら変更を取り消せます。「ゼロになったときに購入ボタンを確認する」は今回のプロジェクトに固有の話です。「時刻が切り替わる境界を必ずテストする」なら、ほかのプロジェクトでも役立つでしょう。

### 会議の結論を仕事につなげる

プロダクトマネージャー、エンジニア、テスターを招待して、関連するプロジェクトと議題を追加します。音楽フェスなら、チケットを何回かに分けて販売するか、順番待ちを導入するかを話し合ってみましょう。参加者をメンションして意見を求め、議論を一時停止し、次の発言者を指定して再開した後、結論をまとめてもらえます。

決済システムが**毎分 200 人**まで処理できるなら、その結論から 2 つの仕事を切り出せます。1 人には決済画面への入場制限を、もう 1 人にはページを再読み込みしても順番が変わらないことの検証を任せます。提案された作業を編集し、承認したものだけを割り当ててください。

| 販売を数回に分ける？ それともオンラインで順番待ち？ | オンラインの順番待ちに決定。毎分200人ずつ案内します。 |
| --- | --- |
| [![販売を数回に分ける？ それともオンラインで順番待ち？](../images/meeting.webp)](https://iipark.work/#work) | [![オンラインの順番待ちに決定。毎分200人ずつ案内します。](../images/summary.webp)](https://iipark.work/#work) |

### スタジオ、意思決定、納品

- **キャンパス。** 名簿や部屋の一覧で行き先を探せます。地図からスタジオを開くほか、社長室で待っている社員を選ぶと、あなたの対応が必要な案件を直接開けます。
- **スタジオ。** タイムラインで進捗を追い、アシスタントが使ったツールや関連ファイルを確認します。質問には必要な情報を回答し、承認依頼にはその操作を許可するかどうかを回答します。
- **社長室。** 1 人の社員が複数の案件を同時に担当できます。案件ごとに質問に答えたり、修正を求めたり、納品物を受け入れたりできます。既読、受け入れ、アーカイブはそれぞれ独立した操作です。アーカイブした納品物は元に戻せます。

| 進み具合を見る | 確認完了。Minaが報告に来ます。 |
| --- | --- |
| [![進み具合を見る](../images/studio.webp)](https://iipark.work/#work) | [![確認完了。Minaが報告に来ます。](../images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## 自分だけのキャンパスをつくる

| [チームの着せ替え](https://iipark.work/#style) | [キャンパスの改装](https://iipark.work/#build) |
| --- | --- |
| [![スタジオで新しい衣装を試着](../images/style.webp)](https://iipark.work/#style) | [![宇宙ステーションの完成イメージ](../images/build.webp)](https://iipark.work/#build) |
| スタイリストに、Mina のために「月の魔女」と「宇宙ネコ」の 2 つの姿を考えてもらいましょう。両方を試着して気に入った方を保存し、オフィスを歩く様子を眺められます。前の姿に戻したり、自分のキャラクターのデザインを依頼したりすることもできます。 | 区画を選んで、どんな場所にしたいかを伝えます。スタジオを宇宙船に移し、通路でつなぎ、光るコアを置いてみましょう。現在の配置と提案を見比べ、修正を依頼してから反映できます。改装後に元に戻すこともできます。 |

| [天気と演出](https://iipark.work/#weather) | [仕事の合間のひととき](https://iipark.work/#life) |
| --- | --- |
| [![天気と演出](../images/weather.webp)](https://iipark.work/#weather) | [![仕事の合間のひととき](../images/life.webp)](https://iipark.work/#life) |
| 現地の天気をキャンパスに反映し、雨粒を光る星に変えてほしいとデザイナーに頼んでみましょう。金色と青の光が通路にどう映るかを確かめてから、演出を決められます。 | 仕事の仕上がりを待っていると、Mina から屋上で流星群を見ようと誘われるかもしれません。返事次第で好感度や信頼関係が変わり、返事をしないままだと好感度が下がることもあります。プロフィールを開くと、交わした約束や一緒に過ごした思い出を振り返れます。 |

| [ネオンのサーキットを走る](https://iipark.work/#venues) | [人狼ゲームを観戦する](https://iipark.work/#werewolf) |
| --- | --- |
| [![夜のキャンパスで繰り広げられるレース](../images/venue.webp)](https://iipark.work/#venues) | [![12 人が卓を囲む人狼ゲーム](../images/wolf-game.webp)](https://iipark.work/#werewolf) |
| デザイナーにサーキットの設計を依頼し、設置場所を承認したら、会場に入って自分で運転できます。 | 月明かりの下に小屋を建て、Iris の司会で 12 人の社員に人狼ゲームをしてもらいましょう。夜の行動を追い、昼の発言と投票先を見比べて、最後に全員の役職を確認できます。 |

## エージェントを接続する

| 対応ツール | 接続方法 |
| --- | --- |
| Codex、Antigravity | コマンドラインツール `codex`、`agy` にそれぞれ専用のアダプターで接続します。 |
| Claude Code、Hermes Agent、WorkBuddy Code、Qoder、Cursor、OpenCode、GitHub Copilot、Kimi Code、Kiro | Agent Client Protocol（ACP）経由で連携します。Claude Code には Claude Agent ACP を使用します。 |
| カスタム ACP エージェント | 設定で実行ファイルと引数を指定します。標準入力と標準出力を通じて ACP で通信できるエージェントが必要です。 |

使いたいツールを有効にし、案内に従ってサインインしてからモデルを選びます。利用できるモデル、ツール、利用枠はプロバイダーとアカウントによって異なります。実際の作業では、プロジェクトの情報がプロバイダーに送られたり、利用枠が消費されたり、コマンドの実行やローカルファイルの変更が行われたりすることがあります。対象のプロジェクトとアクセス権をよく確認してください。

<a id="source"></a>

## ソースから起動する

以下は macOS のシェルで実行するコマンドです。Git、**Node.js 22.12 以降**、npm、Xcode Command Line Tools を用意してください。位置情報用のネイティブモジュールをビルドするには、Node の実行ファイルがあるディレクトリから見て `../include/node` に Node のヘッダーファイルが必要です。

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

操作を試すには、いったんアプリを終了し、リポジトリのルートから次のコマンドを実行します。会社の画面にサンプルデータが読み込まれます。一時プロファイルを使うため、普段のワークスペースと分けて試せます。

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## 仕組み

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

**クリックから処理を追う。** React のレンダラーは、Electron の分離されたプリロード環境に設けたブリッジを介して [`window.iipark.company`][bridge] を呼び出します。[IPC ハンドラー][ipc]は非同期呼び出しの前後で、アクティブな `spaceKey` を確認します。[ランタイム][runtime]は会社の各サービス、プロジェクトの保存領域、エージェントのセッション、ローカルの Model Context Protocol（MCP）サーバーを結び付けます。

| API | 用途 |
| --- | --- |
| `snapshot(spaceKey)` | 社員名簿、配置、タスク、待ち行列、会議をまとめて読み込みます。 |
| `command(query)` | `meeting_pause` や `secretary_confirm` など、型付けされた `CompanyQuery` を送信します。 |
| `onEvent(callback)` | 変更を購読します。戻り値の関数を保持しておき、画面を閉じるときに呼び出して購読を解除します。 |
| `taskDetail(spaceKey, taskId)` | 目標、関連プロジェクト、タイムライン、作業項目、担当アシスタントを取得します。 |
| `robotTrace(spaceKey, taskId, robotId)` | 特定のアシスタントがそのタスクで行った作業を確認します。 |

以下のレンダラー側のコードは、画面で選択中の `spaceKey` と `taskId` を使い、そのタスクであなたの判断を待っている項目を一覧表示します。

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

[会社のイベント][types]にはスペースを識別するキーとシーケンス番号が含まれます。マップを非表示にしてアニメーションの描画を止めても、タスクや待ち行列のイベントはほかの画面に届きます。[CampusCanvas][canvas] は Canvas 2D で等角投影の風景を描き、`requestAnimationFrame` で次の描画を予約します。ポインターの座標から、選択された人物や部屋を特定するのもこのコンポーネントです。

### 依頼から成果の受け入れまで

1. [`office_item`][items] にタイトルと、社員が満たすべき完了条件 `done_means` を記録します。1 つのチャットで複数の作業項目を個別に追跡できます。
2. [`subagent_spawn`][mcp] は `item_id` を使って作業担当のアシスタントを項目に紐付けます。`subagent_wait` は関連するイベントが発生すると待機を解除します。アシスタントは `subagent_ask_parent` で不明点を確認し、`subagent_report_done` で成果を返せます。
3. アシスタントの報告は社員に戻され、社員が内容を確認します。未回答の質問や作業中のアシスタントがいると、納品できない場合があります。社員は `subagent_send` を使って元の担当者に作業の続きを依頼できます。
4. [作業項目][employee]の状態は `in_progress`、`waiting`、`needs_you`、`done`、`cancelled` のいずれかです。報告を提出すると `done` になります。社長が成果を受け入れた時刻とアーカイブした時刻は、別々に `acceptedAt` と `archivedAt` に記録されます。

### ワークスペースと Git

| アシスタントの作業モード | 変更の反映先 |
| --- | --- |
| `shared` | 選択した作業ディレクトリを使います。同じディレクトリを使うほかのプロセスからも変更が見えます。 |
| `worktree` | 並行作業用に独立した Git 作業ツリーを作成します。`base_branch` を省略して `copy_changes: false` を指定すると、ローカルの未コミットの変更を含めず、コミット済みの `HEAD` から開始できます。 |
| `existing` | 利用を許可されたディレクトリまたはリンク済みの作業ツリーを明示的に指定します。 |

[Git のレビュー画面][git]では、ステージ済みの変更、未ステージの変更、ブランチの差分を区別できます。選択した内容をコミットする前に、ブランチ、`HEAD`、選択したインデックスのエントリを確認します。一時的な Git インデックスを使うことで、選択したステージ済みの内容だけをコミットし、その後の編集は作業ツリーに残せます。

### ローカルデータ

プロファイルの保存先は既定で `~/.iipark-community` です。起動前に `IIPARK_COMMUNITY_DATA_DIR` を設定すると、別のディレクトリを使えます。個人ワークスペースは `workspaces/personal/` 以下に次の構成で保存されます。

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

[社員のノート][notes]では、業務指針を `soul.md` に、参考情報を `memory.md` に保存します。どちらのファイルもツールの実行権限を付与するものではありません。プロファイルは非公開で管理し、診断情報を共有するときは、認証情報、プロンプト、プロジェクトの内容を取り除いてください。

## 開発ガイド

`npm run build` は、[プロトコルの型とスキーマ][protocol]、[コネクター][connector]、デスクトップアプリの順にビルドします。デスクトップ側では TypeScript のメインプロセスをコンパイルし、esbuild でプリロードスクリプトをバンドルしてから、Vite で React の画面をビルドします。

| コマンド | 用途 |
| --- | --- |
| `npm run typecheck` | メインプロセス、プリロード、レンダラーを含む各ワークスペースの型をチェックします。 |
| `npm test` | Node のテストランナーと `tsx` でデスクトップアプリのテストを実行します。 |
| `npm run dev:renderer` | ポート 5175 で Vite を起動します。初回ビルドを済ませてから、別のターミナルで `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start` を実行します。 |
| `npm run package:macos` | アドホック署名付きのローカルプレビューを `build/local-preview/` に生成します。 |

**変更箇所の探し方。** 会社の操作を追加する場合は、[`CompanyCommand`][types] から[サービス層][service]の処理を追い、[レンダラーのストア][store]に接続します。エージェントを追加する場合は[プロバイダーの定義][providers]と [ACP 設定][acp]を確認します。言語対応を変更する場合は [`SUPPORTED_LOCALES`][locales] と[メッセージカタログ][messages]が出発点です。

## ライセンス

デスクトップアプリおよび本プロジェクト独自のコードには [AGPL-3.0-only][license] が適用されます。ただし、[protocol][protocol-license] と [connector][connector-license] には Apache-2.0 が適用されます。サードパーティーのライセンスについては、[ORCA][orca] と [agent-browser][agent-browser] の表記をご確認ください。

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
