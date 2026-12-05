import { BrowserWindow, safeStorage } from 'electron'
import type { DesktopHostPort } from '../core/ports'

export class ElectronDesktopHost implements DesktopHostPort {
  private mainWindow: BrowserWindow | null = null
  private contentProtectionEnabled = true
  private alwaysOnTop = false

  attachMainWindow(window: BrowserWindow | null): void {
    this.mainWindow = window
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setContentProtection(this.contentProtectionEnabled)
      this.mainWindow.setAlwaysOnTop(this.alwaysOnTop)
    }
  }

  setContentProtection(enabled: boolean): void {
    this.contentProtectionEnabled = enabled
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setContentProtection(enabled)
    }
  }

  setAlwaysOnTop(enabled: boolean): void {
    this.alwaysOnTop = enabled
    if (this.mainWindow && !this.mainWindow.isDestroyed()) {
      this.mainWindow.setAlwaysOnTop(enabled)
    }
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
}
