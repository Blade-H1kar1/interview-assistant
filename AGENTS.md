# AGENTS.md

## 文档与约束入口

| 主题 | 位置 | 执行要求 |
| --- | --- | --- |
| 规格与任务单 | `.scratch/<feature>/` | 按 `docs/agents/issue-tracker.md` 维护；状态值取自 `docs/agents/triage-labels.md` |
| 领域术语 | `CONTEXT.md` | 命名与 UI 文案使用规范术语，禁用 `_Avoid_` 同义词 |
| 设计系统与文案 | `DESIGN.md` | 视觉 Token、组件规范与 UI 文案唯一事实源；改动 UI 前先核对 |
| 架构决策 | `docs/adr/` | 改动前先核对；冲突时显式指出，禁静默覆盖 |
| 技术栈清单 | `docs/tech-stack.md` | 新增依赖或基础能力前先查阅，禁另选或手写同类轮子 |

## 目录边界

| 目录 | 职责 | 依赖红线 |
| --- | --- | --- |
| `src/shared/` | 跨进程类型、IPC 契约、常量、纯工具 | 禁依赖主进程、渲染进程、Electron、DOM |
| `src/main/core/` | 会话编排、触发引擎、去重、SQLite/FTS5、Prompt、导出 | 禁 `import 'electron'`；外部依赖仅经 `ExternalPorts` 注入 |
| `src/main/adapters/` | Electron 宿主、腾讯/阿里百炼 ASR、OpenAI LLM、文档解析、声纹 | 实现 `ExternalPorts`，不承接核心业务状态 |
| `src/preload/` | 最小类型安全 IPC 桥接 | 禁暴露 Node/Electron 原始能力 |
| `src/renderer/src/components/ui/` | Radix UI + Tailwind 通用基础组件 | 禁依赖业务页面或业务状态 |

## 编码规则

- **先搜后写**：新建工具函数、通用组件或类型前，先检索 `src/shared/`、`src/renderer/src/components/ui/`、`src/main/core/`；已有实现缺参数时向后兼容扩展，禁在业务目录复制简化版。
- **UI 遵循设计系统**：所有视觉样式消费 `DESIGN.md` 与 `globals.css` 定义的语义化 Token 并优先复用 `src/renderer/src/components/ui/` 原语；业务组件禁止硬编码 hex/rgb 颜色或 Tailwind 原始色板类；深/浅双主题保持同等可读性，UI 文案遵循 `DESIGN.md` 微文案规范与 `CONTEXT.md` 术语。
- **控模块与分支**：对外暴露窄接口、内部吸收状态变更，禁拆仅做透传的封装；单函数或组件嵌套分支达 3 层、或需新增第 3 个布尔开关时，停止追加 `if/else`，先抽离策略或组合边界。
- **密钥不出主进程**：API Key 仅在主进程解密和使用；IPC 禁向渲染进程返回明文密钥，只返回已配置状态或脱敏掩码。
- **精准 Diff**：只改当前任务直接相关代码，禁顺手格式化、重命名或修改无关代码；清理本次新增的未使用导入与变量；发现历史遗留死代码仅汇报不删。

## 执行与验证

| 场景 | 动作 |
| --- | --- |
| 需求模糊、跨模块架构调整或复杂排错 | 按序使用技能：`/grill-with-docs` → `/to-spec` → `/tdd` 或 `/diagnosing-bugs` → `/code-review` |
| 规格明确且改动可逆 | 做合理假设直接推进，不中途打断提问 |
| 涉及删表、改公共契约或实质范围变更 | 暂停并向用户确认 |
| 每次代码改动后 | 运行 `typecheck`、相关 `vitest` 测试（涉及 UI 时同步运行 `npm run check:ui`）全部通过后再汇报完成 |
| 提交 Git 时 | 所有 `git commit` 提交信息统一使用中文描述（可保留 `feat`/`fix`/`chore` 等类型前缀），禁用英文 |
