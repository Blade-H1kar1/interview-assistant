# Design System: Interview Assistant（面试助手）

> **Status:** v2.0 (Active — Anchored by Google Stitch Project `7229225396329006585` / Asset `assets/2320245496174282235`)
> **Platform:** Windows Desktop Client (Electron + React + Tailwind CSS v4 + Radix UI)
> **Scope:** Single source of truth for visual tokens, component patterns, layout grammar, and UX writing across the entire renderer codebase.
> **Stitch Anchors:** `.stitch/designs/v2/01-session-list-{dark,light}.png`, `02-session-workbench-{dark,light}.png`, `03-floating-overlay-dark.png`, `04-resumes-dark.png`, `05-knowledge-bases-dark.png`, `06-settings-dark.png`

---

## 1. Visual Theme & Atmosphere

**Interview Assist v2.0** adopts an authentic **Linear Precision Desktop** aesthetic: ultra-quiet, razor-sharp, high-signal, and distraction-free for live technical interviews.

- **Mood & Density:** Engineered like a precision desktop instrument rather than a generic SaaS dashboard. Dense yet breathable at a `13px` UI baseline.
- **Dual-Theme Parity:** Both **Dark Mode** and **Light Mode** are first-class citizens with calibrated neutral surfaces, hairline borders, and equivalent contrast ratios. (Theme remains Light/Dark two-way toggle, Light default.)
- **Inset Shell Philosophy:** The left navigation rail shares the outer window background (`--bg-sidebar`). The active workspace lives inside an **inset rounded content panel** (`--bg-canvas`, `10px` radius, `8px` outer padding, `1px` `--border-subtle`, subtle shadow) — unifying list views, settings, and the live workbench inside one cohesive desktop frame.
- **Brand Restraint:** A single **Linear Indigo** accent (`#7C85F0` Dark / `#5E6AD2` Light) anchors primary actions, focus rings, active selections, and the left accent rule of brief answer callouts. All other chrome stays strictly neutral gray; chromatic color is reserved for live capture status (`--status-active-text`) and destructive states (`--danger`).

---

## 2. Color Palette & Roles

All UI code MUST consume semantic tokens defined in `src/renderer/src/styles/globals.css`. Raw hex/rgb/hsl literals and raw Tailwind palette classes are prohibited in business components (enforced by `npm run check:ui`).

### 2.1 Dark Theme (Linear Obsidian)

| Semantic Token | Value | Functional Role |
| --- | --- | --- |
| `--bg-sidebar` | `#0E0E10` | Outer window frame & left navigation rail |
| `--bg-canvas` | `#141416` | Inset content panel background |
| `--bg-surface` | `#1A1A1D` | Popovers, dialogs, floating overlay surface, segmented active item |
| `--bg-surface-hover` | `#1F1F23` | Hover fill for list rows, nav items, ghost buttons |
| `--bg-subtle` | `#1A1A1D` | Inputs, code blocks, brief answer callout, subtle pills |
| `--border-subtle` | `rgba(255, 255, 255, 0.07)` | Default 1px structural dividers, inset panel outline, row separators |
| `--border-strong` | `rgba(255, 255, 255, 0.12)` | Hover borders, active inputs, floating overlay rim, keycaps |
| `--text-primary` | `#EEEFF1` | Headings, active question title, main prose |
| `--text-secondary` | `#9C9DA3` | Descriptions, metadata, inactive navigation labels |
| `--text-muted` | `#6B6C72` | Timestamps, placeholders, `#N` sequence prefixes, empty-state hints |
| `--accent` | `#7C85F0` | Primary CTA fill, focus rings, brief callout left rule |
| `--accent-hover` | `#8E96F3` | Primary CTA hover fill |
| `--accent-soft` | `rgba(124, 133, 240, 0.16)` | Active selection wash, interviewer badge wash |
| `--accent-foreground` | `#FFFFFF` | Foreground text/icon on solid `--accent` buttons |
| `--status-active-bg` | `rgba(76, 183, 130, 0.14)` | Live session / active audio capture / privacy-enabled wash |
| `--status-active-text` | `#4CB782` | Live listening dot, active status & "我" speaker accent |
| `--status-ended-bg` | `rgba(156, 157, 163, 0.12)` | Review mode ("复盘态") and archived status wash |
| `--status-ended-text` | `#9C9DA3` | Review mode text |
| `--danger` | `#EB5757` | Destructive text, error alerts, stop-capture accent |
| `--danger-hover` | `#F06B6B` | Destructive solid hover fill |
| `--danger-soft` | `rgba(235, 87, 87, 0.14)` | Error banner background & destructive ghost hover fill |

### 2.2 Light Theme (Linear Alabaster)

| Semantic Token | Value | Functional Role |
| --- | --- | --- |
| `--bg-sidebar` | `#F4F4F5` | Outer window frame & left navigation rail |
| `--bg-canvas` | `#FFFFFF` | Inset content panel background |
| `--bg-surface` | `#FFFFFF` | Popovers, dialogs, floating overlay surface, segmented active item |
| `--bg-surface-hover` | `#F2F2F4` | Hover fill for list rows, nav items, ghost buttons |
| `--bg-subtle` | `#F6F6F7` | Inputs, code blocks, brief answer callout, subtle pills |
| `--border-subtle` | `rgba(0, 0, 0, 0.08)` | Default 1px structural dividers, inset panel outline, row separators |
| `--border-strong` | `rgba(0, 0, 0, 0.14)` | Hover borders, active inputs, floating overlay rim, keycaps |
| `--text-primary` | `#1B1C1F` | Headings, active question title, main prose |
| `--text-secondary` | `#5F6168` | Descriptions, metadata, inactive navigation labels |
| `--text-muted` | `#8A8C93` | Timestamps, placeholders, `#N` sequence prefixes, empty-state hints |
| `--accent` | `#5E6AD2` | Primary CTA fill, focus rings, brief callout left rule |
| `--accent-hover` | `#4F5BC4` | Primary CTA hover fill |
| `--accent-soft` | `rgba(94, 106, 210, 0.10)` | Active selection wash, interviewer badge wash |
| `--accent-foreground` | `#FFFFFF` | Foreground text/icon on solid `--accent` buttons |
| `--status-active-bg` | `rgba(47, 143, 95, 0.11)` | Live session / active audio capture / privacy-enabled wash |
| `--status-active-text` | `#2F8F5F` | Live listening dot, active status & "我" speaker accent |
| `--status-ended-bg` | `rgba(95, 97, 104, 0.10)` | Review mode ("复盘态") and archived status wash |
| `--status-ended-text` | `#5F6168` | Review mode text |
| `--danger` | `#D93F3F` | Destructive text, error alerts, stop-capture accent |
| `--danger-hover` | `#C23232` | Destructive solid hover fill |
| `--danger-soft` | `rgba(217, 63, 63, 0.10)` | Error banner background & destructive ghost hover fill |

---

## 3. Typography Rules

- **Primary UI Font Stack:**
  `'Inter Variable', 'Inter', 'Microsoft YaHei UI', 'Segoe UI', system-ui, -apple-system, sans-serif` (bundled via `@fontsource-variable/inter` for Latin & numeric precision; CJK falls back to `Microsoft YaHei UI`).
- **Monospace Font Stack:**
  `'Cascadia Code', 'JetBrains Mono', Consolas, monospace`
- **Numeric Precision:** Apply `tabular-nums` (`font-variant-numeric: tabular-nums`) on timestamps, question numbers (`#4`, `3 / 3`), counts, and numeric readouts.
- **Type Scale & Density (13px Baseline):**
  - **Page Header Title:** `14px`, `font-semibold (600)`, `-0.01em`, `--text-primary`
  - **Workbench Question Title:** `18px`, `font-semibold (600)`, `-0.015em`, `--text-primary` (preceded by muted monospace `#N`)
  - **UI Baseline (Nav, List Rows, Buttons, Form Controls):** `13px`, `font-medium (500)` / `font-normal (400)`
  - **Answer Prose:** User-configurable (`settings.answerFontSize`, default `14px`), `line-height: 1.7`, adapting fluidly to the center reading stage width
  - **Metadata / Helper Text / Sub-labels:** `12px`, `--text-secondary` or `--text-muted`
  - **Micro Labels / Section Eyebrows / Badges / Timestamps:** `11px`, `font-medium (500)`

---

## 4. Geometry, Depth & Motion

- **Corner Radius:**
  - **Buttons, Inputs, List Rows, Keycaps:** `6px` (`rounded-md`)
  - **Panels, Dialogs, Popovers, Callouts:** `8px` (`rounded-lg`)
  - **Inset Content Panel:** `10px` (`rounded-[10px]`)
  - **Badges, Status Pills, Floating Pill Bar:** `9999px` (`rounded-full`)
- **Borders & Elevation:**
  - **Inset Content Panel:** `1px` `--border-subtle` + subtle lift shadow (`--shadow-inset`).
  - **Internal Structural Dividers:** `0` shadow, `1px` `--border-subtle` only (no card-inside-card nesting).
  - **Dialogs, Popovers, Tooltips & Floating Overlay:** `1px` `--border-strong` + crisp elevation (`--shadow-elevated` / `--shadow-floating`). Floating overlay uses **solid surface fill (`--bg-surface`) + hairline border** (no backdrop-blur on transparent Windows frames to prevent DWM halo artifacts).
- **Transitions:** `120ms ease-out` on color, background, border, and opacity only.

---

## 5. Component & Layout Patterns

- **Primitives (`src/renderer/src/components/ui/`):**
  - `Button`, `Badge`, `Dialog`, `AlertDialog`, `Input`, `Textarea`, `Switch`, `Slider`, `Popover`, and **`Tooltip`** (`@radix-ui/react-tooltip`).
  - Toolbar buttons use 3 visual tiers:
    1. **Primary CTA:** solid `--accent` (`开始监听` / `快速开始`)
    2. **Ghost Text+Icon:** transparent, hover `--bg-surface-hover`, Tooltip shows shortcut (`截屏提问`, `手动快答`, `悬浮模式`)
    3. **Icon-Only + Tooltip:** compact `28×28` icon buttons (`答题设置`, `共享屏幕隐身`, `窗口置顶`, `导出`)
- **Collapsible Shell (`AppSidebar`):**
  - Shares `--bg-sidebar` with window background; `208px` expanded, `48px` collapsed icon rail.
  - Auto-collapses when entering the live workbench (`SessionWorkbenchView`); stays expanded on other views; toggleable manually or via `Ctrl+[` (with conflict check against global shortcuts).
- **Document-Style Workbench (`SessionWorkbenchView`):**
  - Left (default `224px`, resizable `160px–420px`): Q&A list (`#N` muted monospace + truncated question, hover delete).
  - Center (`flex-1`, min `360px`): Cardless document reading stage adapting to available width, no redundant column header, top `N / M` pagination, `18px` question heading, recessed `--bg-subtle` + `2px` `--accent` left-border brief callout (`精简要点`), uppercase/micro section label (`详细展开`) + prose.
  - Right (default `320px`, resizable `240px–520px`): Live transcript stream (`转写片段`) with speaker dot/tag + bottom composer. Both column dividers support drag-to-resize, double-click reset, and local persistence.
- **Linear Issue-List Pattern (Sessions, Resumes, Knowledge Base):**
  - Sessions use a two-tier list row pattern (`py-3 px-5`) with lightweight chronological grouping (`今天` / `近 7 天` / `更早` shown when spanning 2+ periods), primary row (status dot · title · `监听中`/`复盘态` badge · fixed-width right-aligned mode/count/timestamp columns flush with the header's right edge, with hover/focus-within edit/delete actions cleanly replacing the timestamp cell without layout shift), and secondary metadata row (position, linked resume, mounted knowledge bases, hotword count).
  - Resumes and knowledge bases use single-line rows (`40px`) or collapsible group headers, full-row clickable, edit/delete actions revealed on hover.
- **Two-Column Settings (`SettingsView`):**
  - Left secondary navigation (`大模型` / `语音识别` / `麦克风` / `声纹模板` / `触发策略` / `快捷键` / `外观`) + right `max-w-[640px]` single-column content.
  - No cards; flat section headings + `1px` `--border-subtle` dividers. Simple toggles/selects use `label + helper` on left and control on right; text inputs stack vertically.

---

## 6. Engineering Governance Rules

1. **Single Source of Truth:** Visual tokens, component patterns, and microcopy update `DESIGN.md` and `src/renderer/src/styles/globals.css` first.
2. **Zero Hardcoded Colors:** Business components under `src/renderer/src/components/` (outside `ui/` and `globals.css`) MUST NOT contain raw hex, `rgb()`, `rgba()`, `hsl()`, or raw Tailwind palette classes (`npm run check:ui`).
3. **Primitive Reuse:** All buttons, dialogs, alert dialogs, badges, switches, inputs, textareas, popovers, sliders, and tooltips MUST come from `src/renderer/src/components/ui/`.
4. **Dual-Theme Parity:** Every surface, border, hover state, badge, and code highlight MUST remain crisp and legible in both Light (`:root`) and Dark (`.dark`) themes.

---

## 7. UX Writing & Microcopy Guidelines

1. **Terminology Guardrail:** Strictly follow `CONTEXT.md` canonical terms (`面试会话`, `岗位上下文`, `双路模式`, `单麦模式`, `转写片段`, `问答记录`, `悬浮模式`, `简历`, `知识库`, `知识文档`, `触发策略`, `触发词`, `声纹模板`). Never use `_Avoid_` synonyms.
2. **No Implementation Leakage:** Never expose internals ("本机 SQLite", "仅主进程解密使用，不回传明文", "FTS5"). State user-facing facts concisely ("密钥加密存储在本机", "数据仅存于本机，支持随时结束复盘与续面").
3. **Clean Labels & Helper Lines:** Field labels contain only nouns (`大模型`, `模型`, `API Key`, `热词表`, `转写我的发言`); supplementary explanation goes into a muted `12px` helper line beneath. Preserve universal English technical terms (`Base URL`, `API Key`), translate the rest (`模型`).
4. **Secret Status Pattern:** Unified `已保存 sk-…2bbf` badge + `清除` text button; placeholder unified to `留空则保持不变`.
5. **Concise Actions & Spacing:** Buttons are 2–4 CJK characters without trailing punctuation; page subtitles ≤ 24 chars or moved into empty states; half-width space between CJK and Latin/numbers (`共 4 题`, `3 / 3`, `Ctrl + [`); Chinese ellipsis `…`.
