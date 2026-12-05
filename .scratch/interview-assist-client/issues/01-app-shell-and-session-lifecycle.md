# 01 — 工程脚手架与可运行桌面壳（面试会话管理与浅/暗主题）

**What to build:** 搭建 Windows 本地 Electron 桌面客户端与工程测试基线，交付首个无需账号登录即可运行的端到端垂直闭环：用户打开清爽浅色阅读器风格的桌面客户端（支持一键切换冷静暗色主题），通过极简 4 入口侧栏（面试、简历、知识库、设置）进入面试列表，可以零配置秒开或填写可选岗位上下文来创建面试会话，进入实时双栏工作台骨架，并随时结束面试切回复盘态、继续面试续面或删除会话，全部数据持久化到本地 SQLite。

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

- [x] 客户端基于既定技术栈（Electron、electron-vite、React、Tailwind CSS、Radix UI、zustand、SQLite、Vitest）可在 Windows 本地正常启动运行，无账号登录、无商业化/点数及翻译模块
- [x] 应用核心层不直接依赖 Electron，所有桌面宿主与密钥安全存储能力均经统一外部端口接缝注入，且本地 SQLite 与可注入时钟可直接用于核心集成测试
- [x] 左侧 4 入口导航与顶部/底部状态框架采用原创清爽浅色阅读器主题，可在设置中一键切换冷静暗色主题并持久化保存
- [x] 支持零配置直接创建面试会话，也支持填写可选岗位上下文（标题、公司、职位、JD、技术栈/编程语言）创建与编辑面试会话
- [x] 支持在面试会话列表查看历史场次、进入双栏工作台骨架、点击「结束面试」转入复盘态、点击「继续面试」恢复进行态，以及删除会话，重启客户端后数据完整保留
- [x] 类型检查与通过外部端口接缝驱动的应用核心集成测试全部通过

## Comments

- **2026-12-05**：已完成 Ticket 01 工程脚手架、`ExternalPorts` 外部端口接缝、基于 SQLite（`better-sqlite3` 优先 + Node 22 `node:sqlite` 回退）的 `ApplicationCore` 垂直 TDD 实现、Electron 宿主适配器与安全 Preload IPC 桥、以及浅/暗双主题桌面壳与面试会话双栏工作台骨架；通过 `npm run typecheck`、`npm test`（5/5）、`npm run build`、Windows Electron 启动冒烟以及 Standards / Spec 双轴代码审查。
