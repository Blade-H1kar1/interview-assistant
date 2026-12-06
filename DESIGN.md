# Design System: Interview Assist

> **Status:** v1.0 (Active — Anchored by Google Stitch Project `7229225396329006585` / Asset `assets/1373647220650770231`)
> **Platform:** Windows Desktop Client (Electron + React + Tailwind CSS v4 + Radix UI)
> **Scope:** Single source of truth for visual tokens, component patterns, and UX writing across the entire renderer codebase.
> **Stitch Anchors:** `.stitch/designs/01-session-list.png`, `02-session-workbench.png`, `03-floating-overlay.png`

---

## 1. Visual Theme & Atmosphere

**Interview Assist** adopts a **Linear-inspired Precision Utilitarian** aesthetic: calm, razor-sharp, high-signal, and distraction-free for live technical interviews.

- **Mood & Density:** Quietly authoritative, compact yet breathable, engineered like a precision desktop instrument rather than a marketing web app. Every pixel serves rapid scanning under interview pressure.
- **Dual-Theme Parity:** Both **Dark Mode** and **Light Mode** are first-class citizens with equal visual craft, calibrated contrast ratios, and identical structural hierarchy.
- **Surface Philosophy:** Depth is communicated through **subtle tonal layering** (3–4 calibrated neutral steps from canvas to elevated surface) and **hairline 1px borders**, rather than heavy drop shadows or decorative gradients.
- **Brand Restraint:** A single **Cool Slate-Blue** accent anchors primary actions, active focus rings, and live streaming cues. Chromatic color is strictly rationed for semantic state (live capture active, interviewer vs. me speaker attribution, destructive confirmation).

---

## 2. Color Palette & Roles

All UI code MUST consume semantic tokens defined in `src/renderer/src/styles/globals.css`. Raw hex/rgb values are prohibited in business components.

### 2.1 Dark Theme (Precision Obsidian)

| Semantic Token | Descriptive Name & Hex | Functional Role |
| --- | --- | --- |
| `--bg-canvas` | Deep Obsidian Charcoal (`#0B0D11`) | Primary application canvas and recessed reading wells |
| `--bg-sidebar` | Muted Graphite Slate (`#101319`) | Left navigation rail and secondary structural columns |
| `--bg-surface` | Elevated Carbon Surface (`#151922`) | Primary cards, headers, popovers, dialogs, and floating pill/card base |
| `--bg-surface-hover` | Soft Graphite Lift (`#1B202C`) | Hover fill for interactive rows, list items, and secondary controls |
| `--bg-subtle` | Recessed Steel Fill (`#1C212D`) | Input backgrounds, code blocks, badge fills, subtle context strips |
| `--border-subtle` | Whisper Hairline (`rgba(255, 255, 255, 0.08)`) | Default 1px structural dividers, panel separators, and card outlines |
| `--border-strong` | Crisp Slate Edge (`rgba(255, 255, 255, 0.15)`) | Hover borders, active inputs, floating overlay outer rim, keyboard keycaps |
| `--text-primary` | Crisp Alabaster White (`#ECEFF4`) | Primary headings, active question text, main answer prose |
| `--text-secondary` | Cool Pewter Gray (`#9AA4B5`) | Metadata, descriptions, inactive navigation labels, secondary prose |
| `--text-muted` | Subdued Steel Gray (`#687385`) | Timestamps, placeholders, empty-state hints, subtle icons |
| `--accent` | Luminous Cool Cobalt (`#4C8DFF`) | Primary CTA buttons, active focus rings, active links, streaming progress |
| `--accent-hover` | Bright Electric Cobalt (`#669EFF`) | Hover state for primary CTA buttons |
| `--accent-soft` | Translucent Cobalt Wash (`rgba(76, 141, 255, 0.14)`) | Active nav highlight, selected question row, interviewer speaker badge |
| `--accent-foreground` | Pure White (`#FFFFFF`) | Text/icon on solid `--accent` buttons |
| `--status-active-bg` | Deep Emerald Wash (`rgba(52, 211, 153, 0.14)`) | Live session / active audio capture / privacy-enabled badge fill |
| `--status-active-text` | Crisp Mint Emerald (`#34D399`) | Live listening indicator dot, "进行中 / 实时辅助态" & "我" speaker badge text |
| `--status-ended-bg` | Neutral Slate Wash (`rgba(148, 163, 184, 0.12)`) | Review mode ("复盘态") and archived status badge fill |
| `--status-ended-text` | Muted Silver Slate (`#94A3B8`) | Review mode badge text |
| `--danger` | Controlled Crimson (`#F06459`) | Destructive button fill, error alerts, stop-capture icon accent |
| `--danger-hover` | Bright Crimson (`#F57B71`) | Hover state for destructive buttons |
| `--danger-soft` | Translucent Crimson Wash (`rgba(240, 100, 89, 0.14)`) | Error banner background and destructive icon hover fill |

### 2.2 Light Theme (Precision Alabaster)

| Semantic Token | Descriptive Name & Hex | Functional Role |
| --- | --- | --- |
| `--bg-canvas` | Cool Mineral Off-White (`#F6F7F9`) | Primary application canvas and recessed reading wells |
| `--bg-sidebar` | Soft Alabaster Rail (`#EFF1F5`) | Left navigation rail and secondary structural columns |
| `--bg-surface` | Pure Crisp White (`#FFFFFF`) | Primary cards, headers, popovers, dialogs, and floating pill/card base |
| `--bg-surface-hover` | Whisper Mist Lift (`#F3F5F8`) | Hover fill for interactive rows, list items, and secondary controls |
| `--bg-subtle` | Cool Pearl Tint (`#F0F2F6`) | Input backgrounds, code blocks, badge fills, context strips |
| `--border-subtle` | Hairline Mist (`rgba(15, 23, 42, 0.08)`) | Default 1px structural dividers, panel separators, and card outlines |
| `--border-strong` | Crisp Graphite Edge (`rgba(15, 23, 42, 0.16)`) | Hover borders, active inputs, floating overlay outer rim, keyboard keycaps |
| `--text-primary` | Deep Ink Charcoal (`#11151C`) | Primary headings, active question text, main answer prose |
| `--text-secondary` | Cool Slate Gray (`#525D70`) | Metadata, descriptions, inactive navigation labels, secondary prose |
| `--text-muted` | Soft Steel Gray (`#7C8799`) | Timestamps, placeholders, empty-state hints, subtle icons |
| `--accent` | Precision Cool Cobalt (`#2563EB`) | Primary CTA buttons, active focus rings, active links, streaming progress |
| `--accent-hover` | Deep Cobalt Blue (`#1D4ED8`) | Hover state for primary CTA buttons |
| `--accent-soft` | Soft Cobalt Wash (`rgba(37, 99, 235, 0.10)`) | Active nav highlight, selected question row, interviewer speaker badge |
| `--accent-foreground` | Pure White (`#FFFFFF`) | Text/icon on solid `--accent` buttons |
| `--status-active-bg` | Soft Emerald Tint (`rgba(16, 185, 129, 0.12)`) | Live session / active audio capture / privacy-enabled badge fill |
| `--status-active-text` | Deep Forest Emerald (`#0F8A5F`) | Live listening indicator dot, "进行中 / 实时辅助态" & "我" speaker badge text |
| `--status-ended-bg` | Cool Stone Wash (`rgba(100, 116, 139, 0.11)`) | Review mode ("复盘态") and archived status badge fill |
| `--status-ended-text` | Neutral Slate (`#475569`) | Review mode badge text |
| `--danger` | Crisp Vermilion (`#DC3545`) | Destructive button fill, error alerts, stop-capture icon accent |
| `--danger-hover` | Deep Vermilion (`#BE2534`) | Hover state for destructive buttons |
| `--danger-soft` | Soft Rose Wash (`rgba(220, 53, 69, 0.10)`) | Error banner background and destructive icon hover fill |

---

## 3. Typography Rules

- **Primary UI Font Stack (Zero-Bundle Windows Native):**
  `'Segoe UI', 'Microsoft YaHei UI', system-ui, -apple-system, sans-serif`
- **Monospace Font Stack (Code, Keycaps, IDs):**
  `'Cascadia Code', 'JetBrains Mono', Consolas, monospace`
- **Numeric Precision:** Apply `font-variant-numeric: tabular-nums` on all timestamps (`00:14:32`), question sequence numbers (`#1`, `第 3 题`), counts (`12 题`), and opacity/font-size readouts.
- **Type Scale & Hierarchy:**
  - **Page Title:** `15px–16px`, `font-semibold (600)`, tight tracking (`-0.015em`), `--text-primary`
  - **Section / Card Title:** `13px–14px`, `font-semibold (600)`, `--text-primary`
  - **List Row / Nav Item:** `13px`, `font-medium (500)`, crisp single-line truncation
  - **Body / Answer Prose:** Configurable (`settings.answerFontSize`, default `14px`), `line-height: 1.7`, generous paragraph rhythm for fast eye-scanning
  - **Metadata / Sub-labels:** `12px`, `font-normal (400)`, `--text-secondary`
  - **Micro Labels / Badges / Timestamps:** `11px`, `font-medium (500)`, `--text-muted` or semantic tone

---

## 4. Geometry, Depth & Motion

- **Corner Radius (Restrained & Technical):**
  - **Inputs, Buttons, List Rows, Keycaps:** Crisp subtle rounding (`6px` / `rounded-md`)
  - **Cards, Panels, Dialogs, Popovers:** Measured rounding (`8px–10px` / `rounded-lg`)
  - **Badges, Status Pills, Floating Top Bar:** Full pill (`9999px` / `rounded-full`)
- **Borders & Elevation:**
  - **Flat Structural Panels:** 0 shadow, separated solely by 1px `--border-subtle`.
  - **Dialogs, Popovers & Floating Overlay:** 1px `--border-strong` + whisper-sharp elevation shadow (`0 8px 28px rgba(0, 0, 0, 0.28)` in dark; `0 8px 24px rgba(15, 23, 42, 0.10)` in light) to lift cleanly above underlying windows.
- **Transitions:** Fast, taut micro-transitions (`120ms–150ms ease-out`) on color, border, and opacity only. No bouncy or decorative animations.

---

## 5. Component Stylings

- **Buttons:**
  - *Primary:* Solid `--accent` fill, `--accent-foreground` text, subtle top inner highlight (`inset 0 1px 0 rgba(255,255,255,0.14)`), `h-7` (`28px`) for compact toolbar (`sm`) and `h-8` (`32px`) for standard (`md`).
  - *Secondary:* `--bg-surface` fill with 1px `--border-subtle`, shifts to `--bg-surface-hover` and `--border-strong` on hover.
  - *Ghost:* Transparent base, `--text-secondary`, lifts to `--bg-surface-hover` + `--text-primary` on hover.
  - *Danger:* Solid `--danger` fill for irreversible modal confirmations; subtle icon tint (`--danger-soft` on hover) for inline row deletion.
- **Badges & Pills:** Compact `20px` height, `11px` medium text, hairline border or soft semantic wash. Never oversized or loud.
- **List Rows (Linear Issue-List Pattern):** Full-width crisp rows inside a bordered surface container (or tightly stacked rows separated by 1px `--border-subtle`), hover reveals secondary icon actions (`Edit`, `Delete`) cleanly without layout shift.
- **Inputs & Textareas:** Recessed `--bg-subtle` or `--bg-canvas` fill with 1px `--border-subtle`, transitioning to `--accent` border + soft 2px `--accent-soft` focus ring.
- **Floating Overlay (Live Interview HUD):**
  - Centered pill-shaped drag bar (`--bg-surface` + `--border-strong` + crisp elevation shadow) with live pulsing emerald dot, question counter (`tabular-nums`), and icon-only quick actions.
  - Detached answer card below with maximized contrast, highlighted brief summary block ("精简要点"), clean scannable Markdown answer body, and compact source citation chips.

---

## 6. Layout Principles

- **Compact Desktop Chrome:** Single-row page headers (`48px–56px` height) with title on the left and primary/secondary actions right-aligned. No wasted vertical hero banners.
- **Sidebar (`AppSidebar`):** Fixed `208px` (`w-52`) left rail on `--bg-sidebar` with 1px right border; compact brand header, 4 crisp navigation items (`面试`, `简历`, `知识库`, `设置`), and bottom-pinned desktop privacy toggles (`防共享屏幕隐身`, `窗口置顶`).
- **Three-Column Workbench (`SessionWorkbenchView`):**
  1. **Left (`240px`):** Question list (`问题列`) with `#N` sequence index and hover-revealed delete button.
  2. **Center (`flex-1`):** Focused Q&A reading stage with generous horizontal reading measure, brief/detailed structured answer, and prev/next navigation.
  3. **Right (`320px–360px`):** Live transcript timeline (`转写片段`) with speaker badges (`面试官` / `我` / `未区分`) + bottom composer for text/image questions.
- **Terminology Guardrail:** All UI labels MUST strictly follow `CONTEXT.md` canonical terms (e.g., `面试会话`, `岗位上下文`, `双路模式`, `单麦模式`, `转写片段`, `问答记录`, `悬浮模式`, `知识库`, `知识文档`, `简历`).

---

## 7. Engineering Governance Rules

1. **Single Source of Truth:** Any visual token, component pattern, or copy-tone change updates `DESIGN.md` and `src/renderer/src/styles/globals.css` first.
2. **Zero Hardcoded Colors:** Business components under `src/renderer/src/components/` (outside `ui/` and `globals.css`) MUST NOT contain raw hex (`#...`), `rgb(...)`, `rgba(...)`, `hsl(...)` literals or raw Tailwind palette classes (`bg-blue-500`, `text-gray-400`, etc.). Enforced automatically via `npm run check:ui`.
3. **Primitive Reuse:** All buttons, dialogs, alert dialogs, badges, switches, inputs, textareas, popovers, and sliders MUST come from `src/renderer/src/components/ui/`.
4. **Dual-Theme Parity:** Every surface, border, hover state, badge, and code highlight MUST remain crisp and legible in both Light (`:root`) and Dark (`.dark`) themes.

---

## 8. UX Writing & Microcopy Guidelines（UI 文案与微文案规范）

Linear 风格的质感一半来自视觉，一半来自**克制、精准、去噪的文案**。所有界面文案必须遵守以下原则：

1. **术语唯一**：严格遵循 `CONTEXT.md` 规范术语（`面试会话`、`岗位上下文`、`双路模式`、`单麦模式`、`转写片段`、`问答记录`、`悬浮模式`、`简历`、`知识库`、`知识文档`、`触发策略`、`触发词`、`声纹模板`），禁用 `_Avoid_` 同义词。
2. **不泄露底层实现**：面向用户的说明禁止出现工程实现词汇（如“本机 SQLite”“Preload IPC 桥接”“FTS5”），只描述用户可感知的价值（如“数据仅存于本机，支持随时复盘与续面”）。
3. **去营销与口语化**：按钮和状态标签保持冷静、专业的工具语感，不用感叹或夸张词（用「快速开始」替代「零配置秒开面试」，用「实时监听中」替代「正在听面试官说话」）。
4. **短平快动词结构**：
   - 按钮：2–4 字动宾或动词短语（`新建会话`、`快速开始`、`进入工作台`、`开始监听`、`截屏提问`、`手动快答`、`结束面试`），不加句号。
   - 页头副标题：单行 ≤ 24 字，精准点明当前模块用途；空态提示不超过 2 句。
   - 状态徽章：2–4 字名词/状态词（`进行中`、`复盘态`、`实时辅助`、`未区分`）。
5. **中英数字排印**：中文与英文/数字之间保留半角空格（`共 4 题`、`12 题`、`Ctrl + Shift + A`）；省略号统一使用中文 `…`；按钮、标签、表单 label 末尾不加标点。

### 核心界面文案对照表（M2 / M3 落地基准）

| 位置 | 旧文案（粗糙/冗长） | 规范文案（Linear 克制感） |
| --- | --- | --- |
| 侧边栏副标题 | `本地实时面试辅助` | `实时面试辅助` |
| 会话列表副标题 | `所有面试会话仅保存在本机 SQLite，支持随时结束复盘与续面` | `数据仅存于本机，支持随时结束复盘与续面` |
| 主操作按钮 | `零配置秒开面试` | `快速开始` |
| 次操作按钮 | `新建面试会话` | `新建会话` |
| 空态标题 | `尚无面试会话` | `还没有面试会话` |
| 工作台状态 | `实时辅助态` | `进行中` |
| 悬浮条监听态 | `正在听面试官说话` / `点击开始监听` | `监听中` / `未监听` |
| 悬浮条返回按钮 | `返回主窗口` | `主窗口` |
| 侧边栏隐私开关 | `防共享屏幕隐身` | `共享屏幕隐身` |

