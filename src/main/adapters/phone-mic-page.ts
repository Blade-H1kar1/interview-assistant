import { PHONE_MIC_FRAME_HEADER_BYTES, PHONE_MIC_FRAME_MAGIC } from '@shared/audio-frame'

export function renderPhoneMicPageHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <title>面试助手 · 手机麦克风</title>
  <style>
    :root {
      color-scheme: light;
      --bg-outer: #F4F4F5;
      --bg-canvas: #FFFFFF;
      --bg-surface: #FFFFFF;
      --bg-surface-hover: #F2F2F4;
      --bg-subtle: #F6F6F7;
      --border-subtle: rgba(0, 0, 0, 0.08);
      --border-strong: rgba(0, 0, 0, 0.14);
      --text-primary: #1B1C1F;
      --text-secondary: #5F6168;
      --text-muted: #8A8C93;
      --accent: #5E6AD2;
      --accent-hover: #4F5BC4;
      --accent-soft: rgba(94, 106, 210, 0.10);
      --accent-foreground: #FFFFFF;
      --status-active-bg: rgba(47, 143, 95, 0.11);
      --status-active-text: #2F8F5F;
      --status-ended-bg: rgba(95, 97, 104, 0.10);
      --status-ended-text: #5F6168;
      --danger: #D93F3F;
      --danger-hover: #C23232;
      --danger-soft: rgba(217, 63, 63, 0.10);
      --shadow-inset: 0 1px 2px rgba(0, 0, 0, 0.04), 0 8px 24px rgba(0, 0, 0, 0.04);
    }

    @media (prefers-color-scheme: dark) {
      :root:not([data-theme="light"]) {
        color-scheme: dark;
        --bg-outer: #0E0E10;
        --bg-canvas: #141416;
        --bg-surface: #1A1A1D;
        --bg-surface-hover: #1F1F23;
        --bg-subtle: #1A1A1D;
        --border-subtle: rgba(255, 255, 255, 0.07);
        --border-strong: rgba(255, 255, 255, 0.12);
        --text-primary: #EEEFF1;
        --text-secondary: #9C9DA3;
        --text-muted: #6B6C72;
        --accent: #7C85F0;
        --accent-hover: #8E96F3;
        --accent-soft: rgba(124, 133, 240, 0.16);
        --accent-foreground: #FFFFFF;
        --status-active-bg: rgba(76, 183, 130, 0.14);
        --status-active-text: #4CB782;
        --status-ended-bg: rgba(156, 157, 163, 0.12);
        --status-ended-text: #9C9DA3;
        --danger: #EB5757;
        --danger-hover: #F06B6B;
        --danger-soft: rgba(235, 87, 87, 0.14);
        --shadow-inset: 0 1px 0 rgba(255, 255, 255, 0.03), 0 12px 32px rgba(0, 0, 0, 0.36);
      }
    }

    :root[data-theme="dark"] {
      color-scheme: dark;
      --bg-outer: #0E0E10;
      --bg-canvas: #141416;
      --bg-surface: #1A1A1D;
      --bg-surface-hover: #1F1F23;
      --bg-subtle: #1A1A1D;
      --border-subtle: rgba(255, 255, 255, 0.07);
      --border-strong: rgba(255, 255, 255, 0.12);
      --text-primary: #EEEFF1;
      --text-secondary: #9C9DA3;
      --text-muted: #6B6C72;
      --accent: #7C85F0;
      --accent-hover: #8E96F3;
      --accent-soft: rgba(124, 133, 240, 0.16);
      --accent-foreground: #FFFFFF;
      --status-active-bg: rgba(76, 183, 130, 0.14);
      --status-active-text: #4CB782;
      --status-ended-bg: rgba(156, 157, 163, 0.12);
      --status-ended-text: #9C9DA3;
      --danger: #EB5757;
      --danger-hover: #F06B6B;
      --danger-soft: rgba(235, 87, 87, 0.14);
      --shadow-inset: 0 1px 0 rgba(255, 255, 255, 0.03), 0 12px 32px rgba(0, 0, 0, 0.36);
    }

    * {
      box-sizing: border-box;
      -webkit-tap-highlight-color: transparent;
    }

    html, body {
      margin: 0;
      padding: 0;
      min-height: 100%;
      background: var(--bg-outer);
      color: var(--text-primary);
      font-family: -apple-system, BlinkMacSystemFont, "Inter", "PingFang SC", "Microsoft YaHei UI", "Segoe UI", sans-serif;
      font-size: 13px;
      -webkit-font-smoothing: antialiased;
    }

    body {
      display: flex;
      justify-content: center;
      align-items: stretch;
      padding: max(12px, env(safe-area-inset-top)) 12px max(16px, env(safe-area-inset-bottom));
    }

    .shell {
      width: 100%;
      max-width: 420px;
      display: flex;
      flex-direction: column;
      gap: 12px;
    }

    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 4px 4px 0;
      gap: 8px;
    }

    .brand {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .brand-mark {
      width: 22px;
      height: 22px;
      border-radius: 6px;
      background: var(--accent-soft);
      color: var(--accent);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }

    .brand-title {
      font-size: 14px;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: var(--text-primary);
      white-space: nowrap;
    }

    .brand-sub {
      font-size: 12px;
      color: var(--text-muted);
      white-space: nowrap;
    }

    .theme-btn {
      width: 28px;
      height: 28px;
      border-radius: 6px;
      border: 1px solid var(--border-subtle);
      background: var(--bg-canvas);
      color: var(--text-secondary);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      cursor: pointer;
      transition: background 120ms ease-out, border-color 120ms ease-out, color 120ms ease-out;
      flex-shrink: 0;
    }

    .theme-btn:hover {
      background: var(--bg-surface-hover);
      border-color: var(--border-strong);
      color: var(--text-primary);
    }

    .panel {
      background: var(--bg-canvas);
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
      box-shadow: var(--shadow-inset);
      overflow: hidden;
      display: flex;
      flex-direction: column;
    }

    .panel-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 12px 16px;
      border-bottom: 1px solid var(--border-subtle);
      gap: 10px;
    }

    .status-pill {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      padding: 4px 10px;
      border-radius: 9999px;
      font-size: 12px;
      font-weight: 500;
      background: var(--status-ended-bg);
      color: var(--status-ended-text);
      transition: background 120ms ease-out, color 120ms ease-out;
    }

    .status-dot {
      width: 6px;
      height: 6px;
      border-radius: 9999px;
      background: currentColor;
      flex-shrink: 0;
    }

    .status-pill[data-tone="connected"] {
      background: var(--accent-soft);
      color: var(--accent);
    }

    .status-pill[data-tone="streaming"] {
      background: var(--status-active-bg);
      color: var(--status-active-text);
    }

    .status-pill[data-tone="streaming"] .status-dot {
      animation: pulse-dot 1.6s ease-in-out infinite;
    }

    .status-pill[data-tone="muted"] {
      background: var(--status-ended-bg);
      color: var(--text-secondary);
    }

    .status-pill[data-tone="error"] {
      background: var(--danger-soft);
      color: var(--danger);
    }

    @keyframes pulse-dot {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.45; transform: scale(0.85); }
    }

    .timer-badge {
      font-family: "Cascadia Code", "JetBrains Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 12px;
      font-variant-numeric: tabular-nums;
      color: var(--text-muted);
    }

    .timer-badge[data-active="true"] {
      color: var(--text-secondary);
    }

    .stage {
      padding: 28px 20px 22px;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 20px;
    }

    .orb-wrap {
      position: relative;
      width: 108px;
      height: 108px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .orb-ring {
      position: absolute;
      inset: 0;
      border-radius: 9999px;
      background: var(--status-active-bg);
      opacity: 0;
      transform: scale(0.88);
      transition: transform 90ms ease-out, opacity 140ms ease-out;
      pointer-events: none;
    }

    .orb-core {
      position: relative;
      width: 74px;
      height: 74px;
      border-radius: 9999px;
      background: var(--bg-subtle);
      border: 1px solid var(--border-strong);
      color: var(--text-secondary);
      display: flex;
      align-items: center;
      justify-content: center;
      transition: background 120ms ease-out, border-color 120ms ease-out, color 120ms ease-out;
    }

    .orb-wrap[data-state="streaming"] .orb-core {
      background: var(--status-active-bg);
      border-color: var(--status-active-text);
      color: var(--status-active-text);
    }

    .orb-wrap[data-state="connected"] .orb-core {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent);
    }

    .orb-wrap[data-state="muted"] .orb-core {
      background: var(--status-ended-bg);
      border-color: var(--border-strong);
      color: var(--text-muted);
    }

    .orb-wrap[data-state="error"] .orb-core {
      background: var(--danger-soft);
      border-color: var(--danger);
      color: var(--danger);
    }

    .meter-block {
      width: 100%;
      background: var(--bg-subtle);
      border: 1px solid var(--border-subtle);
      border-radius: 8px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .meter-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 11px;
      color: var(--text-muted);
    }

    .meter-value {
      font-family: "Cascadia Code", "JetBrains Mono", ui-monospace, SFMono-Regular, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      color: var(--text-secondary);
      font-weight: 500;
    }

    .meter-bars {
      display: grid;
      grid-template-columns: repeat(24, 1fr);
      gap: 3px;
      height: 22px;
      align-items: end;
    }

    .meter-bar {
      height: 100%;
      border-radius: 2px;
      background: var(--bg-surface-hover);
      transition: background 80ms ease-out;
    }

    .meter-bar.active {
      background: var(--status-active-text);
    }

    .meter-bar.peak {
      background: var(--accent);
    }

    .controls {
      padding: 0 16px 16px;
      display: flex;
      flex-direction: column;
      gap: 10px;
    }

    .btn {
      width: 100%;
      border-radius: 6px;
      font-family: inherit;
      font-weight: 500;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
      transition: background 120ms ease-out, border-color 120ms ease-out, color 120ms ease-out, opacity 120ms ease-out;
    }

    .btn:disabled {
      opacity: 0.42;
      cursor: not-allowed;
    }

    .btn-primary {
      height: 44px;
      border: 1px solid transparent;
      background: var(--accent);
      color: var(--accent-foreground);
      font-size: 14px;
      font-weight: 600;
    }

    .btn-primary:hover:not(:disabled) {
      background: var(--accent-hover);
    }

    .btn-primary[data-streaming="true"] {
      background: var(--danger);
    }

    .btn-primary[data-streaming="true"]:hover:not(:disabled) {
      background: var(--danger-hover);
    }

    .btn-row {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 8px;
    }

    .btn-secondary {
      height: 38px;
      background: var(--bg-subtle);
      color: var(--text-primary);
      border: 1px solid var(--border-subtle);
      font-size: 13px;
    }

    .btn-secondary:hover:not(:disabled) {
      background: var(--bg-surface-hover);
      border-color: var(--border-strong);
    }

    .btn-secondary[data-muted="true"] {
      background: var(--accent-soft);
      border-color: var(--accent);
      color: var(--accent);
    }

    .btn-danger-ghost {
      height: 38px;
      background: transparent;
      color: var(--danger);
      border: 1px solid var(--border-subtle);
      font-size: 13px;
    }

    .btn-danger-ghost:hover:not(:disabled) {
      background: var(--danger-soft);
      border-color: var(--danger);
    }

    .alert {
      display: none;
      margin: 0 16px 16px;
      padding: 10px 12px;
      border-radius: 6px;
      font-size: 12px;
      line-height: 1.55;
      background: var(--danger-soft);
      border-left: 2px solid var(--danger);
      color: var(--danger);
    }

    .alert.visible {
      display: block;
    }

    .meta-strip {
      display: flex;
      align-items: center;
      justify-content: space-between;
      padding: 10px 16px;
      border-top: 1px solid var(--border-subtle);
      background: var(--bg-subtle);
      font-size: 11px;
      color: var(--text-muted);
      gap: 8px;
    }

    .meta-item {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-width: 0;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .meta-dot {
      width: 5px;
      height: 5px;
      border-radius: 9999px;
      background: var(--text-muted);
      flex-shrink: 0;
    }

    .meta-dot[data-on="true"] {
      background: var(--status-active-text);
    }

    .footer-hint {
      margin: 0 6px;
      font-size: 12px;
      line-height: 1.6;
      color: var(--text-muted);
      text-align: center;
    }
  </style>
</head>
<body>
  <main class="shell">
    <header class="topbar">
      <div class="brand">
        <span class="brand-mark" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
            <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
            <line x1="12" x2="12" y1="19" y2="22"/>
          </svg>
        </span>
        <span class="brand-title">面试助手</span>
        <span class="brand-sub">/ 手机麦克风</span>
      </div>
      <button id="themeToggleBtn" class="theme-btn" type="button" aria-label="切换深浅主题" title="切换深浅主题">
        <svg id="themeIcon" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="4"/>
          <path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/>
          <path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>
        </svg>
      </button>
    </header>

    <section class="panel">
      <div class="panel-header">
        <div id="statusPill" class="status-pill" data-tone="idle">
          <span class="status-dot"></span>
          <span id="statusText">准备连接</span>
        </div>
        <span id="timerText" class="timer-badge" data-active="false">00:00</span>
      </div>

      <div class="stage">
        <div id="orbWrap" class="orb-wrap" data-state="idle">
          <div id="orbRing" class="orb-ring"></div>
          <div class="orb-core" aria-hidden="true">
            <svg id="micIconOn" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/>
              <path d="M19 10v2a7 7 0 0 1-14 0v-2"/>
              <line x1="12" x2="12" y1="19" y2="22"/>
            </svg>
            <svg id="micIconOff" width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" style="display:none;">
              <line x1="2" x2="22" y1="2" y2="22"/>
              <path d="M18.89 13.23A7.12 7.12 0 0 0 19 12v-2"/>
              <path d="M5 10v2a7 7 0 0 0 12 5"/>
              <path d="M15 9.34V5a3 3 0 0 0-5.68-1.33"/>
              <path d="M9 9v3a3 3 0 0 0 5.12 2.12"/>
              <line x1="12" x2="12" y1="19" y2="22"/>
            </svg>
          </div>
        </div>

        <div class="meter-block">
          <div class="meter-meta">
            <span>输入电平 · 16 kHz</span>
            <span id="levelText" class="meter-value">0%</span>
          </div>
          <div id="meterBars" class="meter-bars" aria-hidden="true"></div>
        </div>
      </div>

      <div class="controls">
        <button id="toggleStreamBtn" class="btn btn-primary" type="button" data-streaming="false">
          <span id="toggleStreamLabel">开始收音</span>
        </button>

        <div class="btn-row">
          <button id="muteBtn" class="btn btn-secondary" type="button" data-muted="false" disabled>
            <span id="muteLabel">静音</span>
          </button>
          <button id="disconnectBtn" class="btn btn-danger-ghost" type="button">断开连接</button>
        </div>
      </div>

      <div id="alertBox" class="alert" role="alert"></div>

      <div class="meta-strip">
        <span class="meta-item">
          <span id="wakeDot" class="meta-dot" data-on="false"></span>
          <span id="wakeText">屏幕常亮待开启</span>
        </span>
        <span id="deviceText" class="meta-item">手机浏览器</span>
      </div>
    </section>

    <p class="footer-hint">请保持屏幕常亮并停留在当前页面；收藏为书签后下次打开免扫码</p>
  </main>

  <script>
    (function () {
      const TARGET_SAMPLE_RATE = 16000;
      const CHUNK_SAMPLES = 640;
      const BAR_COUNT = 24;
      const TOKEN_STORAGE_KEY = 'interview_assist_phone_mic_token';
      const THEME_STORAGE_KEY = 'interview_assist_phone_mic_theme';
      const STOP_RECONNECT_CODES = new Set([4001, 4002, 4003]);

      const statusPill = document.getElementById('statusPill');
      const statusText = document.getElementById('statusText');
      const timerText = document.getElementById('timerText');
      const orbWrap = document.getElementById('orbWrap');
      const orbRing = document.getElementById('orbRing');
      const micIconOn = document.getElementById('micIconOn');
      const micIconOff = document.getElementById('micIconOff');
      const meterBarsEl = document.getElementById('meterBars');
      const levelText = document.getElementById('levelText');
      const toggleStreamBtn = document.getElementById('toggleStreamBtn');
      const toggleStreamLabel = document.getElementById('toggleStreamLabel');
      const muteBtn = document.getElementById('muteBtn');
      const muteLabel = document.getElementById('muteLabel');
      const disconnectBtn = document.getElementById('disconnectBtn');
      const alertBox = document.getElementById('alertBox');
      const wakeDot = document.getElementById('wakeDot');
      const wakeText = document.getElementById('wakeText');
      const deviceText = document.getElementById('deviceText');
      const themeToggleBtn = document.getElementById('themeToggleBtn');
      const themeIcon = document.getElementById('themeIcon');

      const barElements = [];
      for (let i = 0; i < BAR_COUNT; i++) {
        const bar = document.createElement('div');
        bar.className = 'meter-bar';
        meterBarsEl.appendChild(bar);
        barElements.push(bar);
      }

      function applyTheme(theme) {
        if (theme === 'dark' || theme === 'light') {
          document.documentElement.setAttribute('data-theme', theme);
        } else {
          document.documentElement.removeAttribute('data-theme');
        }
        const isDark =
          theme === 'dark' ||
          (theme !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
        themeIcon.innerHTML = isDark
          ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>'
          : '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>';
      }

      function initTheme() {
        let saved = null;
        try { saved = window.localStorage.getItem(THEME_STORAGE_KEY); } catch (_err) {}
        applyTheme(saved);
      }

      themeToggleBtn.addEventListener('click', () => {
        const currentAttr = document.documentElement.getAttribute('data-theme');
        const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
        const currentlyDark = currentAttr ? currentAttr === 'dark' : prefersDark;
        const nextTheme = currentlyDark ? 'light' : 'dark';
        try { window.localStorage.setItem(THEME_STORAGE_KEY, nextTheme); } catch (_err) {}
        applyTheme(nextTheme);
      });

      initTheme();

      let token = resolveToken();
      let ws = null;
      let wsConnected = false;
      let isStreaming = false;
      let isMuted = false;
      let manualDisconnect = false;
      let reconnectTimer = null;
      let reconnectAttempts = 0;
      let streamStartedAt = 0;
      let elapsedTimer = null;

      let mediaStream = null;
      let audioContext = null;
      let sourceNode = null;
      let workletNode = null;
      let scriptNode = null;
      let silentGain = null;
      let wakeLockSentinel = null;

      function resolveToken() {
        const params = new URLSearchParams(window.location.search);
        const queryToken = (params.get('t') || '').trim();
        if (queryToken) {
          try {
            window.localStorage.setItem(TOKEN_STORAGE_KEY, queryToken);
          } catch (_err) {}
          return queryToken;
        }
        try {
          return (window.localStorage.getItem(TOKEN_STORAGE_KEY) || '').trim();
        } catch (_err) {
          return '';
        }
      }

      function detectDeviceLabel() {
        const ua = navigator.userAgent || '';
        if (/iPhone/i.test(ua)) return 'iPhone';
        if (/iPad/i.test(ua)) return 'iPad';
        if (/HarmonyOS/i.test(ua)) return '鸿蒙手机';
        if (/Android/i.test(ua)) return 'Android 手机';
        return '手机浏览器';
      }

      const deviceLabel = detectDeviceLabel();
      deviceText.textContent = deviceLabel;

      function formatDuration(ms) {
        const totalSec = Math.max(0, Math.floor(ms / 1000));
        const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
        const s = String(totalSec % 60).padStart(2, '0');
        return m + ':' + s;
      }

      function startElapsedTimer() {
        stopElapsedTimer();
        streamStartedAt = Date.now();
        timerText.dataset.active = 'true';
        timerText.textContent = '00:00';
        elapsedTimer = setInterval(() => {
          timerText.textContent = formatDuration(Date.now() - streamStartedAt);
        }, 1000);
      }

      function stopElapsedTimer() {
        if (elapsedTimer !== null) {
          clearInterval(elapsedTimer);
          elapsedTimer = null;
        }
        timerText.dataset.active = 'false';
        timerText.textContent = '00:00';
      }

      function showAlert(message) {
        if (!message) {
          alertBox.textContent = '';
          alertBox.classList.remove('visible');
          return;
        }
        alertBox.textContent = message;
        alertBox.classList.add('visible');
      }

      function updateWakeUi(active) {
        wakeDot.dataset.on = active ? 'true' : 'false';
        wakeText.textContent = active ? '屏幕常亮已开启' : '屏幕常亮待开启';
      }

      function setMeter(level) {
        const clamped = Math.max(0, Math.min(1, Number.isFinite(level) ? level : 0));
        const pct = Math.round(clamped * 100);
        levelText.textContent = pct + '%';

        const activeBars = Math.round(clamped * BAR_COUNT);
        for (let i = 0; i < BAR_COUNT; i++) {
          const bar = barElements[i];
          if (i < activeBars) {
            bar.className = i >= BAR_COUNT - 4 ? 'meter-bar peak' : 'meter-bar active';
          } else {
            bar.className = 'meter-bar';
          }
        }

        if (isStreaming && !isMuted && wsConnected) {
          const scale = 0.88 + clamped * 0.28;
          orbRing.style.opacity = String(0.35 + clamped * 0.65);
          orbRing.style.transform = 'scale(' + scale.toFixed(3) + ')';
        } else {
          orbRing.style.opacity = '0';
          orbRing.style.transform = 'scale(0.88)';
        }
      }

      function updateUi() {
        if (!token) {
          statusPill.dataset.tone = 'error';
          statusText.textContent = '缺少配对令牌';
          orbWrap.dataset.state = 'error';
          micIconOn.style.display = 'none';
          micIconOff.style.display = 'block';
          toggleStreamBtn.disabled = true;
          muteBtn.disabled = true;
          return;
        }

        let state = 'idle';
        if (isStreaming && wsConnected) {
          state = isMuted ? 'muted' : 'streaming';
          statusPill.dataset.tone = state;
          statusText.textContent = isMuted ? '已静音' : '收音中';
        } else if (wsConnected) {
          state = 'connected';
          statusPill.dataset.tone = 'connected';
          statusText.textContent = '已连接，等待收音';
        } else if (manualDisconnect) {
          statusPill.dataset.tone = 'idle';
          statusText.textContent = '已断开连接';
        } else if (ws && ws.readyState === WebSocket.CONNECTING) {
          statusPill.dataset.tone = 'idle';
          statusText.textContent = '连接中…';
        } else {
          statusPill.dataset.tone = 'idle';
          statusText.textContent = '未连接';
        }

        orbWrap.dataset.state = state;
        const showMutedIcon = isMuted && isStreaming;
        micIconOn.style.display = showMutedIcon ? 'none' : 'block';
        micIconOff.style.display = showMutedIcon ? 'block' : 'none';

        toggleStreamBtn.disabled = false;
        toggleStreamBtn.dataset.streaming = isStreaming ? 'true' : 'false';
        toggleStreamLabel.textContent = isStreaming ? '停止收音' : '开始收音';

        muteBtn.disabled = !isStreaming;
        muteBtn.dataset.muted = isMuted ? 'true' : 'false';
        muteLabel.textContent = isMuted ? '取消静音' : '静音';
      }

      function sendState() {
        if (!ws || ws.readyState !== WebSocket.OPEN) return;
        ws.send(JSON.stringify({
          type: 'state',
          streaming: isStreaming,
          muted: isMuted,
          label: deviceLabel
        }));
      }

      async function requestWakeLock() {
        if (!('wakeLock' in navigator) || !navigator.wakeLock || wakeLockSentinel) return;
        try {
          wakeLockSentinel = await navigator.wakeLock.request('screen');
          updateWakeUi(true);
          wakeLockSentinel.addEventListener('release', () => {
            wakeLockSentinel = null;
            updateWakeUi(false);
          });
        } catch (_err) {
          updateWakeUi(false);
        }
      }

      async function releaseWakeLock() {
        if (!wakeLockSentinel) {
          updateWakeUi(false);
          return;
        }
        try {
          await wakeLockSentinel.release();
        } catch (_err) {}
        wakeLockSentinel = null;
        updateWakeUi(false);
      }

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && isStreaming) {
          void requestWakeLock();
        }
      });

      function clearReconnectTimer() {
        if (reconnectTimer !== null) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
      }

      function scheduleReconnect() {
        if (manualDisconnect || !token) return;
        clearReconnectTimer();
        const delayMs = Math.min(5000, 1000 * Math.pow(2, reconnectAttempts));
        reconnectAttempts += 1;
        statusPill.dataset.tone = 'idle';
        statusText.textContent = '重连中…';
        orbWrap.dataset.state = 'idle';
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          connectWebSocket();
        }, delayMs);
      }

      function connectWebSocket() {
        if (!token) {
          showAlert('未检测到配对令牌，请重新扫描桌面端二维码');
          updateUi();
          return;
        }
        clearReconnectTimer();
        if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
          return;
        }
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        const url = protocol + '//' + window.location.host + '/ws?t=' + encodeURIComponent(token);
        const socket = new WebSocket(url);
        socket.binaryType = 'arraybuffer';
        ws = socket;
        updateUi();

        socket.addEventListener('open', () => {
          if (ws !== socket) return;
          wsConnected = true;
          reconnectAttempts = 0;
          showAlert('');
          sendState();
          updateUi();
        });

        socket.addEventListener('message', (event) => {
          if (ws !== socket || typeof event.data !== 'string') return;
          try {
            const payload = JSON.parse(event.data);
            if (payload && payload.type === 'ping') {
              socket.send(JSON.stringify({ type: 'pong' }));
            }
          } catch (_err) {}
        });

        socket.addEventListener('close', (event) => {
          if (ws !== socket) return;
          ws = null;
          wsConnected = false;

          if (STOP_RECONNECT_CODES.has(event.code)) {
            manualDisconnect = true;
            stopAudioCapture(false);
            if (event.code === 4001) {
              showAlert('配对令牌已失效或已重置，请重新扫描桌面端二维码');
            } else if (event.code === 4002) {
              showAlert('已有其他手机连接，当前连接已被替换');
            } else if (event.code === 4003) {
              showAlert('桌面端已断开连接，如需继续请点击「开始收音」');
            }
            updateUi();
            return;
          }

          if (!manualDisconnect) {
            scheduleReconnect();
          } else {
            updateUi();
          }
        });

        socket.addEventListener('error', () => {
          if (ws !== socket) return;
        });
      }

      let sentSamples = 0;

      function encodeSequencedFrame(int16Buffer, sampleSeq) {
        const pcmBytes = new Uint8Array(int16Buffer);
        const out = new Uint8Array(${PHONE_MIC_FRAME_HEADER_BYTES} + pcmBytes.byteLength);
        out[0] = ${PHONE_MIC_FRAME_MAGIC[0]};
        out[1] = ${PHONE_MIC_FRAME_MAGIC[1]};
        out[2] = ${PHONE_MIC_FRAME_MAGIC[2]};
        out[3] = ${PHONE_MIC_FRAME_MAGIC[3]};
        const view = new DataView(out.buffer);
        view.setUint32(4, sampleSeq >>> 0, true);
        view.setUint32(8, Math.floor(sampleSeq / 0x100000000) >>> 0, true);
        out.set(pcmBytes, ${PHONE_MIC_FRAME_HEADER_BYTES});
        return out.buffer;
      }

      function handlePcmChunk(int16Buffer, level) {
        if (!isStreaming) return;
        const chunkSamples = int16Buffer.byteLength >> 1;
        const seq = sentSamples;
        sentSamples += chunkSamples;
        if (isMuted) {
          setMeter(0);
          return;
        }
        setMeter(level);
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(encodeSequencedFrame(int16Buffer, seq));
        }
      }

      function createWorkletBlobUrl() {
        const processorCode = \`
          class PhoneMicProcessor extends AudioWorkletProcessor {
            constructor() {
              super();
              this.targetRate = \${TARGET_SAMPLE_RATE};
              this.chunkSamples = \${CHUNK_SAMPLES};
              this.ratio = sampleRate / this.targetRate;
              this.readPos = 0;
              this.pending = new Float32Array(0);
              this.outBuf = new Int16Array(this.chunkSamples);
              this.outIdx = 0;
            }
            process(inputs) {
              const input = inputs[0];
              if (!input || !input[0] || input[0].length === 0) return true;
              const channel = input[0];
              const combined = new Float32Array(this.pending.length + channel.length);
              combined.set(this.pending, 0);
              combined.set(channel, this.pending.length);

              let pos = this.readPos;
              while (pos + 1 < combined.length) {
                const idx = Math.floor(pos);
                const frac = pos - idx;
                const sample = combined[idx] + (combined[idx + 1] - combined[idx]) * frac;
                const clamped = Math.max(-1, Math.min(1, sample));
                this.outBuf[this.outIdx++] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
                pos += this.ratio;

                if (this.outIdx >= this.chunkSamples) {
                  let sumSq = 0;
                  for (let i = 0; i < this.chunkSamples; i++) {
                    const norm = this.outBuf[i] < 0 ? this.outBuf[i] / 0x8000 : this.outBuf[i] / 0x7fff;
                    sumSq += norm * norm;
                  }
                  const rms = Math.sqrt(sumSq / this.chunkSamples);
                  const level = Math.min(1, Math.sqrt(rms));
                  const copy = this.outBuf.slice();
                  this.port.postMessage({ pcm: copy.buffer, level }, [copy.buffer]);
                  this.outIdx = 0;
                }
              }

              const consumed = Math.floor(pos);
              this.pending = combined.subarray(consumed);
              this.readPos = pos - consumed;
              return true;
            }
          }
          registerProcessor('phone-mic-processor', PhoneMicProcessor);
        \`;
        const blob = new Blob([processorCode], { type: 'application/javascript' });
        return URL.createObjectURL(blob);
      }

      async function setupAudioPipeline(stream) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) {
          throw new Error('当前浏览器不支持 Web Audio API');
        }
        audioContext = new AudioCtx({ sampleRate: TARGET_SAMPLE_RATE });
        if (audioContext.state === 'suspended') {
          await audioContext.resume();
        }
        sourceNode = audioContext.createMediaStreamSource(stream);
        silentGain = audioContext.createGain();
        silentGain.gain.value = 0;
        silentGain.connect(audioContext.destination);

        if (audioContext.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
          let blobUrl = null;
          try {
            blobUrl = createWorkletBlobUrl();
            await audioContext.audioWorklet.addModule(blobUrl);
            workletNode = new AudioWorkletNode(audioContext, 'phone-mic-processor');
            workletNode.port.onmessage = (event) => {
              const data = event.data;
              if (data && data.pcm) {
                handlePcmChunk(data.pcm, data.level);
              }
            };
            sourceNode.connect(workletNode);
            workletNode.connect(silentGain);
            URL.revokeObjectURL(blobUrl);
            return;
          } catch (_err) {
            if (blobUrl) URL.revokeObjectURL(blobUrl);
          }
        }

        const ratio = audioContext.sampleRate / TARGET_SAMPLE_RATE;
        let readPos = 0;
        let pending = new Float32Array(0);
        const outBuf = new Int16Array(CHUNK_SAMPLES);
        let outIdx = 0;

        scriptNode = audioContext.createScriptProcessor(2048, 1, 1);
        scriptNode.onaudioprocess = (audioEvent) => {
          const channel = audioEvent.inputBuffer.getChannelData(0);
          const combined = new Float32Array(pending.length + channel.length);
          combined.set(pending, 0);
          combined.set(channel, pending.length);

          let pos = readPos;
          while (pos + 1 < combined.length) {
            const idx = Math.floor(pos);
            const frac = pos - idx;
            const sample = combined[idx] + (combined[idx + 1] - combined[idx]) * frac;
            const clamped = Math.max(-1, Math.min(1, sample));
            outBuf[outIdx++] = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
            pos += ratio;

            if (outIdx >= CHUNK_SAMPLES) {
              let sumSq = 0;
              for (let i = 0; i < CHUNK_SAMPLES; i++) {
                const norm = outBuf[i] < 0 ? outBuf[i] / 0x8000 : outBuf[i] / 0x7fff;
                sumSq += norm * norm;
              }
              const rms = Math.sqrt(sumSq / CHUNK_SAMPLES);
              const level = Math.min(1, Math.sqrt(rms));
              handlePcmChunk(outBuf.slice().buffer, level);
              outIdx = 0;
            }
          }

          const consumed = Math.floor(pos);
          pending = combined.subarray(consumed);
          readPos = pos - consumed;
        };
        sourceNode.connect(scriptNode);
        scriptNode.connect(silentGain);
      }

      function teardownAudioNodes() {
        if (workletNode) {
          try { workletNode.disconnect(); } catch (_err) {}
          workletNode = null;
        }
        if (scriptNode) {
          scriptNode.onaudioprocess = null;
          try { scriptNode.disconnect(); } catch (_err) {}
          scriptNode = null;
        }
        if (sourceNode) {
          try { sourceNode.disconnect(); } catch (_err) {}
          sourceNode = null;
        }
        if (silentGain) {
          try { silentGain.disconnect(); } catch (_err) {}
          silentGain = null;
        }
        if (audioContext) {
          const ctx = audioContext;
          audioContext = null;
          void ctx.close().catch(() => {});
        }
        if (mediaStream) {
          for (const track of mediaStream.getTracks()) {
            track.stop();
          }
          mediaStream = null;
        }
      }

      async function startAudioCapture() {
        showAlert('');
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          showAlert('当前浏览器无法访问麦克风，请确认已通过 HTTPS 打开页面并授予权限');
          return;
        }
        manualDisconnect = false;
        if (!ws || ws.readyState !== WebSocket.OPEN) {
          connectWebSocket();
        }
        try {
          mediaStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1
            },
            video: false
          });
          await setupAudioPipeline(mediaStream);
          sentSamples = 0;
          isStreaming = true;
          isMuted = false;
          startElapsedTimer();
          void requestWakeLock();
          sendState();
          updateUi();
        } catch (err) {
          teardownAudioNodes();
          isStreaming = false;
          stopElapsedTimer();
          const msg = err && err.message ? err.message : '无法获取麦克风权限';
          showAlert('启动麦克风失败：' + msg);
          updateUi();
        }
      }

      function stopAudioCapture(notifyServer) {
        teardownAudioNodes();
        isStreaming = false;
        isMuted = false;
        stopElapsedTimer();
        setMeter(0);
        void releaseWakeLock();
        if (notifyServer) {
          sendState();
        }
        updateUi();
      }

      toggleStreamBtn.addEventListener('click', () => {
        if (isStreaming) {
          stopAudioCapture(true);
        } else {
          void startAudioCapture();
        }
      });

      muteBtn.addEventListener('click', () => {
        if (!isStreaming) return;
        isMuted = !isMuted;
        if (isMuted) {
          setMeter(0);
        }
        sendState();
        updateUi();
      });

      disconnectBtn.addEventListener('click', () => {
        manualDisconnect = true;
        clearReconnectTimer();
        stopAudioCapture(false);
        if (ws) {
          const socket = ws;
          ws = null;
          wsConnected = false;
          try { socket.close(1000, 'manual_disconnect'); } catch (_err) {}
        }
        showAlert('');
        updateUi();
      });

      window.addEventListener('beforeunload', () => {
        manualDisconnect = true;
        stopAudioCapture(false);
        if (ws) {
          try { ws.close(1000, 'page_unload'); } catch (_err) {}
        }
      });

      updateUi();
      if (token) {
        connectWebSocket();
      }
    })();
  </script>
</body>
</html>`
}
