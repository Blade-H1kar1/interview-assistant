import * as React from 'react'
import { useAppStore } from '@renderer/store/use-app-store'
import { AppSidebar } from '@renderer/components/layout/AppSidebar'
import { SessionListView } from '@renderer/components/sessions/SessionListView'
import { SessionWorkbenchView } from '@renderer/components/sessions/SessionWorkbenchView'
import { SettingsView } from '@renderer/components/settings/SettingsView'
import { ModulePlaceholderView } from '@renderer/components/common/ModulePlaceholderView'

export function App(): React.JSX.Element {
  const {
    initialized,
    busy,
    error,
    activeNav,
    settings,
    llmConfig,
    sessions,
    activeSessionDetail,
    streamingQa,
    bootstrap,
    setActiveNav,
    clearError,
    updateSettings,
    updateLlmConfig,
    testLlmConnection,
    openSession,
    closeSession,
    createSession,
    updateSession,
    endSession,
    resumeSession,
    deleteSession,
    askQuestion,
    handleQaStreamEvent
  } = useAppStore()

  React.useEffect(() => {
    if (!window.interviewAssist) return
    void bootstrap()
  }, [bootstrap])

  React.useEffect(() => {
    if (!window.interviewAssist) return
    return window.interviewAssist.onQaStreamEvent(handleQaStreamEvent)
  }, [handleQaStreamEvent])

  React.useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', settings.theme === 'dark')
  }, [settings.theme])

  function renderMainContent(): React.JSX.Element {
    if (!window.interviewAssist) {
      return (
        <div className="flex h-full items-center justify-center p-8 text-center">
          <div className="max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              请在 Electron 桌面窗口中使用
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              未检测到桌面端 Preload IPC 桥接（window.interviewAssist）。请查看任务栏中已启动的
              Interview Assist 桌面客户端窗口，而不是在普通浏览器中直接打开 localhost 页面。
            </p>
          </div>
        </div>
      )
    }

    if (!initialized) {
      return (
        <div className="flex h-full items-center justify-center text-sm text-[var(--text-muted)]">
          正在加载本地数据…
        </div>
      )
    }

    if (activeNav === 'interviews') {
      if (activeSessionDetail) {
        return (
          <SessionWorkbenchView
            detail={activeSessionDetail}
            settings={settings}
            llmConfig={llmConfig}
            streamingQa={streamingQa}
            busy={busy}
            onBack={closeSession}
            onOpenSettings={() => setActiveNav('settings')}
            onUpdateSettings={updateSettings}
            onUpdateSession={updateSession}
            onEndSession={endSession}
            onResumeSession={resumeSession}
            onAskQuestion={askQuestion}
          />
        )
      }

      return (
        <SessionListView
          sessions={sessions}
          busy={busy}
          onQuickStart={async () => {
            await createSession()
          }}
          onCreateSession={async (values) => {
            await createSession(values)
          }}
          onUpdateSession={updateSession}
          onOpenSession={openSession}
          onDeleteSession={deleteSession}
        />
      )
    }

    if (activeNav === 'resumes') {
      return (
        <ModulePlaceholderView
          title="简历"
          subtitle="全局维护个人简历文档，供面试会话按需关联。"
          description="简历导入（PDF / Markdown）与纯文本编辑管理将在后续版本接入，当前可先直接创建并管理面试会话。"
        />
      )
    }

    if (activeNav === 'knowledgeBases') {
      return (
        <ModulePlaceholderView
          title="知识库"
          subtitle="按主题分组管理个人备考与项目知识文档，支持本地毫秒级检索。"
          description="知识库分组、知识文档导入与本地 FTS5/BM25 检索将在后续版本接入。"
        />
      )
    }

    return (
      <SettingsView
        settings={settings}
        llmConfig={llmConfig}
        onUpdateSettings={updateSettings}
        onUpdateLlmConfig={updateLlmConfig}
        onTestLlmConnection={testLlmConnection}
      />
    )
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <AppSidebar
        activeNav={activeNav}
        settings={settings}
        onSelectNav={setActiveNav}
        onToggleContentProtection={(enabled) =>
          void updateSettings({ contentProtectionEnabled: enabled })
        }
        onToggleAlwaysOnTop={(enabled) => void updateSettings({ alwaysOnTop: enabled })}
      />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {error && (
          <div
            role="alert"
            className="flex items-center justify-between border-b border-[var(--danger)]/30 bg-[var(--danger-soft)] px-5 py-2 text-xs text-[var(--danger)]"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={clearError}
              className="font-medium underline cursor-pointer"
            >
              关闭
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-hidden">{renderMainContent()}</div>
      </div>
    </div>
  )
}
