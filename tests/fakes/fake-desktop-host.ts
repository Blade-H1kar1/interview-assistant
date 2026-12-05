import type { DesktopHostPort } from '../../src/main/core/ports'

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

export class FakeClock {
  private currentMs: number

  constructor(initialIso = '2026-12-05T10:00:00.000Z') {
    this.currentMs = new Date(initialIso).getTime()
  }

  now(): Date {
    return new Date(this.currentMs)
  }

  advanceMs(ms: number): void {
    this.currentMs += ms
  }
}
