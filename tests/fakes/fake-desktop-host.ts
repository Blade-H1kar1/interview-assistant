import type { DesktopHostPort, TimerHandle } from '../../src/main/core/ports'

export class FakeDesktopHost implements DesktopHostPort {
  public contentProtectionEnabled: boolean | null = null
  public alwaysOnTop: boolean | null = null

  setContentProtection(enabled: boolean): void {
    this.contentProtectionEnabled = enabled
  }

  setAlwaysOnTop(enabled: boolean): void {
    this.alwaysOnTop = enabled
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
