<p align="center">
  <img src="apps/desktop/assets/iipark-logo.png" alt="" width="96">
</p>

<h1 align="center">IIPark Community</h1>

<p align="center">
  在电脑上开一家自己的像素 AI 公司<br>
  <a href="https://iipark.work">官网</a> ·
  <a href="https://iipark.work/#work">观看工作演示</a> ·
  <a href="https://github.com/cnny/IIPark-Community/releases/latest">下载官方完整版</a> ·
  <a href="#从源码运行社区版">运行社区版</a>
</p>

你可以直接去工作室找一名 AI 员工交办任务，也可以让秘书安排人手。员工负责拆解任务、调度 AI 助手（Subagent）执行、检查成果。遇到需要你拍板的事，员工会来办公室找你。

## 试着把音乐节的开票页交给 Mina

> 给音乐节首页加一个开票倒计时。倒计时归零时，要原地显示「立即购票」按钮。点进去能选单日票或周末票。

1. **交办。** 选好本地项目，把这段话交给前端工程师 Mina。进她的工作室，可以看到每个助手在做什么。
2. **跟进。** 假如第一版倒计时归零后只剩一排零，Mina 可以让原来的助手补上按钮，再检查一次选票流程。
3. **验收。** Mina 来汇报时，你可以逐行看代码改动、打开交付文件，或者接着问「手机上也试过了吗？」。确认成果后，由你决定是否提交到 Git。

还没想好开票规则？可以先请秘书召集产品经理和工程师开会，讨论分批放票和线上排队各有什么代价。

## 选择版本

| | 社区版 | 官方完整版 |
| --- | --- | --- |
| 日常工作 | 招聘、秘书、会议、员工工作记忆、任务调度和汇报 | 同社区版 |
| 项目和工具 | 独立代理账号、工作区、技能、文件和 Git | 同社区版 |
| 像素园区 | 基础布局、人物动画，招聘和开会时自动分配房间 | 还可改造地形、建造场馆、设计装扮和培养人物关系 |
| 获取方式 | 从本仓库独立构建 | 从 [GitHub Releases](https://github.com/cnny/IIPark-Community/releases) 下载安装包 |

本仓库的源码构建出 **IIPark Community**。发布页的官方完整版包含额外的专有代码与资源。两版使用独立的数据目录，社区版不会自动导入完整版存档。

## 从源码运行社区版

以下命令适用于搭载 Apple 芯片的 Mac。准备好 Git、Node.js 22.12 或更高版本、npm 和 Xcode Command Line Tools。编译 macOS 定位模块还需要 Node.js 安装目录下的 `include/node` 头文件。社区版可以单独构建，无需 Rust、私有仓库或自建服务端。

```sh
git clone https://github.com/cnny/IIPark-Community.git
cd IIPark-Community
npm ci
npm run build
npm start
```

**先逛逛园区。** 无需登录 AI 账号就能浏览园区、招聘和编辑员工资料。想直接看看已有团队的工作状态，构建后可用 `IIPARK_MOCK=1 npm start` 加载演示数据。

**交办真实任务。** 在设置中接入自己的 AI 代理，例如 Codex、Claude Code 或 Antigravity，也可以添加支持 ACP 协议的自定义代理。按提示完成账号配置，选择项目并给员工分配技能。执行任务时，助手可以读写文件、运行命令，并消耗所连接账号的额度。

社区版默认把数据保存在 `~/.iipark-community`。可通过环境变量 `IIPARK_COMMUNITY_DATA_DIR` 指定其他目录，请与完整版的目录分开。

## 开发与打包

完成首次构建后，在仓库根目录运行以下命令。

| 命令 | 用途 |
| --- | --- |
| `npm run build` | 依次构建协议、连接器和桌面应用 |
| `npm run typecheck` | 检查各工作区的 TypeScript 类型 |
| `npm test` | 运行桌面端测试 |
| `npm run package:macos` | 在 `build/local-preview/` 下生成可独立运行的 `IIPark Community.app` |

本地 macOS 预览包使用临时签名，未经 Developer ID 签名和公证，不会自动更新为官方完整版。

- [协议](packages/protocol) 定义通信格式，[连接器](packages/connector) 对接 AI 代理。
- [主进程](apps/desktop/src/main) 负责任务调度与数据持久化，[共享模块](apps/desktop/src/shared) 定义数据和命令，[渲染进程](apps/desktop/src/renderer) 绘制园区与工作界面。
- 桌面端的 `edition*` 模块提供社区版默认实现。修改两版共用的功能时，请在调用这些模块的公共代码中修改。

## 许可证

社区桌面端及仓库内其余自有代码采用 [AGPL-3.0-only](LICENSE)，其中 [protocol](packages/protocol/LICENSE) 和 [connector](packages/connector/LICENSE) 两个包单独采用 Apache-2.0。第三方声明见 [ORCA](apps/desktop/ORCA-LICENSE) 和 [agent-browser](apps/desktop/AGENT-BROWSER-LICENSE)。

官方完整版独有的代码与资源不在本仓库的授权范围内。
