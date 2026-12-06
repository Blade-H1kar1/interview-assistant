# 面试助手（Interview Assistant）— 本地实时 AI 面试辅助工具

[![Release](https://img.shields.io/github/v/release/Blade-H1kar1/interview-assistant?label=%E6%9C%80%E6%96%B0%E7%89%88%E6%9C%AC)](https://github.com/Blade-H1kar1/interview-assistant/releases/latest)
![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64-0078D6)
![Stack](https://img.shields.io/badge/Electron-React%20%2B%20TypeScript-47848F)

一款基于 Electron、完全运行在本地的开源 **Windows 实时 AI 面试助手 / 面试辅助工具**。支持实时语音转写与双路收音、声纹说话人分离、个人简历与知识库本地检索（RAG）、截屏问算法题与架构图、防录屏隐身悬浮窗，兼容 DeepSeek、通义千问、OpenAI 及本地 Ollama。

![主工作台界面](docs/images/workbench-light.png)

---

## 它能做什么

- **戴耳机还是外放，都能分清谁在说话**：电脑开会用**双路模式**，系统音频直接标为「面试官」、麦克风标为「我」；手机外放时切到**单麦模式**，配一份本地**声纹模板**就能靠声纹识别区分说话人。
- **结合你自己的简历和笔记来答**：支持导入 `.pdf` / `.md` 简历与**知识库**。4000 字以内整份直注，资料多了先在本地检索出最相关的段落，回答上方会顺手标出引用了哪份资料。
- **不止干等停顿才出题**：除了面试官说完停顿自动触发，还能把口头禅设成**触发词**（比如「我想想」「Let me think」），说到哪就抓紧邻的前文开答；也能随时 `Alt + Q` 手动快答，或直接打字、贴图提问。
- **算法题、架构图，截屏直接问**：按 `Alt + S`（或点「截屏提问」），软件会先自己闪避隐藏再截图，不会把提示窗截进画面里。
- **悬浮隐身 + 复盘导出**：`Alt + F` 一键切到置顶**悬浮模式**，切换过程不断流；默认对共享屏幕和外部截屏隐身（需要自己截图时点一下工具栏小眼睛即可）。面完的**转写片段**和**问答记录**都能留存续面，或一键导出 Markdown 丢进 Obsidian / Notion。

<p align="center">
  <img src="docs/images/floating-dark.png" alt="深色悬浮模式" width="520" />
</p>

---

## 快速上手

> 运行环境：Windows 10 / 11（64 位）

### 方式一：直接下载免安装版（推荐）

前往 [GitHub Releases](https://github.com/Blade-H1kar1/interview-assistant/releases/latest) 下载最新的 `Interview-Assistant-v*-win-x64-portable.zip`，解压后直接运行 `Interview Assistant.exe` 即可使用，无需安装 Node.js。

### 方式二：从源码运行或自行打包

> 需要 Node.js v20 / v22（推荐 v22）。

```bash
npm install
npm run dev
```

自行打免安装桌面版（输出在 `release/`）：

```bash
npm run package:win
```

### 第一次用，配好这三步就行

1. **填大模型和语音识别**：在「设置」里配好 OpenAI 兼容接口（DeepSeek、通义千问、OpenAI，或填 `http://127.0.0.1:11434/v1` 连本地 Ollama），语音识别支持**腾讯云实时语音识别**或**阿里云百炼 DashScope** 二选一。常考的技术专有名词可以填进「热词表」减少误识别。
2. **导入简历和资料**（可选）：把 `.pdf` / `.md` 简历和复习笔记丢进去，建**面试会话**时按需勾选挂载；以后修改资料也不会弄乱历史会话的复盘记录。
3. **手机外放的话，录个声纹**（可选）：到「设置 → 声纹模板」里下载约 27 MB 的本地模型（优先走国内镜像），读几秒提示语或导入一段自己的清晰录音即可。


---

## 常见问题

- **双路模式下听不到面试官声音？** 确认 Windows 默认音频输出设备和会议软件实际播放的是同一个设备，且系统音量没有静音——软件通过系统音频环回直接抓播放声音。
- **双路模式下能省点语音识别费用吗？** 可以。如果不需要记录「我」的发言，也没开启「触发词」触发，在工作台右侧关掉「转写我的发言」，客户端就不会建立麦克风那路的识别连接。
- **声纹模型下载太慢或超时？** 下载默认优先走 `hf-mirror.com` 镜像并在超时后自动回退；如果仍受网络限制，可自行下载 `3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx` 后在设置里点「导入模型」选择本地文件。
- **开发验证命令**：`npm run typecheck` · `npm run check:ui` · `npm test`。
