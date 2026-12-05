import * as React from 'react'
import { isFloatingOverlayWindow, useAppStore } from '@renderer/store/use-app-store'
import { FloatingOverlayView } from '@renderer/components/floating/FloatingOverlayView'
import { AppSidebar } from '@renderer/components/layout/AppSidebar'
import { KnowledgeBasesView } from '@renderer/components/knowledge/KnowledgeBasesView'
import { ResumesView } from '@renderer/components/resumes/ResumesView'
import { SessionListView } from '@renderer/components/sessions/SessionListView'
import { SessionWorkbenchView } from '@renderer/components/sessions/SessionWorkbenchView'
import { SettingsView } from '@renderer/components/settings/SettingsView'

export function App(): React.JSX.Element {
  const isFloating = React.useMemo(() => isFloatingOverlayWindow(), [])
  const {
    initialized,
    busy,
    error,
    shortcutNotice,
    activeNav,
    settings,
    desktopWindowState,
    llmConfig,
    asrConfig,
    audioCaptureStatus,
    interimTranscripts,
    sessions,
    activeSessionDetail,
    streamingQa,
    resumes,
    knowledgeBases,
    knowledgeDocumentsByKbId,
    bootstrap,
    setActiveNav,
    clearError,
    clearShortcutNotice,
    updateSettings,
    setWindowMode,
    triggerScreenshotQa,
    handleDesktopEvent,
    updateLlmConfig,
    testLlmConnection,
    updateAsrConfig,
    testAsrConnection,
    startAudioCapture,
    stopAudioCapture,
    handleTranscriptStreamEvent,
    openSession,
    closeSession,
    createSession,
    updateSession,
    endSession,
    resumeSession,
    deleteSession,
    exportSessionMarkdown,
    askQuestion,
    quickAnswer,
    deleteQaRecord,
    deleteTranscriptSegment,
    handleQaStreamEvent,
    createResume,
    importResumeFromDialog,
    updateResume,
    deleteResume,
    createKnowledgeBase,
    updateKnowledgeBase,
    deleteKnowledgeBase,
    loadKnowledgeDocuments,
    createKnowledgeDocument,
    importKnowledgeDocumentsFromDialog,
    updateKnowledgeDocument,
    deleteKnowledgeDocument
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
    if (!window.interviewAssist) return
    return window.interviewAssist.onTranscriptStreamEvent(handleTranscriptStreamEvent)
  }, [handleTranscriptStreamEvent])

  React.useEffect(() => {
    if (!window.interviewAssist) return
    return window.interviewAssist.onDesktopEvent(handleDesktopEvent)
  }, [handleDesktopEvent])

  React.useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', settings.theme === 'dark')
    root.classList.toggle('floating-window', isFloating)
  }, [settings.theme, isFloating])

  if (isFloating) {
    return (
      <FloatingOverlayView
        detail={activeSessionDetail}
        settings={settings}
        llmConfig={llmConfig}
        asrConfig={asrConfig}
        audioCaptureStatus={audioCaptureStatus}
        interimTranscripts={interimTranscripts}
        streamingQa={streamingQa}
        busy={busy}
        error={error}
        shortcutNotice={shortcutNotice}
        onClearError={clearError}
        onClearShortcutNotice={clearShortcutNotice}
        onReturnToMain={() => setWindowMode('main')}
        onEndSession={endSession}
        onQuickAnswer={quickAnswer}
        onScreenshotQa={triggerScreenshotQa}
        onStartAudioCapture={startAudioCapture}
        onStopAudioCapture={stopAudioCapture}
        onUpdateSettings={updateSettings}
      />
    )
  }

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
            resumes={resumes}
            knowledgeBases={knowledgeBases}
            settings={settings}
            llmConfig={llmConfig}
            asrConfig={asrConfig}
            audioCaptureStatus={audioCaptureStatus}
            interimTranscripts={interimTranscripts}
            streamingQa={streamingQa}
            busy={busy}
            onBack={closeSession}
            onOpenSettings={() => setActiveNav('settings')}
            onUpdateSettings={updateSettings}
            onUpdateSession={updateSession}
            onEndSession={endSession}
            onResumeSession={resumeSession}
            onAskQuestion={askQuestion}
            onQuickAnswer={quickAnswer}
            onDeleteQaRecord={deleteQaRecord}
            onDeleteTranscriptSegment={deleteTranscriptSegment}
            onTriggerScreenshotQa={triggerScreenshotQa}
            onExportSessionMarkdown={exportSessionMarkdown}
            onEnterFloatingMode={(sessionId) => setWindowMode('floating', sessionId)}
            onStartAudioCapture={startAudioCapture}
            onStopAudioCapture={stopAudioCapture}
          />
        )
      }

      return (
        <SessionListView
          sessions={sessions}
          resumes={resumes}
          knowledgeBases={knowledgeBases}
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
        <ResumesView
          resumes={resumes}
          busy={busy}
          onCreateResume={createResume}
          onImportResume={importResumeFromDialog}
          onUpdateResume={updateResume}
          onDeleteResume={deleteResume}
        />
      )
    }

    if (activeNav === 'knowledgeBases') {
      return (
        <KnowledgeBasesView
          knowledgeBases={knowledgeBases}
          documentsByKbId={knowledgeDocumentsByKbId}
          busy={busy}
          onLoadDocuments={loadKnowledgeDocuments}
          onCreateKnowledgeBase={createKnowledgeBase}
          onUpdateKnowledgeBase={updateKnowledgeBase}
          onDeleteKnowledgeBase={deleteKnowledgeBase}
          onCreateDocument={createKnowledgeDocument}
          onImportDocuments={importKnowledgeDocumentsFromDialog}
          onUpdateDocument={updateKnowledgeDocument}
          onDeleteDocument={deleteKnowledgeDocument}
        />
      )
    }

    return (
      <SettingsView
        settings={settings}
        desktopWindowState={desktopWindowState}
        llmConfig={llmConfig}
        asrConfig={asrConfig}
        onUpdateSettings={updateSettings}
        onUpdateLlmConfig={updateLlmConfig}
        onTestLlmConnection={testLlmConnection}
        onUpdateAsrConfig={updateAsrConfig}
        onTestAsrConnection={testAsrConnection}
      />
    )
  }

  const isWorkbenchOpen = activeNav === 'interviews' && Boolean(activeSessionDetail)

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {!isWorkbenchOpen && (
        <AppSidebar
          activeNav={activeNav}
          settings={settings}
          onSelectNav={setActiveNav}
          onToggleContentProtection={(enabled) =>
            void updateSettings({ contentProtectionEnabled: enabled })
          }
          onToggleAlwaysOnTop={(enabled) => void updateSettings({ alwaysOnTop: enabled })}
        />
      )}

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
        {shortcutNotice && (
          <div className="flex items-center justify-between border-b border-[var(--accent)]/25 bg-[var(--accent-soft)] px-5 py-2 text-xs text-[var(--accent)]">
            <span>{shortcutNotice}</span>
            <button
              type="button"
              onClick={clearShortcutNotice}
              className="font-medium underline cursor-pointer"
            >
              知道了
            </button>
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-hidden">{renderMainContent()}</div>
      </div>
    </div>
  )
}
