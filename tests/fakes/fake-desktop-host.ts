import type {
  FloatingWindowBounds,
  GlobalShortcuts,
  ShortcutAction,
  WindowMode
} from '../../src/shared/domain'
import type {
  CapturedScreenImage,
  DesktopHostPort,
  ShortcutRegistrationResult,
  TimerHandle
} from '../../src/main/core/ports'

const TINY_PNG_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

export class FakeDesktopHost implements DesktopHostPort {
  public contentProtectionEnabled: boolean | null = null
  public alwaysOnTop: boolean | null = null
  public windowMode: WindowMode = 'main'
  public windowHidden = false
  public visibilityLog: string[] = []
  public floatingOpacity: number | null = null
  public floatingIgnoreMouseEvents: boolean | null = null
  public floatingBounds: FloatingWindowBounds | null = null
  public registeredShortcuts: Partial<Record<ShortcutAction, string>> = {}
  public unregisterCount = 0
  public failShortcuts = new Set<string>()
  public nextScreenshot: CapturedScreenImage = {
    dataUrl: TINY_PNG_DATA_URL,
    mimeType: 'image/png'
  }
  public captureScreenError: Error | null = null
  public savedMarkdownFiles: Array<{ defaultFileName: string; content: string }> = []
  public nextSaveMarkdownResult: { canceled: boolean; filePath?: string } = {
    canceled: false,
    filePath: 'C:\\exports\\interview-review.md'
  }
  private shortcutHandler: ((action: ShortcutAction) => void) | null = null
  private boundsListeners = new Set<(bounds: FloatingWindowBounds) => void>()

  setContentProtection(enabled: boolean): void {
    this.contentProtectionEnabled = enabled
  }

  setAlwaysOnTop(enabled: boolean): void {
    this.alwaysOnTop = enabled
  }

  setWindowMode(mode: WindowMode): void {
    this.windowMode = mode
  }

  setWindowHidden(hidden: boolean): void {
    this.windowHidden = hidden
    this.visibilityLog.push(hidden ? 'hide' : 'show')
  }

  async captureScreen(): Promise<CapturedScreenImage> {
    this.visibilityLog.push(`capture(hidden=${String(this.windowHidden)})`)
    if (this.captureScreenError) {
      throw this.captureScreenError
    }
    return { ...this.nextScreenshot }
  }

  async saveMarkdownFile(options: {
    defaultFileName: string
    content: string
  }): Promise<{ canceled: boolean; filePath?: string }> {
    this.savedMarkdownFiles.push(options)
    return { ...this.nextSaveMarkdownResult }
  }

  setFloatingOpacity(opacity: number): void {
    this.floatingOpacity = opacity
  }

  setFloatingIgnoreMouseEvents(enabled: boolean): void {
    this.floatingIgnoreMouseEvents = enabled
  }

  setFloatingBounds(bounds: FloatingWindowBounds): void {
    this.floatingBounds = { ...bounds }
  }

  onFloatingBoundsChanged(listener: (bounds: FloatingWindowBounds) => void): () => void {
    this.boundsListeners.add(listener)
    return () => {
      this.boundsListeners.delete(listener)
    }
  }

  simulateFloatingBoundsChanged(bounds: FloatingWindowBounds): void {
    this.floatingBounds = { ...bounds }
    for (const listener of this.boundsListeners) {
      listener({ ...bounds })
    }
  }

  registerGlobalShortcuts(
    shortcuts: GlobalShortcuts,
    onTrigger: (action: ShortcutAction) => void
  ): ShortcutRegistrationResult {
    this.registeredShortcuts = {}
    this.shortcutHandler = onTrigger
    const registered: Partial<Record<ShortcutAction, boolean>> = {}
    const errors: Partial<Record<ShortcutAction, string>> = {}

    for (const action of Object.keys(shortcuts) as ShortcutAction[]) {
      const accelerator = shortcuts[action].trim()
      if (!accelerator) {
        registered[action] = false
        continue
      }
      if (this.failShortcuts.has(accelerator)) {
        registered[action] = false
        errors[action] = `快捷键 ${accelerator} 已被其他应用占用`
        continue
      }
      this.registeredShortcuts[action] = accelerator
      registered[action] = true
    }

    return { registered, errors }
  }

  unregisterAllShortcuts(): void {
    this.registeredShortcuts = {}
    this.shortcutHandler = null
    this.unregisterCount += 1
  }

  simulateShortcutPress(accelerator: string): boolean {
    if (!this.shortcutHandler) return false
    const entry = (Object.entries(this.registeredShortcuts) as Array<[ShortcutAction, string]>).find(
      ([, acc]) => acc.toLowerCase() === accelerator.trim().toLowerCase()
    )
    if (!entry) return false
    this.shortcutHandler(entry[0])
    return true
  }

  encryptSecret(plainText: string): Buffer {
    return Buffer.from(`enc:${plainText}`, 'utf-8')
  }

  decryptSecret(cipherBuffer: Buffer): string {
    const raw = cipherBuffer.toString('utf-8')
    if (!raw.startsWith('enc:')) {
      throw new Error('Invalid encrypted secret payload')
    }
    return raw.slice(4)
  }
}

interface ScheduledTask {
  id: number
  runAtMs: number
  callback: () => void
  cancelled: boolean
}

export class FakeClock {
  private currentMs: number
  private nextTaskId = 1
  private tasks: ScheduledTask[] = []

  constructor(initialIso = '2026-12-05T10:00:00.000Z') {
    this.currentMs = new Date(initialIso).getTime()
  }

  now(): Date {
    return new Date(this.currentMs)
  }

  setTimeout(callback: () => void, delayMs: number): TimerHandle {
    const task: ScheduledTask = {
      id: this.nextTaskId++,
      runAtMs: this.currentMs + Math.max(0, delayMs),
      callback,
      cancelled: false
    }
    this.tasks.push(task)
    return {
      cancel: () => {
        task.cancelled = true
      }
    }
  }

  advanceMs(ms: number): void {
    const targetMs = this.currentMs + ms
    while (true) {
      const next = this.tasks
        .filter((task) => !task.cancelled && task.runAtMs <= targetMs)
        .sort((a, b) => a.runAtMs - b.runAtMs || a.id - b.id)[0]

      if (!next) {
        break
      }

      next.cancelled = true
      this.currentMs = next.runAtMs
      next.callback()
    }
    this.currentMs = targetMs
    this.tasks = this.tasks.filter((task) => !task.cancelled)
  }
}
