# 采用 Electron 构建 Windows 本地桌面客户端

本工具面向个人在 Windows 本机进行线上视频面试时的实时辅助。我们选择 Electron（React + TypeScript + Node.js）构建独立桌面客户端，而非本地 Web 应用、Tauri 或 Python 桌面端。Electron 可直接复用本机已有的 Node.js 工具链，无需额外引入 Rust/C++ 编译环境，同时原生提供 Windows 防共享屏幕（`setContentProtection`）、窗口置顶、全局快捷键以及系统音频环回采集能力，并拥有成熟的 Markdown/代码块流式渲染体验。

## Considered Options

- **本地 Web 应用 + 浏览器**：开发最轻量，但无法实现防共享屏幕、全局快捷键和置顶浮窗，且每次需手动授权系统音频共享。
- **Python 桌面端（PySide6/PyQt6）**：安装包较小，但复杂流式问答 UI 与动效的维护成本较高，且防录屏需自行封装 Win32 API。
- **Tauri**：体积更小，但当前环境未安装 Rust 工具链，且 Windows 系统音频捕获需自行集成原生音频库。

## Consequences

- 打包产物相对较大（约 100–150MB），对于个人本地部署可接受。
- 桌面能力（防共享屏幕、全局快捷键、置顶、本地文件系统与数据库访问）均通过 Electron 主进程统一封装。
- 客户端维护「完整主窗口」与「无边框半透明悬浮窗」两种视图形态并共享主进程音频与问答状态，互切不断流；两类窗口均默认开启 `setContentProtection(true)`（Windows `WDA_EXCLUDEFROMCAPTURE`），使本机可见而在共享屏幕及外部截屏中自动隐身，同时在设置中提供开关支持用户随时关闭（方便自行截图或录屏调试）；执行内置截屏提问前按需自动瞬时隐藏自身，并配全局一键隐身快捷键。
