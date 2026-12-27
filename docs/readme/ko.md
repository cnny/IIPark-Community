<h1 align="center">IIPark</h1>

<p align="center">
  <a href="../../README.md">English</a> · <a href="zh-CN.md">简体中文</a> · <a href="zh-TW.md">繁體中文</a> · <a href="ja.md">日本語</a> · <strong>한국어</strong> · <a href="es.md">Español</a><br>
  <a href="fr.md">Français</a> · <a href="de.md">Deutsch</a> · <a href="pt-BR.md">Português (Brasil)</a> · <a href="it.md">Italiano</a> · <a href="ru.md">Русский</a> · <a href="ar.md">العربية</a>
</p>

<p align="center">
  내 컴퓨터 속 픽셀 아트 사무실에서 AI 팀을 이끌어 보세요.<br>
  <a href="https://iipark.work">공식 웹사이트</a> · <a href="https://github.com/cnny/IIPark-Community/releases/latest">다운로드</a> · <a href="https://iipark.work/#work">업무 진행 과정 보기</a>
</p>

<p align="center">
  <a href="https://iipark.work/#parks"><img width="32%" src="../images/park-1.webp" alt="캠퍼스 투어 1"> <img width="32%" src="../images/park-2.webp" alt="캠퍼스 투어 2"> <img width="32%" src="../images/park-3.webp" alt="캠퍼스 투어 3"></a>
</p>

<p align="center"><a href="#team">팀</a> · <a href="#campus">캠퍼스</a> · <a href="#source">소스</a> · <a href="#architecture">구조</a></p>

Mina에게 프로젝트를 맡기고 어떤 결과를 원하는지 알려 주세요. Mina는 일을 나누고 AI 어시스턴트에게 실행을 맡긴 뒤 결과물을 직접 검토합니다. 결정이 필요한 일이 생기면 대표실로 찾아옵니다. Mina의 작업실에 들어가면 어떤 명령을 실행하는지 살펴보고, 파일을 열어 보거나 코드 변경 사항을 직접 확인할 수 있습니다.

## 첫 업무 맡기기

> 음악 페스티벌 홈페이지에 예매 시작까지 남은 시간을 표시해 줘. 예매가 시작되면 타이머 대신 **예매하기** 버튼을 보여 주고, 관람객이 1일권이나 주말 이용권을 선택할 수 있게 해 줘. 카운트다운이 0이 되기 1초 전과 1초 후의 화면도 보여 줘.

1. **프로젝트를 선택합니다.** 로컬 폴더를 열고 설정에서 에이전트 계정을 연결한 다음 담당 직원을 선택합니다. 직원에게 프로젝트 접근 권한을 부여하고 참고할 파일을 첨부합니다.
2. **작업 범위를 정합니다.** 비서 Iris에게 계획을 제안해 달라고 요청합니다. 확정하기 전에 담당자와 목표, 프로젝트 접근 권한을 조정할 수 있습니다. Mina의 작업실에 직접 찾아가 일을 맡겨도 됩니다.
3. **진행 상황을 확인합니다.** 한 어시스턴트가 타이머를 구현하는 동안 다른 어시스턴트는 화면 전환을 확인할 수 있습니다. 카운트다운이 0에서 멈춘다면 Mina는 원래 담당했던 어시스턴트에게 문제를 전달하고 이전 대화를 바탕으로 수정 결과를 검토합니다.
4. **반영할 변경 사항을 결정합니다.** 보고서를 열고 링크를 따라 파일과 코드 차이를 확인합니다. 빠뜨린 모바일 화면을 추가로 확인해 달라고 요청하거나 결과물을 승인합니다. Git 패널에서 스테이징된 변경 사항 중 커밋할 항목을 선택합니다.

[예매 페이지 데모](https://iipark.work/#work)에서 구매 버튼이 나타나지 않는 문제를 발견하고, 수정 후 다시 확인해 결과물을 전달하는 과정까지 살펴보세요.

| 비서 Iris에게 요청하세요. | ‘바로 예매’가 제때 떠요. 누르면 티켓 종류가 보여요. |
| --- | --- |
| [![비서 Iris에게 요청하세요.](../images/secretary.webp)](https://iipark.work/#work) | [![‘바로 예매’가 제때 떠요. 누르면 티켓 종류가 보여요.](../images/tickets.webp)](https://iipark.work/#work) |

<a id="team"></a>

## 팀과 함께 일하기

### 채용, 스킬, 기억

| | 직무 | 업무 지시 예시 |
| :---: | --- | --- |
| <img alt="" width="50" src="../images/crew/01.png"> | **프론트엔드 개발자** | 이 시안을 바탕으로 휴대폰에서도 쓰기 편한 웹페이지를 만들어 줘. |
| <img alt="" width="50" src="../images/crew/02.png"> | **제품 매니저** | 이번 주 요청에 우선순위를 매기고 다음 버전에 넣을 기능을 정리해 줘. |
| <img alt="" width="50" src="../images/crew/03.png"> | **데이터 분석가** | 최근 2주간의 데이터를 주별로 비교해서 사용자가 가장 많이 이탈한 단계를 찾아 줘. |
| <img alt="" width="50" src="../images/crew/04.png"> | **QA 엔지니어** | 회원 가입을 해 보고 발견한 문제를 재현하는 방법을 단계별로 정리해 줘. |
| <img alt="" width="50" src="../images/crew/05.png"> | **시각 디자이너** | 신제품 아이콘을 서로 다른 스타일로 세 가지 디자인해 줘. |
| <img alt="" width="50" src="../images/crew/06.png"> | **콘텐츠 에디터** | 이번 업데이트 내용을 사용자가 이해하기 쉽게 공지로 써 줘. |
| <img alt="" width="50" src="../images/crew/07.png"> | **백엔드 개발자** | 주문 목록을 날짜별로 필터링할 수 있는 API를 추가해 줘. |
| <img alt="" width="50" src="../images/crew/08.png"> | **사용자 리서처** | 인터뷰 기록을 정리해서 사용자가 가장 자주 언급한 문제 세 가지를 찾아 줘. |

필요한 역할을 직접 설명하거나 미리 준비된 직무를 선택하세요. 예를 들어 QA 엔지니어를 채용할 때는 재현 단계, 영향을 받는 화면, 짧은 화면 녹화 등 보고서에 포함할 내용을 지정할 수 있습니다. 직원이 사용할 모델과 어시스턴트가 기본으로 사용할 모델은 따로 선택할 수 있습니다.

스킬 라이브러리에는 회사, 직원, 프로젝트, 에이전트 도구의 작업 지침이 모입니다. 워크플로를 가져오거나 프로젝트의 스킬을 직원에게 연결하고, 특정 프로젝트에서만 스킬을 끌 수도 있습니다. 예를 들어 릴리스 체크리스트는 저장소에 포함해 팀이 공유하고, 문체 가이드는 편집자만 사용하도록 설정할 수 있습니다.

직원에게는 편집할 수 있는 업무 지침과 일하면서 배운 내용을 기록하는 별도의 노트가 있습니다. 결과물에 피드백을 남긴 뒤 직원이 무엇을 기록했는지 확인하세요. 배운 내용을 지나치게 일반화했다면 변경 사항을 되돌릴 수 있습니다. “카운트다운이 0이 될 때 예매 버튼을 확인한다”는 이 프로젝트에 해당하지만, “시간에 따라 동작이 바뀌면 항상 경계 시점을 테스트한다”는 다른 프로젝트에도 도움이 될 수 있습니다.

### 회의 결론을 실제 업무로 연결하기

제품 매니저, 엔지니어, 테스터를 초대하고 관련 프로젝트와 안건을 추가하세요. 음악 페스티벌이라면 입장권을 여러 차례에 나눠 판매할지, 대기열을 도입할지 논의할 수 있습니다. 참가자를 멘션해 의견을 듣거나, 회의를 일시 정지한 뒤 다음 발언자를 지정해 재개하고, 마지막으로 결론을 정리해 달라고 요청할 수 있습니다.

결제 시스템이 **분당 200명**을 처리할 수 있다면 이 결론을 두 가지 업무로 나눠 보세요. 한 직원에게는 결제 페이지에 진입하는 인원을 제한하는 일을, 다른 직원에게는 새로고침을 해도 대기 순서가 유지되는지 확인하는 일을 맡깁니다. 제안된 후속 작업을 편집한 뒤 승인한 항목만 배정하세요.

| 표를 나눠서 풀까요, 온라인 대기열을 쓸까요? | 온라인 대기열에서 분당 200명씩 입장시키기로 했어요. |
| --- | --- |
| [![표를 나눠서 풀까요, 온라인 대기열을 쓸까요?](../images/meeting.webp)](https://iipark.work/#work) | [![온라인 대기열에서 분당 200명씩 입장시키기로 했어요.](../images/summary.webp)](https://iipark.work/#work) |

### 작업실, 의사 결정, 결과물 검토

- **캠퍼스.** 목록에서 직원과 방을 찾을 수 있습니다. 지도에서 작업실을 열거나 대표실 앞에서 기다리는 직원을 선택하면 직접 처리해야 할 항목이 바로 열립니다.
- **작업실.** 타임라인을 따라 어시스턴트의 도구 사용 내역과 관련 파일을 확인합니다. 질문에는 필요한 정보를 제공하고, 승인 요청에는 특정 작업의 실행을 허용할지 답합니다.
- **대표실.** 직원 한 명이 여러 업무를 동시에 맡을 수 있습니다. 해당 항목의 질문에 답하거나 수정을 요청하고 보고서를 승인하세요. 열람, 결과물 승인, 보관은 각각 별개의 작업입니다. 보관한 결과물은 다시 꺼낼 수 있습니다.

| 진행 상황 보기 | 확인을 마친 Mina가 먼저 보고하러 와요. |
| --- | --- |
| [![진행 상황 보기](../images/studio.webp)](https://iipark.work/#work) | [![확인을 마친 Mina가 먼저 보고하러 와요.](../images/delivery.webp)](https://iipark.work/#work) |

<a id="campus"></a>

## 나만의 캠퍼스 꾸미기

| [팀 스타일 바꾸기](https://iipark.work/#style) | [캠퍼스 다시 설계하기](https://iipark.work/#build) |
| --- | --- |
| [![작업실에서 새 스타일을 입어 보는 모습](../images/style.webp)](https://iipark.work/#style) | [![우주 정거장 설계 미리 보기](../images/build.webp)](https://iipark.work/#build) |
| 스타일리스트에게 Mina를 위해 달의 마녀와 우주 고양이 두 가지 스타일을 만들어 달라고 해 보세요. 하나씩 입혀 본 뒤 마음에 드는 모습을 저장하고 사무실을 걸어 다니는 모습도 확인하세요. 이전 모습으로 돌아가거나 자신의 캐릭터를 새로 디자인해 달라고 요청할 수도 있습니다. | 구역을 선택하고 원하는 공간을 설명해 보세요. 작업실을 우주선으로 옮기고 통로로 연결한 다음 빛나는 코어를 추가할 수 있습니다. 제안된 설계를 지금의 배치와 비교하고 수정을 요청한 뒤 적용하세요. 공사가 끝난 뒤에도 이전 상태로 되돌릴 수 있습니다. |

| [날씨와 분위기](https://iipark.work/#weather) | [업무 사이의 일상](https://iipark.work/#life) |
| --- | --- |
| [![날씨와 분위기](../images/weather.webp)](https://iipark.work/#weather) | [![업무 사이의 일상](../images/life.webp)](https://iipark.work/#life) |
| 캠퍼스에 지역 날씨를 반영한 다음, 디자이너에게 빗방울을 빛나는 별처럼 바꿔 달라고 해 보세요. 금빛과 푸른빛이 산책로에 어떻게 비치는지 확인한 뒤 효과를 결정하세요. | 업무 결과를 기다리는 동안 Mina가 옥상에서 함께 유성우를 보자고 할지도 모릅니다. 어떻게 답하느냐에 따라 호감도와 신뢰가 달라지며, 초대를 무시하면 호감도가 낮아질 수 있습니다. 프로필을 열면 서로 나눈 약속과 함께한 추억을 다시 볼 수 있습니다. |

| [네온 서킷에서 달리기](https://iipark.work/#venues) | [늑대인간 게임 관전하기](https://iipark.work/#werewolf) |
| --- | --- |
| [![캠퍼스 서킷에서 펼쳐지는 야간 레이스](../images/venue.webp)](https://iipark.work/#venues) | [![테이블에 둘러앉은 참가자 12명](../images/wolf-game.webp)](https://iipark.work/#werewolf) |
| 디자이너에게 레이싱 트랙을 요청하세요. 설치할 위치를 승인하고 경기장에 들어가 직접 운전할 수 있습니다. | 달빛이 비치는 오두막을 짓고 Iris에게 직원 12명이 참여하는 게임의 진행을 맡겨 보세요. 밤에 누가 어떤 행동을 했는지 살펴보고, 낮의 발언과 투표 결과를 비교한 뒤 마지막에 모두의 정체를 확인하세요. |

## 에이전트 연결하기

| 지원 도구 | 연결 방식 |
| --- | --- |
| Codex, Antigravity | 각각 `codex`와 `agy` 명령줄 도구에 전용 어댑터로 연결합니다. |
| Claude Code, Hermes Agent, WorkBuddy Code, Qoder, Cursor, OpenCode, GitHub Copilot, Kimi Code, Kiro | Agent Client Protocol(ACP)을 통해 연동합니다. Claude Code는 Claude Agent ACP를 사용합니다. |
| 사용자 지정 ACP 에이전트 | 설정에서 실행 파일과 인수를 지정합니다. 표준 입력과 표준 출력을 통해 ACP로 통신할 수 있는 에이전트를 사용하세요. |

원하는 도구를 활성화하고 안내에 따라 로그인한 다음 사용할 모델을 선택하세요. 이용 가능한 모델과 도구, 사용 한도는 서비스 제공업체와 계정에 따라 다릅니다. 실제 업무를 수행하면 프로젝트 관련 정보가 제공업체에 전송되고 계정의 사용 한도가 차감될 수 있습니다. 에이전트가 명령을 실행하고 로컬 파일을 변경할 수도 있으므로 프로젝트와 접근 권한을 신중하게 선택하세요.

<a id="source"></a>

## 소스에서 실행하기

다음 명령은 macOS 셸을 기준으로 합니다. Git, **Node.js 22.12 이상**, npm, Xcode Command Line Tools를 설치하세요. 네이티브 위치 정보 모듈을 빌드하려면 Node 실행 파일이 있는 디렉터리를 기준으로 `../include/node` 경로에 Node 헤더 파일이 있어야 합니다.

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

먼저 둘러보고 싶다면 앱을 종료한 뒤 저장소 루트 디렉터리에서 다음 명령을 실행하세요. 회사 화면에 예시 데이터가 표시됩니다. 임시 프로필을 사용하므로 평소 쓰던 작업 공간과 분리해서 체험할 수 있습니다.

```sh
IIPARK_COMMUNITY_DATA_DIR="$(mktemp -d)" IIPARK_MOCK=1 npm start
```

<a id="architecture"></a>

## 동작 원리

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

**클릭 한 번이 처리되는 과정을 따라가 봅시다.** React 렌더러는 Electron의 격리된 프리로드 브리지를 통해 [`window.iipark.company`][bridge]를 호출합니다. [IPC 핸들러][ipc]는 비동기 호출 전후에 현재 활성화된 `spaceKey`를 확인합니다. [런타임][runtime]은 회사 서비스, 프로젝트 저장소, 에이전트 세션, 로컬 Model Context Protocol(MCP) 서버를 연결합니다.

| API | 용도 |
| --- | --- |
| `snapshot(spaceKey)` | 직원 명단, 캠퍼스 배치, 업무, 대기열, 회의를 한 번에 불러옵니다. |
| `command(query)` | `meeting_pause`나 `secretary_confirm`처럼 타입이 정의된 `CompanyQuery`를 전달합니다. |
| `onEvent(callback)` | 변경 사항을 구독합니다. 반환된 함수를 보관했다가 화면을 닫을 때 호출해 구독을 해제합니다. |
| `taskDetail(spaceKey, taskId)` | 목표, 연결된 프로젝트, 타임라인, 업무 항목, 담당 어시스턴트를 조회합니다. |
| `robotTrace(spaceKey, taskId, robotId)` | 해당 업무에서 특정 어시스턴트가 수행한 작업을 살펴봅니다. |

다음 렌더러 코드는 현재 화면에서 활성화된 `spaceKey`와 `taskId`를 받아 선택한 업무에서 사용자의 결정을 기다리는 항목을 표시합니다.

```ts
const { company } = window.iipark
const detail = await company.taskDetail(spaceKey, taskId)
const pending = detail.workItems?.filter(item => item.status === 'needs_you') ?? []
console.table(pending.map(({ title, doneMeans }) => ({ title, doneMeans })))
```

[회사 이벤트][types]에는 공간 식별 키와 일련번호가 포함됩니다. 지도가 보이지 않을 때는 애니메이션 렌더링을 멈출 수 있습니다. 이때도 나머지 화면에는 업무와 대기열 이벤트가 계속 전달됩니다. [CampusCanvas][canvas]는 Canvas 2D로 등각 투영 장면을 그리고 `requestAnimationFrame`으로 다음 프레임을 예약합니다. 포인터 좌표를 이용해 사용자가 선택한 인물이나 방도 찾아냅니다.

### 업무 요청부터 결과물 승인까지

1. [`office_item`][items]에 제목과 직원이 충족해야 하는 완료 조건인 `done_means`를 기록합니다. 하나의 채팅에서 여러 항목을 독립적으로 추적할 수 있습니다.
2. [`subagent_spawn`][mcp]은 `item_id`를 통해 작업을 수행할 어시스턴트를 업무 항목에 연결합니다. 관련 이벤트가 발생하면 `subagent_wait`의 대기가 해제됩니다. 어시스턴트는 `subagent_ask_parent`로 모호한 내용을 질문하거나 `subagent_report_done`으로 결과를 반환할 수 있습니다.
3. 어시스턴트의 보고서는 담당 직원에게 전달되어 검토를 거칩니다. 답변을 기다리는 질문이 있거나 어시스턴트가 여전히 작업 중이면 결과물 제출이 제한될 수 있습니다. 직원은 `subagent_send`로 원래 담당자에게 후속 작업을 맡길 수 있습니다.
4. [업무 항목][employee]의 상태는 `in_progress`, `waiting`, `needs_you`, `done`, `cancelled` 중 하나입니다. 보고서를 제출하면 `done`이 됩니다. 대표가 결과물을 승인한 시점은 `acceptedAt`, 보관한 시점은 `archivedAt`에 따로 기록됩니다.

### 작업 공간과 Git

| 어시스턴트 작업 모드 | 변경 사항이 반영되는 위치 |
| --- | --- |
| `shared` | 선택한 작업 디렉터리를 사용합니다. 같은 디렉터리를 사용하는 다른 프로세스에도 변경 사항이 보입니다. |
| `worktree` | 병렬 편집을 위해 별도의 Git 작업 트리를 만듭니다. `base_branch`를 생략하고 `copy_changes: false`로 설정하면 커밋하지 않은 로컬 변경 사항을 가져오지 않고 `HEAD`에 기록된 상태에서 시작합니다. |
| `existing` | 명시적으로 선택한 디렉터리 또는 연결된 작업 트리를 사용합니다. 해당 위치에 대한 접근 권한이 필요합니다. |

[Git 검토 화면][git]은 스테이징된 변경 사항, 스테이징되지 않은 변경 사항, 브랜치 간 차이를 구분합니다. 선택한 항목을 커밋하기 전에 브랜치와 `HEAD`, 선택한 인덱스 항목을 확인합니다. 임시 Git 인덱스를 사용해 선택한 스테이징 내용만 커밋하고, 그 뒤에 편집한 내용은 작업 트리에 남겨 둡니다.

### 로컬 데이터

기본 프로필 경로는 `~/.iipark-community`입니다. 다른 디렉터리를 사용하려면 앱을 시작하기 전에 `IIPARK_COMMUNITY_DATA_DIR`를 설정하세요. 개인 작업 공간은 `workspaces/personal/` 아래에 다음과 같은 구조로 저장됩니다.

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

[직원 노트][notes]는 업무 지침을 `soul.md`에, 참고용 메모를 `memory.md`에 저장합니다. 두 파일 모두 도구 실행 권한을 부여하지 않습니다. 프로필은 비공개로 관리하고, 진단 정보를 공유할 때는 인증 정보, 프롬프트, 프로젝트 내용을 먼저 제거하세요.

## 개발 가이드

`npm run build`는 [프로토콜 타입과 스키마][protocol], [커넥터][connector], 데스크톱 앱을 차례로 빌드합니다. 데스크톱 앱 빌드 과정에서는 TypeScript로 작성한 메인 프로세스를 컴파일하고, esbuild로 프리로드 스크립트를 번들링한 다음 Vite로 React 인터페이스를 빌드합니다.

| 명령 | 용도 |
| --- | --- |
| `npm run typecheck` | 메인 프로세스, 프리로드, 렌더러를 포함한 각 워크스페이스의 타입을 검사합니다. |
| `npm test` | Node 테스트 러너와 `tsx`를 사용해 데스크톱 앱 테스트를 실행합니다. |
| `npm run dev:renderer` | 5175 포트에서 Vite를 시작합니다. 최초 빌드를 마친 뒤 별도의 터미널에서 `IIPARK_DEV_SERVER_URL=http://localhost:5175 npm start`를 실행합니다. |
| `npm run package:macos` | `build/local-preview/`에 임시 서명(ad hoc)을 적용한 로컬 미리 보기용 앱을 생성합니다. |

**코드 수정은 어디서 시작할까요?** 회사에 새 동작을 추가하려면 [`CompanyCommand`][types]에서 시작해 [서비스 계층][service]의 처리를 따라간 다음 [렌더러 스토어][store]에 연결하세요. 에이전트를 연동할 때는 [제공업체 정의][providers]와 [ACP 설정][acp]을 확인하세요. 언어 지원을 수정할 때는 [`SUPPORTED_LOCALES`][locales]와 [메시지 카탈로그][messages]부터 살펴보세요.

## 라이선스

데스크톱 애플리케이션과 프로젝트에서 자체 작성한 나머지 코드에는 [AGPL-3.0-only][license]가 적용됩니다. 단, [protocol][protocol-license]과 [connector][connector-license]에는 Apache-2.0이 적용됩니다. 서드 파티 라이선스 고지는 [ORCA][orca]와 [agent-browser][agent-browser]에서 확인하세요.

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
