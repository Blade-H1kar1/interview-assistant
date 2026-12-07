import { writeFile } from 'node:fs/promises'
import { BrowserWindow, desktopCapturer, dialog, globalShortcut, safeStorage, screen } from 'electron'
import {
  DEFAULT_FLOATING_BOUNDS,
  DEFAULT_FLOATING_OPACITY,
  MAX_FLOATING_OPACITY,
  MIN_FLOATING_OPACITY,
  ShortcutActionSchema,
  type FloatingWindowBounds,
  type GlobalShortcuts,
  type ShortcutAction,
  type WindowMode
} from '@shared/domain'
import type {
  CapturedScreenImage,
  DesktopHostPort,
  ShortcutRegistrationResult
} from '../core/ports'

const SHORTCUT_ACTIONS: readonly ShortcutAction[] = ShortcutActionSchema.options

type FloatingWindowFactory = (options: {
  bounds: FloatingWindowBounds
  opacity: number
  contentProtectionEnabled: boolean
}) => BrowserWindow

function clampOpacity(value: number): number {
  return Math.min(MAX_FLOATING_OPACITY, Math.max(MIN_FLOATING_OPACITY, value))
}

function resolveSafeFloatingBounds(bounds: FloatingWindowBounds): FloatingWindowBounds {
  const width = Math.max(320, Math.round(bounds.width))
  const height = Math.max(180, Math.round(bounds.height))

  if (bounds.x !== undefined && bounds.y !== undefined) {
    const displays = screen.getAllDisplays()
    const isVisible = displays.some((display) => {
      const area = display.workArea
      return (
        bounds.x! + width > area.x + 40 &&
        bounds.x! < area.x + area.width - 40 &&
        bounds.y! + height > area.y + 40 &&
        bounds.y! < area.y + area.height - 40
      )
    })
    if (isVisible) {
      return { x: Math.round(bounds.x), y: Math.round(bounds.y), width, height }
    }
  }

  const primary = screen.getPrimaryDisplay().workArea
  return {
    x: Math.round(primary.x + Math.max(24, primary.width - width - 32)),
    y: Math.round(primary.y + 48),
    width,
    height
  }
}

export class ElectronDesktopHost implements DesktopHostPort {
  private mainWindow: BrowserWindow | null = null
  private floatingWindow: BrowserWindow | null = null
  private floatingWindowFactory: FloatingWindowFactory | null = null
  private contentProtectionEnabled = true
  private alwaysOnTop = false
  private windowMode: WindowMode = 'main'
  private windowHidden = false
  private floatingOpacity = DEFAULT_FLOATING_OPACITY
  private floatingIgnoreMouseEvents = false
  private floatingIgnoreMouseEventsApplied = false
  private floatingBounds: FloatingWindowBounds = { ...DEFAULT_FLOATING_BOUNDS }
  private boundsListeners = new Set<(bounds: FloatingWindowBounds) => void>()
  private boundsEmitTimer: ReturnType<typeof setTimeout> | null = null
  private suppressBoundsEvents = false

  setFloatingWindowFactory(factory: FloatingWindowFactory): void {
    this.floatingWindowFactory = factory
  }

  attachMainWindow(window: BrowserWindow | null): void {
    this.mainWindow = window
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setContentProtection(this.contentProtectionEnabled)
      this.mainWindow.setAlwaysOnTop(this.alwaysOnTop)
    }
  }

  attachFloatingWindow(window: BrowserWindow | null): void {
    this.floatingWindow = window
    if (!this.floatingWindow || this.floatingWindow.isDestroyed()) {
      return
    }

    this.floatingWindow.setContentProtection(this.contentProtectionEnabled)
    this.floatingWindow.setOpacity(this.floatingOpacity)
    this.floatingWindow.setAlwaysOnTop(true, 'screen-saver')

    const scheduleEmitBounds = (): void => {
      if (this.suppressBoundsEvents || !this.floatingWindow || this.floatingWindow.isDestroyed()) {
        return
      }
      if (this.boundsEmitTimer) {
        clearTimeout(this.boundsEmitTimer)
      }
      this.boundsEmitTimer = setTimeout(() => {
        this.boundsEmitTimer = null
        if (!this.floatingWindow || this.floatingWindow.isDestroyed()) return
        const current = this.floatingWindow.getBounds()
        this.floatingBounds = {
          x: current.x,
          y: current.y,
          width: current.width,
          height: current.height
        }
        for (const listener of this.boundsListeners) {
          listener({ ...this.floatingBounds })
        }
      }, 200)
    }

    this.floatingWindow.on('moved', scheduleEmitBounds)
    this.floatingWindow.on('resized', scheduleEmitBounds)
    this.floatingWindow.on('closed', () => {
      if (this.boundsEmitTimer) {
        clearTimeout(this.boundsEmitTimer)
        this.boundsEmitTimer = null
      }
      this.floatingWindow = null
      this.floatingIgnoreMouseEventsApplied = false
    })
  }

  destroyFloatingWindow(): void {
    if (this.boundsEmitTimer) {
      clearTimeout(this.boundsEmitTimer)
      this.boundsEmitTimer = null
    }
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      this.floatingWindow.destroy()
    }
    this.floatingWindow = null
    this.floatingIgnoreMouseEventsApplied = false
  }

  setContentProtection(enabled: boolean): void {
    this.contentProtectionEnabled = enabled
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setContentProtection(enabled)
    }
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      this.floatingWindow.setContentProtection(enabled)
    }
  }

  setAlwaysOnTop(enabled: boolean): void {
    this.alwaysOnTop = enabled
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setAlwaysOnTop(enabled)
    }
  }

  setFloatingOpacity(opacity: number): void {
    this.floatingOpacity = clampOpacity(opacity)
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      this.floatingWindow.setOpacity(this.floatingOpacity)
    }
  }

  private applyFloatingIgnoreMouseEvents(floating: BrowserWindow): void {
    if (this.floatingIgnoreMouseEvents === this.floatingIgnoreMouseEventsApplied) {
      return
    }
    if (this.floatingIgnoreMouseEvents) {
      floating.setIgnoreMouseEvents(true, { forward: true })
      this.floatingIgnoreMouseEventsApplied = true
    } else {
      floating.setIgnoreMouseEvents(false)
      this.floatingIgnoreMouseEventsApplied = false
    }
  }

  setFloatingIgnoreMouseEvents(enabled: boolean): void {
    this.floatingIgnoreMouseEvents = Boolean(enabled)
    if (
      this.windowMode === 'floating' &&
      this.floatingWindow &&
      !this.floatingWindow.isDestroyed()
    ) {
      this.applyFloatingIgnoreMouseEvents(this.floatingWindow)
    }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setIgnoreMouseEvents(false)
    }
  }

  setFloatingBounds(bounds: FloatingWindowBounds): void {
    this.floatingBounds = { ...bounds }
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      const safe = resolveSafeFloatingBounds(bounds)
      this.suppressBoundsEvents = true
      try {
        this.floatingWindow.setBounds({
          x: safe.x!,
          y: safe.y!,
          width: safe.width,
          height: safe.height
        })
      } finally {
        this.suppressBoundsEvents = false
      }
    }
  }

  setFloatingContentHeight(desiredHeight: number): void {
    if (!this.floatingWindow || this.floatingWindow.isDestroyed()) return
    if (!Number.isFinite(desiredHeight)) return

    const current = this.floatingWindow.getBounds()
    const display = screen.getDisplayMatching(current)
    const workArea = display.workArea
    const maxHeight = Math.max(280, Math.min(760, Math.floor(workArea.height * 0.78)))
    const targetHeight = Math.max(180, Math.min(maxHeight, Math.ceil(desiredHeight)))

    if (Math.abs(targetHeight - current.height) < 2) return

    const maxBottom = workArea.y + workArea.height
    const nextY =
      current.y + targetHeight > maxBottom
        ? Math.max(workArea.y, maxBottom - targetHeight)
        : current.y

    this.suppressBoundsEvents = true
    try {
      this.floatingWindow.setBounds(
        {
          x: Math.round(current.x),
          y: Math.round(nextY),
          width: Math.round(current.width),
          height: Math.round(targetHeight)
        },
        false
      )
    } finally {
      this.suppressBoundsEvents = false
    }
  }

  onFloatingBoundsChanged(listener: (bounds: FloatingWindowBounds) => void): () => void {
    this.boundsListeners.add(listener)
    return () => {
      this.boundsListeners.delete(listener)
    }
  }

  private ensureFloatingWindow(): BrowserWindow | null {
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      return this.floatingWindow
    }
    if (!this.floatingWindowFactory) {
      return null
    }
    const safeBounds = resolveSafeFloatingBounds(this.floatingBounds)
    const win = this.floatingWindowFactory({
      bounds: safeBounds,
      opacity: this.floatingOpacity,
      contentProtectionEnabled: this.contentProtectionEnabled
    })
    this.attachFloatingWindow(win)
    return win
  }

  private showFloatingWindow(): void {
    const floating = this.ensureFloatingWindow()
    if (floating && !floating.isDestroyed()) {
      floating.setContentProtection(this.contentProtectionEnabled)
      floating.setOpacity(this.floatingOpacity)
      floating.setAlwaysOnTop(true, 'screen-saver')
      this.applyFloatingIgnoreMouseEvents(floating)
      this.revealFloatingWhenReady(floating)
    }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setIgnoreMouseEvents(false)
      this.mainWindow.hide()
    }
  }

  private revealFloatingWhenReady(floating: BrowserWindow): void {
    if (!floating.webContents.isLoading()) {
      floating.showInactive()
      return
    }
    floating.once('ready-to-show', () => {
      if (!this.windowHidden && this.windowMode === 'floating' && !floating.isDestroyed()) {
        this.applyFloatingIgnoreMouseEvents(floating)
        floating.showInactive()
      }
    })
  }

  private showMainWindow(): void {
    if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      if (this.floatingIgnoreMouseEventsApplied) {
        this.floatingWindow.setIgnoreMouseEvents(false)
        this.floatingIgnoreMouseEventsApplied = false
      }
      this.floatingWindow.hide()
    }
    if (!this.mainWindow || this.mainWindow.isDestroyed()) {
      return
    }
    this.mainWindow.setIgnoreMouseEvents(false)
    if (this.mainWindow.isMinimized()) {
      this.mainWindow.restore()
    }
    this.mainWindow.show()
    this.mainWindow.focus()
  }

  private applyVisibility(): void {
    if (this.windowHidden) {
      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.hide()
      }
      if (this.floatingWindow && !this.floatingWindow.isDestroyed()) {
        this.floatingWindow.hide()
      }
      return
    }

    if (this.windowMode === 'floating') {
      this.showFloatingWindow()
      return
    }

    this.showMainWindow()
  }

  setWindowMode(mode: WindowMode): void {
    this.windowMode = mode
    this.applyVisibility()
  }

  setWindowHidden(hidden: boolean): void {
    this.windowHidden = hidden
    this.applyVisibility()
  }

  registerGlobalShortcuts(
    shortcuts: GlobalShortcuts,
    onTrigger: (action: ShortcutAction) => void
  ): ShortcutRegistrationResult {
    globalShortcut.unregisterAll()
    const registered: Partial<Record<ShortcutAction, boolean>> = {}
    const errors: Partial<Record<ShortcutAction, string>> = {}

    for (const action of SHORTCUT_ACTIONS) {
      const accelerator = shortcuts[action].trim()
      if (!accelerator) {
        registered[action] = false
        continue
      }
      try {
        const ok = globalShortcut.register(accelerator, () => {
          onTrigger(action)
        })
        registered[action] = ok
        if (!ok) {
          errors[action] = `快捷键 ${accelerator} 注册失败，可能已被其他应用占用`
        }
      } catch (err) {
        registered[action] = false
        const detail = err instanceof Error ? err.message : '格式无效'
        errors[action] = `快捷键 ${accelerator} 无效：${detail}`
      }
    }

    return { registered, errors }
  }

  unregisterAllShortcuts(): void {
    globalShortcut.unregisterAll()
  }

  encryptSecret(plainText: string): Buffer {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows 系统安全存储当前不可用，无法加密保存密钥')
    }
    return safeStorage.encryptString(plainText)
  }

  decryptSecret(cipherBuffer: Buffer): string {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error('Windows 系统安全存储当前不可用，无法解密密钥')
    }
    return safeStorage.decryptString(cipherBuffer)
  }

  private getActiveWindow(): BrowserWindow | null {
    if (this.windowMode === 'floating' && this.floatingWindow && !this.floatingWindow.isDestroyed()) {
      return this.floatingWindow
    }
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      return this.mainWindow
    }
    return null
  }

  async pickDocumentFiles(options?: { title?: string; multi?: boolean }): Promise<string[]> {
    const properties: Array<'openFile' | 'multiSelections'> = ['openFile']
    if (options?.multi) {
      properties.push('multiSelections')
    }
    const dialogOptions = {
      title: options?.title ?? '选择 PDF 或 Markdown 文件',
      properties,
      filters: [{ name: 'PDF / Markdown 文件', extensions: ['pdf', 'md'] }]
    }
    const targetWindow = this.getActiveWindow()

    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions)

    return result.canceled ? [] : result.filePaths
  }

  async captureScreen(): Promise<CapturedScreenImage> {
    // Allow DWM a brief moment to finish hiding the window before grabbing screen frame
    await new Promise((resolve) => setTimeout(resolve, 140))

    const referenceWindow = this.getActiveWindow()

    const targetDisplay = referenceWindow
      ? screen.getDisplayMatching(referenceWindow.getBounds())
      : screen.getPrimaryDisplay()

    const rawWidth = Math.round(targetDisplay.size.width * targetDisplay.scaleFactor)
    const rawHeight = Math.round(targetDisplay.size.height * targetDisplay.scaleFactor)
    const maxEdge = 1920
    const scale = Math.min(1, maxEdge / Math.max(rawWidth, rawHeight, 1))
    const thumbnailSize = {
      width: Math.max(640, Math.round(rawWidth * scale)),
      height: Math.max(360, Math.round(rawHeight * scale))
    }

    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize
    })
    if (sources.length === 0) {
      throw new Error('未能获取到屏幕画面，请检查系统屏幕录制权限')
    }

    const matched =
      sources.find((s) => s.display_id && String(s.display_id) === String(targetDisplay.id)) ??
      sources[0]

    const pngBuffer = matched.thumbnail.toPNG()
    if (pngBuffer.length === 0) {
      throw new Error('截屏图像为空，请重试')
    }

    return {
      dataUrl: `data:image/png;base64,${pngBuffer.toString('base64')}`,
      mimeType: 'image/png'
    }
  }

  async saveMarkdownFile(options: {
    defaultFileName: string
    content: string
  }): Promise<{ canceled: boolean; filePath?: string }> {
    const dialogOptions = {
      title: '导出面试复盘 Markdown',
      defaultPath: options.defaultFileName,
      filters: [{ name: 'Markdown 文件', extensions: ['md'] }]
    }
    const targetWindow = this.getActiveWindow()

    const result = targetWindow
      ? await dialog.showSaveDialog(targetWindow, dialogOptions)
      : await dialog.showSaveDialog(dialogOptions)

    if (result.canceled || !result.filePath) {
      return { canceled: true }
    }

    await writeFile(result.filePath, options.content, 'utf-8')
    return { canceled: false, filePath: result.filePath }
  }

  async pickVoiceprintModelFile(): Promise<string | null> {
    const dialogOptions: Electron.OpenDialogOptions = {
      title: '选择本地 3D-Speaker CAM++ ONNX 模型文件',
      properties: ['openFile'],
      filters: [{ name: 'ONNX 模型文件', extensions: ['onnx'] }]
    }
    const targetWindow = this.getActiveWindow()
    const result = targetWindow
      ? await dialog.showOpenDialog(targetWindow, dialogOptions)
      : await dialog.showOpenDialog(dialogOptions)

    if (result.canceled || result.filePaths.length === 0) {
      return null
    }
    return result.filePaths[0]
  }
}
