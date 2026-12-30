# Interview Assistant（面试助手）

[![Release](https://img.shields.io/github/v/release/Blade-H1kar1/interview-assistant?style=flat-square&label=Release&color=5E6AD2)](https://github.com/Blade-H1kar1/interview-assistant/releases/latest)
![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011%20x64-1B1C1F?style=flat-square)
![Stack](https://img.shields.io/badge/Electron%2035-React%2019%20%C2%B7%20TypeScript-5F6168?style=flat-square)

运行在 Windows 本地的实时面试辅助桌面端。通过实时语音转写与大模型结合，结合你导入的简历和知识库生成答题要点，并完整保留转写片段与问答记录供事后复盘。

![主工作台](docs/images/workbench-light.png)

---

## 适用场景

| 场景 | 对应能力 |
| --- | --- |
| 电脑会议（耳机或外放） | **双路模式**分别采集系统音频与麦克风，自动区分「面试官」与「我」，内置外放回声防重 |
| 手机外放面试 | **单麦模式**配合本地**声纹模板**，离线辨别说话人归属 |
| 电脑无外接麦或收音偏远 | 工具栏开启「手机麦」扫码，同一局域网下将手机作为无线麦克风 |
| 围绕真实经历作答 | 关联 `.pdf` / `.md` **简历**与**知识库**，本地检索相关段落并在回答顶部标注引用来源 |
| 考算法题或架构图 | 按 `Alt + S` 先隐藏窗口再截屏提问，或直接在输入区 `Ctrl + V` 贴图追问 |
| 共享屏幕 | 按 `Alt + F` 切至置顶**悬浮模式**，默认在共享屏幕与外部截屏中不可见 |
| 面试复盘 | 保留完整**转写片段**与**问答记录**，支持历史**面试会话**续面，导出结构化 Markdown |

---

## 核心功能

### 采集模式与收音

- **双路模式**：适合腾讯会议、飞书、Zoom 等桌面会议软件。不需要记录自己发言时，可在工作台关闭「转写我的发言」以节省识别费用。
- **单麦模式 + 本地声纹模板**：下载约 27 MB 的本地声纹模型后，录制或导入几秒自己的语音即可离线区分说话人，支持多模板切换。
- **局域网手机收音**：点击「手机麦」用手机扫码即可接入，无需经过外网服务器，支持双路 / 单麦切换、音频自检与声纹录制。

<p align="center">
  <img src="docs/images/phone-mic-dialog.png" alt="局域网手机收音" width="660" />
</p>

### 简历、知识库与热词

- 导入 `.pdf` / `.md` 或手动编写**知识文档**，新建**面试会话**时按需勾选**简历**与**知识库**。核心文档可设为「常驻」每次直注，其余文档按相关性本地检索，修改资料不影响历史会话记录。
- 支持从简历、知识库或当前会话中提取专有名词到「热词表」，降低技术术语的语音识别错误率。

![知识库管理](docs/images/knowledge-base.png)

### 触发策略、回答与悬浮模式

- **触发策略**：支持停顿自动触发（0 ~ 1 秒可调）、自定义口语**触发词**（如「我想想」「Let me think」）、`Alt + Q` 手动快答、截屏与打字追问。
- **实时作答**：语音识别支持腾讯云与阿里云百炼 DashScope 二选一，提供音频自检、断线重连与三档 AI 转写精修；回答分为「精简要点」与「详细展开」，支持极速 / 标准两档风格，连续追问时自动打断旧输出。
- **[OpenAI Fast Mode](https://developers.openai.com/api/docs/guides/fast-mode)** 默认关闭。主模型配置为 OpenAI 官方 API（`https://api.openai.com/v1`）时，可在「答题设置」里为文字和语音问答单独开启。加速可能增加费用，关闭时沿用项目默认档位。截图和后台任务不请求加速。
- **悬浮模式**：`Alt + F` 随时与主窗口互切且不断流，支持透明度调节、`Alt + T` 鼠标穿透与 `Alt + ← / →` 翻看历史问答。需要自行截屏时可点击工具栏图标临时关闭共享屏幕隐身。
- **复盘与导出**：支持手动修正说话人、删除杂音片段、重开历史会话续面，以及一键导出 Markdown（可选附带完整转写）。

<p align="center">
  <img src="docs/images/floating-dark.png" alt="深色悬浮模式" width="520" />
</p>

---

## 快速开始

> 运行环境：Windows 10 / 11（64 位）。需要从源码构建请跳至[架构与开发](#架构与开发)。

1. **下载运行**：前往 [GitHub Releases](https://github.com/Blade-H1kar1/interview-assistant/releases/latest) 下载最新的 `Interview-Assistant-v*-win-x64-portable.zip`，解压后运行 `Interview Assistant.exe`。
2. **配置接口**：在「设置」中填写 OpenAI 兼容大模型（DeepSeek、通义千问、OpenAI，或 `http://127.0.0.1:11434/v1` 连接本地 Ollama），并在腾讯云或阿里云百炼 DashScope 中任选其一配置语音识别。
3. **准备资料与收音（可选）**：导入简历与知识库并提取热词；电脑开会直接使用双路模式，手机外放可在「设置 → 声纹模板」中下载本地模型并录入声纹。

### 全局快捷键

| 快捷键 | 说明 |
| --- | --- |
| `Alt + Q` | 手动快答（针对最新转写立即生成回答） |
| `Alt + F` | 切换主窗口与**悬浮模式** |
| `Alt + S` | 隐藏窗口并截屏提问 |
| `Alt + ← / →` | 在**悬浮模式**中切换上一题 / 下一题 |
| `Alt + T` | 开启或关闭**悬浮模式**鼠标穿透 |

---

## 常见问题

- **双路模式下听不到面试官声音**：检查 Windows 默认播放设备是否与会议软件输出设备一致且未静音；可通过工作台右上角「音频自检」确认两路电平是否正常。
- **双路模式下如何节省语音识别费用**：无需记录「我」的发言且未开启**触发词**时，在工作台关闭「转写我的发言」，客户端将不再建立麦克风识别连接。
- **声纹模型下载缓慢或超时**：默认优先从 `hf-mirror.com` 下载并在超时后自动回退；若网络受限，可手动下载 `3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx`，在「设置 → 声纹模板」中导入本地文件。
- **手机扫码时浏览器提示证书风险**：手机收音使用本机局域网自签名 HTTPS 证书，不经过外部服务器，首次访问选择「继续访问」即可，收藏书签后下次免扫码。

---

## 架构与开发

### 数据流

```mermaid
flowchart LR
  subgraph Input["音频与多模态输入"]
    SYS["系统音频环回"]
    MIC["本地麦克风"]
    PHONE["手机收音 (LAN HTTPS/WSS)"]
    SHOT["隐藏截屏 / 贴图"]
  end

  subgraph AudioPipeline["实时转写与说话人链路"]
    ASR["双路 / 单麦 WebSocket ASR<br/>(腾讯 / 阿里云百炼)"]
    DEDUP["回声延迟对齐 & 外放防重"]
    VP["本地声纹识别<br/>(3D-Speaker CAM++ ONNX)"]
    POLISH["三档 AI 转写精修"]
  end

  subgraph Brain["本地编排与问答核心"]
    TRIGGER["触发引擎 & 开口让路状态机"]
    RAG["SQLite FTS5 / BM25 检索"]
    PROMPT["分层缓存 Prompt 构建"]
    LLM["OpenAI 兼容流式 LLM"]
  end

  subgraph UI["Electron 桌面端"]
    MAIN["主工作台 (React + Zustand)"]
    FLOAT["原生圆角隐身悬浮窗"]
  end

  SYS --> ASR
  MIC --> ASR
  PHONE --> ASR
  ASR --> DEDUP --> VP --> POLISH --> TRIGGER
  TRIGGER --> RAG --> PROMPT --> LLM
  SHOT --> PROMPT
  LLM --> MAIN
  LLM --> FLOAT
```

### 技术栈

| 模块 | 选型 |
| --- | --- |
| 桌面框架与构建 | Electron 35 · `electron-vite` · `electron-builder` · TypeScript |
| 界面与状态 | React 19 · Tailwind CSS v4 · Radix UI · Zustand · `react-markdown` + `highlight.js` |
| 本地存储与检索 | `better-sqlite3`（FTS5 / BM25）· Electron `safeStorage` |
| 语音识别与声纹 | `ws`（腾讯云 / 阿里云百炼实时 ASR）· `sherpa-onnx-node` + `3D-Speaker CAM++` 16 kHz ONNX |
| 大模型与文档解析 | `openai` SDK · `pdf-parse` |
| 局域网手机收音 | Node `https` + `ws` + `selfsigned` + `qrcode` |

<details>
<summary>关键实现说明</summary>

- **本地检索与离线声纹**：知识库基于 SQLite FTS5 / BM25 完成毫秒级段落检索与去重，无需额外向量数据库；单麦声纹通过 `sherpa-onnx-node` 运行本地 16 kHz CAM++ 模型，结合前端滤波、多窗去噪录入与锚定双聚类区分说话人。
- **低首字延迟**：回答链路采用首字零前缀流式协议与提示词分层前缀缓存；面试官连续追问时直接中断旧流并覆写新问题。
- **防串音与防误触发**：双路外放场景通过回声延迟对齐与文本 / 声学门控过滤串音；单双麦均内置开口让路状态机，避免自己开口接话时打断正在生成的问答。
- **连接保活与窗口宿主**：ASR 连接具备静音保活与指数退避重连；Windows 悬浮窗通过原生窗口属性同时支持圆角外观、Content Protection 防捕获与高度自适应。
- **局域网手机收音**：主进程启动本地自签名 HTTPS / WSS 服务并生成二维码，绕开移动浏览器非 HTTPS 禁止调用麦克风的限制。

</details>

### 本地开发与验证

需要 Node.js v20 / v22（推荐 v22）。

```bash
# 安装依赖并启动开发模式
npm install
npm run dev

# 打包 Windows 免安装版（输出至 release/）
npm run package:win

# 类型检查、UI Token 规范校验与单元测试
npm run typecheck
npm run check:ui
npm test
```

---

> 本项目仅供个人面试复盘、模拟练习与技术研究使用，请遵守相关面试规范与法律法规。
