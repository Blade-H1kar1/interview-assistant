# 技术栈选型清单

新增依赖、UI 原语、文档解析或协议客户端前查阅本表，优先复用已选定成熟库，禁止从零手写同类能力。

| 领域 | 选定方案 | 约束说明 |
| --- | --- | --- |
| 桌面框架与构建 | Electron + `electron-vite` + `electron-builder` + TypeScript | 目标平台仅 Windows |
| UI 与状态 | React + Tailwind CSS + Radix UI（`shadcn/ui` 风格，含 `@radix-ui/react-tooltip`）+ `@fontsource-variable/inter` + `lucide-react` + `zustand` | 弹窗、开关、滑块、下拉、Tooltip 等交互复用 Radix 原语；拉丁/数字字体内置 Inter Variable，中文回退 `Microsoft YaHei UI` |
| Markdown 渲染 | `react-markdown` + `remark-gfm` + `rehype-highlight`（`highlight.js`） | 流式输出代码与表格 |
| 存储与检索 | `better-sqlite3`（内置 FTS5/BM25）+ Electron `safeStorage` | 仅当原生预编译失败时回退 Node 22 内置 `node:sqlite` |
| 文档解析 | `pdf-parse`（PDF）+ 原生 UTF-8 读取 Markdown（`.md`） | 不接入 DOCX 解析库 |
| 实时语音与大模型 | `ws`（腾讯云实时语音识别、阿里云百炼 DashScope 实时语音识别）+ 官方 `openai` SDK | 不接入科大讯飞与阿里云传统 NLS |
| 手机扫码收音 | Node 内置 `https` + `ws` + `selfsigned` + `qrcode` | 纯局域网自签名 HTTPS/WSS 手机麦克风收音，免外网依赖 |
| 校验与测试 | `zod` + `vitest` | 通过 `src/main/core/` + `ExternalPorts` 接缝测外部行为 |
| 额外任务（最后执行） | `sherpa-onnx-node` + `3D-Speaker CAM++` 16kHz ONNX 模型 | 单麦本地声纹比对，在核心版验收后实施 |
