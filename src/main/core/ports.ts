export interface Clock {
  now(): Date
}

export interface DesktopHostPort {
  setContentProtection(enabled: boolean): void
  setAlwaysOnTop(enabled: boolean): void
  encryptSecret(plainText: string): Buffer
  decryptSecret(cipherBuffer: Buffer): string
}

export interface ExternalPorts {
  desktopHost: DesktopHostPort
  clock?: Clock
  idGenerator?: () => string
}
