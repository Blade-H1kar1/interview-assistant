import * as React from 'react'
import type { QaStreamEvent } from '@shared/domain'
import { isFloatingOverlayWindow, useAppStore } from '@renderer/store/use-app-store'
import { FloatingOverlayView } from '@renderer/components/floating/FloatingOverlayView'
import { AppSidebar } from '@renderer/components/layout/AppSidebar'
import { KnowledgeBasesView } from '@renderer/components/knowledge/KnowledgeBasesView'
import { ResumesView } from '@renderer/components/resumes/ResumesView'
import { SessionListView } from '@renderer/components/sessions/SessionListView'
import { SessionWorkbenchView } from '@renderer/components/sessions/SessionWorkbenchView'
import { PhoneMicDialog } from '@renderer/components/settings/PhoneMicDialog'
import { SettingsView } from '@renderer/components/settings/SettingsView'
import { TooltipProvider } from '@renderer/components/ui/tooltip'

const Lab = typeof __REPLAY_LAB__ !== 'undefined' && __REPLAY_LAB__
  ? React.lazy(() => import('./lab/Lab')) : null

function hasSidebarShortcutConflict(shortcuts: Record<string, string>): boolean {
  return Object.values(shortcuts).some((acc) => {
    const normalized = acc.trim().toLowerCase().replace(/\s+/g, '')
    return normalized === 'ctrl+[' || normalized === 'commandorcontrol+[' || normalized === 'control+['
  })
}

export function App(): React.JSX.Element {
  const [labOpen, setLabOpen] = React.useState(false)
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
    voiceprintProfile,
    voiceprintDownloadProgress,
    phoneMicStatus,
    phoneMicDialogOpen,
    phoneMicNotice,
    audioCaptureStatus,
    turnPhase,
    audioLevels,
    asrReconnectNotice,
    asrError,
    interimTranscripts,
    sessions,
    activeSessionDetail,
    streamingQa,
    pendingQa,
    resumes,
    knowledgeBases,
    knowledgeDocumentsByKbId,
    bootstrap,
    setActiveNav,
    clearError,
    clearAsrError,
    clearShortcutNotice,
    setPhoneMicDialogOpen,
    clearPhoneMicNotice,
    handlePhoneMicEvent,
    selectPhoneMicAddress,
    refreshPhoneMicNetworks,
    resetPhoneMicToken,
    disconnectPhoneMicClient,
    updateSettings,
    setWindowMode,
    setFloatingClickThrough,
    triggerScreenshotQa,
    handleDesktopEvent,
    updateLlmConfig,
    testLlmConnection,
    testOfflineCli,
    updateAsrConfig,
    testAsrConnection,
    enrollVoiceprint,
    selectVoiceprint,
    deleteVoiceprint,
    updateVoiceprintThreshold,
    verifyVoiceprint,
    importVoiceprintModelFromDialog,
    downloadVoiceprintModel,
    deleteVoiceprintModel,
    handleVoiceprintDownloadProgress,
    startAudioCapture,
    stopAudioCapture,
    handleTranscriptStreamEvent,
    openSession,
    closeSession,
    createSession,
    updateSession,
    deleteSession,
    exportSessionMarkdown,
    askQuestion,
    quickAnswer,
    deleteQaRecord,
    deleteTranscriptSegment,
    updateTranscriptSegmentSpeaker,
    handleQaStreamEvent,
    pickAndInspectDocumentFiles,
    createResume,
    importResumeFile,
    updateResume,
    deleteResume,
    createKnowledgeBase,
    updateKnowledgeBase,
    deleteKnowledgeBase,
    loadKnowledgeDocuments,
    createKnowledgeDocument,
    importKnowledgeDocumentFiles,
    updateKnowledgeDocument,
    toggleDocumentPin,
    deleteKnowledgeDocument,
    enrichKnowledgeDocument,
    extractHotwords
  } = useAppStore()

  const qaCheckingSessionId = pendingQa?.sessionId ?? null

  React.useEffect(() => {
    if (!window.interviewAssist) return
    let queued: QaStreamEvent[] | null = []
    const unsubscribe = window.interviewAssist.onQaStreamEvent((event) => {
      if (queued) queued.push(event)
      else handleQaStreamEvent(event)
    })
    void bootstrap().then(() => {
      queued?.forEach(handleQaStreamEvent)
      queued = null
    })
    return () => {
      queued = null
      unsubscribe()
    }
  }, [bootstrap, handleQaStreamEvent])

  React.useEffect(() => {
    if (!window.interviewAssist) return
    return window.interviewAssist.onTranscriptStreamEvent(handleTranscriptStreamEvent)
  }, [handleTranscriptStreamEvent])

  React.useEffect(() => {
    if (!window.interviewAssist) return
    return window.interviewAssist.onDesktopEvent(handleDesktopEvent)
  }, [handleDesktopEvent])

  React.useEffect(() => {
    if (!window.interviewAssist) return
    return window.interviewAssist.onVoiceprintDownloadProgress(handleVoiceprintDownloadProgress)
  }, [handleVoiceprintDownloadProgress])

  React.useEffect(() => {
    if (!window.interviewAssist) return
    return window.interviewAssist.onPhoneMicEvent(handlePhoneMicEvent)
  }, [handlePhoneMicEvent])

  React.useEffect(() => {
    if (phoneMicNotice?.kind !== 'autoSwitched') return
    const timer = window.setTimeout(() => {
      clearPhoneMicNotice()
    }, 5000)
    return () => window.clearTimeout(timer)
  }, [phoneMicNotice, clearPhoneMicNotice])

  React.useEffect(() => {
    const root = document.documentElement
    root.classList.toggle('dark', settings.theme === 'dark')
    root.classList.toggle('floating-window', isFloating)
    const scale = settings.uiFontScale || 1
    root.style.setProperty('--ui-font-scale', String(scale))
    root.style.zoom = String(scale)
  }, [settings.theme, settings.uiFontScale, isFloating])

  const hasActiveSession = Boolean(activeSessionDetail)
  const [sidebarCollapsed, setSidebarCollapsed] = React.useState(false)
  const prevHasActiveSessionRef = React.useRef(hasActiveSession)

  React.useEffect(() => {
    if (prevHasActiveSessionRef.current !== hasActiveSession) {
      setSidebarCollapsed(hasActiveSession)
      prevHasActiveSessionRef.current = hasActiveSession
    }
  }, [hasActiveSession])

  React.useEffect(() => {
    if (isFloating) return
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (
        !event.ctrlKey ||
        event.altKey ||
        event.shiftKey ||
        event.metaKey ||
        (event.key !== '[' && event.code !== 'BracketLeft')
      ) {
        return
      }
      if (hasSidebarShortcutConflict(settings.shortcuts)) return
      event.preventDefault()
      setSidebarCollapsed((prev) => !prev)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [isFloating, settings.shortcuts])

  if (isFloating) {
    return (
      <TooltipProvider delayDuration={250}>
        <FloatingOverlayView
          detail={activeSessionDetail}
          settings={settings}
          desktopWindowState={desktopWindowState}
          llmConfig={llmConfig}
          asrConfig={asrConfig}
          audioCaptureStatus={audioCaptureStatus}
          turnPhase={turnPhase}
          interimTranscripts={interimTranscripts}
          streamingQa={streamingQa}
          qaCheckingSessionId={qaCheckingSessionId}
          error={error}
          shortcutNotice={shortcutNotice}
          onClearError={clearError}
          onClearShortcutNotice={clearShortcutNotice}
          onReturnToMain={() => setWindowMode('main')}
          onSetFloatingClickThrough={setFloatingClickThrough}
          onQuickAnswer={quickAnswer}
          onScreenshotQa={triggerScreenshotQa}
          onStartAudioCapture={startAudioCapture}
          onStopAudioCapture={stopAudioCapture}
          onUpdateSettings={updateSettings}
        />
      </TooltipProvider>
    )
  }

  function renderMainContent(): React.JSX.Element {
    if (!window.interviewAssist) {
      return (
        <div className="flex h-full items-center justify-center p-8 text-center">
          <div className="max-w-md rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              请在桌面客户端中使用
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
              当前处于普通浏览器环境，请切换至已启动的「面试助手」桌面窗口使用完整功能。
            </p>
          </div>
        </div>
      )
    }

    if (!initialized) {
      return (
        <div className="flex h-full items-center justify-center text-xs text-[var(--text-muted)]">
          正在加载…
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
            audioLevels={audioLevels}
            asrReconnectNotice={asrReconnectNotice}
            asrError={asrError}
            interimTranscripts={interimTranscripts}
            streamingQa={streamingQa}
            qaCheckingSessionId={qaCheckingSessionId}
            busy={busy}
            onBack={closeSession}
            onOpenSettings={() => setActiveNav('settings')}
            onUpdateSettings={updateSettings}
            onUpdateSession={updateSession}
            onAskQuestion={askQuestion}
            onQuickAnswer={quickAnswer}
            onDeleteQaRecord={deleteQaRecord}
            onDeleteTranscriptSegment={deleteTranscriptSegment}
            onUpdateTranscriptSegmentSpeaker={updateTranscriptSegmentSpeaker}
            onTriggerScreenshotQa={triggerScreenshotQa}
            onExportSessionMarkdown={exportSessionMarkdown}
            onEnterFloatingMode={(sessionId) => setWindowMode('floating', sessionId)}
            onStartAudioCapture={startAudioCapture}
            onStopAudioCapture={stopAudioCapture}
            onClearAsrError={clearAsrError}
          />
        )
      }

      return (
        <SessionListView
          sessions={sessions}
          resumes={resumes}
          knowledgeBases={knowledgeBases}
          audioCaptureStatus={audioCaptureStatus}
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
          onExtractSessionHotwords={(sessionId) => extractHotwords('session', sessionId)}
        />
      )
    }

    if (activeNav === 'resumes') {
      return (
        <ResumesView
          resumes={resumes}
          busy={busy}
          onCreateResume={createResume}
          onPickAndInspectFiles={pickAndInspectDocumentFiles}
          onImportResumeFile={importResumeFile}
          onUpdateResume={updateResume}
          onDeleteResume={deleteResume}
          onExtractHotwords={(resumeId) => extractHotwords('resume', resumeId)}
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
          onPickAndInspectFiles={pickAndInspectDocumentFiles}
          onImportDocumentFiles={importKnowledgeDocumentFiles}
          onUpdateDocument={updateKnowledgeDocument}
          onToggleDocumentPin={toggleDocumentPin}
          onDeleteDocument={deleteKnowledgeDocument}
          onEnrichDocument={enrichKnowledgeDocument}
          onExtractHotwords={(kbId) => extractHotwords('knowledgeBase', kbId)}
        />
      )
    }

    return (
      <SettingsView
        settings={settings}
        desktopWindowState={desktopWindowState}
        llmConfig={llmConfig}
        asrConfig={asrConfig}
        voiceprintProfile={voiceprintProfile}
        voiceprintDownloadProgress={voiceprintDownloadProgress}
        onUpdateSettings={updateSettings}
        onUpdateLlmConfig={updateLlmConfig}
        onTestLlmConnection={testLlmConnection}
        onTestOfflineCli={testOfflineCli}
        onUpdateAsrConfig={updateAsrConfig}
        onTestAsrConnection={testAsrConnection}
        onEnrollVoiceprint={enrollVoiceprint}
        onSelectVoiceprint={selectVoiceprint}
        onDeleteVoiceprint={deleteVoiceprint}
        onUpdateVoiceprintThreshold={updateVoiceprintThreshold}
        onVerifyVoiceprint={verifyVoiceprint}
        onImportVoiceprintModel={importVoiceprintModelFromDialog}
        onDownloadVoiceprintModel={downloadVoiceprintModel}
        onDeleteVoiceprintModel={deleteVoiceprintModel}
      />
    )
  }

  if (labOpen && Lab && window.replayLab) {
    return (
      <TooltipProvider delayDuration={250}>
        <React.Suspense fallback={<div>正在加载测试工作台…</div>}>
          <Lab bridge={window.replayLab} onClose={() => setLabOpen(false)} />
        </React.Suspense>
      </TooltipProvider>
    )
  }

  return (
    <TooltipProvider delayDuration={250}>
      <div className="flex h-full w-full overflow-hidden bg-[var(--bg-sidebar)] text-[var(--text-primary)]">
        <AppSidebar
          onLab={Lab && window.replayLab ? () => setLabOpen(true) : undefined}
          activeNav={activeNav}
          collapsed={sidebarCollapsed}
          onSelectNav={setActiveNav}
          onToggleCollapse={() => setSidebarCollapsed((prev) => !prev)}
        />

        <div className="flex min-w-0 flex-1 p-2">
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-canvas)] [box-shadow:var(--shadow-inset)]">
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
            {phoneMicNotice && (
              <div
                role={phoneMicNotice.kind === 'disconnectedFallback' ? 'alert' : 'status'}
                className={
                  phoneMicNotice.kind === 'disconnectedFallback'
                    ? 'flex items-center justify-between gap-3 border-b border-[var(--danger)]/30 bg-[var(--danger-soft)] px-5 py-2 text-xs text-[var(--danger)]'
                    : 'flex items-center justify-between gap-3 border-b border-[var(--accent)]/25 bg-[var(--accent-soft)] px-5 py-2 text-xs text-[var(--accent)]'
                }
              >
                <span>{phoneMicNotice.message}</span>
                <div className="flex shrink-0 items-center gap-3">
                  {phoneMicNotice.kind === 'disconnectedFallback' && (
                    <button
                      type="button"
                      onClick={() => {
                        clearPhoneMicNotice()
                        setPhoneMicDialogOpen(true)
                      }}
                      className="font-medium underline cursor-pointer"
                    >
                      重新连接
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={clearPhoneMicNotice}
                    className="font-medium underline cursor-pointer"
                  >
                    {phoneMicNotice.kind === 'disconnectedFallback' ? '关闭' : '知道了'}
                  </button>
                </div>
              </div>
            )}
            <div className="min-h-0 flex-1 overflow-hidden">{renderMainContent()}</div>
          </div>
        </div>
      </div>

      <PhoneMicDialog
        open={phoneMicDialogOpen}
        status={phoneMicStatus}
        onOpenChange={setPhoneMicDialogOpen}
        onSelectAddress={selectPhoneMicAddress}
        onRefreshNetworks={refreshPhoneMicNetworks}
        onResetToken={resetPhoneMicToken}
        onDisconnectClient={disconnectPhoneMicClient}
      />
    </TooltipProvider>
  )
}
