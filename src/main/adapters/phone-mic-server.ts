import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createServer, type Server } from 'node:https'
import { networkInterfaces, type NetworkInterfaceInfo } from 'node:os'
import { join } from 'node:path'
import type { Duplex } from 'node:stream'
import QRCode from 'qrcode'
import { generate } from 'selfsigned'
import { WebSocket, WebSocketServer, type RawData } from 'ws'
import { decodeSequencedPcmFrame } from '@shared/audio-frame'
import { computePcm16RmsLevel } from '@shared/audio-level'
import {
  DEFAULT_PHONE_MIC_STATUS,
  PHONE_MIC_CANDIDATE_PORTS,
  type PhoneMicConnectionState,
  type PhoneMicNetworkOption,
  type PhoneMicStatus
} from '@shared/domain'
import { renderPhoneMicPageHtml } from './phone-mic-page'

const CONFIG_FILE_NAME = 'phone-mic-config.json'
const CERT_VALIDITY_MS = 365 * 24 * 60 * 60 * 1000
const CERT_RENEW_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000
const LEVEL_THROTTLE_MS = 100

const VIRTUAL_ADAPTER_PATTERN =
  /wsl|vethernet|hyper-v|docker|vmware|virtualbox|vbox|loopback|tailscale|zerotier|utun|tun|tap|nord|clash|mihomo|sing-box|meta|wireguard|hamachi/i

const PREFERRED_ADAPTER_PATTERN = /wi-?fi|wlan|wireless|ethernet|以太网|^en\d+$|^eth\d+$/i

interface PersistedPhoneMicConfig {
  cert: string
  key: string
  certExpiresAt: number
  token: string
  selectedAddress: string | null
}

export interface PhoneMicServerOptions {
  storageDir: string
  candidatePorts?: readonly number[]
  host?: string
  heartbeatIntervalMs?: number
  heartbeatTimeoutMs?: number
  onStatusChange?: (status: PhoneMicStatus) => void
  onLevel?: (level: number) => void
  onPcm?: (pcm: Uint8Array, level: number, sampleSeq?: number) => void
  onStreamingStarted?: () => void
  onClientDisconnected?: (reason: string) => void
}

function isIpv4Family(family: string | number): boolean {
  return family === 'IPv4' || family === 4
}

function isPrivateLanIpv4(address: string): boolean {
  if (address.startsWith('192.168.') || address.startsWith('10.')) {
    return true
  }
  const match = /^172\.(\d+)\./.exec(address)
  if (!match) return false
  const secondOctet = Number(match[1])
  return secondOctet >= 16 && secondOctet <= 31
}

function scoreLanOption(option: PhoneMicNetworkOption): number {
  let score = 0
  if (isPrivateLanIpv4(option.address)) {
    score += 100
    if (option.address.startsWith('192.168.')) {
      score += 10
    } else if (option.address.startsWith('10.')) {
      score += 5
    } else {
      score += 2
    }
  }
  if (PREFERRED_ADAPTER_PATTERN.test(option.interfaceName)) {
    score += 30
  }
  return score
}

export function selectLanAddresses(
  interfaces?: NodeJS.Dict<NetworkInterfaceInfo[]>
): PhoneMicNetworkOption[] {
  const source = interfaces ?? networkInterfaces()
  const seen = new Set<string>()
  const candidates: PhoneMicNetworkOption[] = []

  for (const [interfaceName, entries] of Object.entries(source)) {
    if (!entries || VIRTUAL_ADAPTER_PATTERN.test(interfaceName)) {
      continue
    }
    for (const info of entries) {
      if (!info || info.internal || !isIpv4Family(info.family)) {
        continue
      }
      if (!info.address || info.address.startsWith('169.254.')) {
        continue
      }
      if (seen.has(info.address)) {
        continue
      }
      seen.add(info.address)
      candidates.push({ address: info.address, interfaceName })
    }
  }

  candidates.sort((a, b) => {
    const scoreDiff = scoreLanOption(b) - scoreLanOption(a)
    if (scoreDiff !== 0) return scoreDiff
    return a.address.localeCompare(b.address)
  })

  return candidates
}

function tryListenOnce(server: Server, port: number, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const onListening = (): void => {
      server.off('error', onError)
      const addr = server.address()
      if (addr && typeof addr === 'object') {
        resolve(addr.port)
      } else {
        resolve(port)
      }
    }
    const onError = (err: NodeJS.ErrnoException): void => {
      server.off('listening', onListening)
      reject(err)
    }

    server.once('listening', onListening)
    server.once('error', onError)
    server.listen(port, host)
  })
}

export async function listenServerWithFallback(
  server: Server,
  candidatePorts: readonly number[],
  host = '0.0.0.0'
): Promise<{ port: number; fallbackUsed: boolean }> {
  const portsToTry = [...candidatePorts, 0]
  const primaryPort = candidatePorts[0]

  for (let i = 0; i < portsToTry.length; i += 1) {
    const port = portsToTry[i]
    try {
      const boundPort = await tryListenOnce(server, port, host)
      const fallbackUsed = primaryPort !== undefined ? boundPort !== primaryPort : false
      return { port: boundPort, fallbackUsed }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException | undefined)?.code
      const canFallback = (code === 'EADDRINUSE' || code === 'EACCES') && i < portsToTry.length - 1
      if (!canFallback) {
        throw err
      }
    }
  }

  throw new Error('无法绑定本地手机麦克风 HTTPS 服务端口')
}

function rawDataToUint8Array(data: RawData): Uint8Array {
  if (Buffer.isBuffer(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
  }
  if (Array.isArray(data)) {
    const merged = Buffer.concat(data)
    return new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength)
  }
  return new Uint8Array(data)
}

export class PhoneMicServer {
  private readonly storageDir: string
  private readonly configPath: string
  private readonly candidatePorts: readonly number[]
  private readonly host: string
  private readonly heartbeatIntervalMs: number
  private readonly heartbeatTimeoutMs: number
  private readonly onStatusChange?: (status: PhoneMicStatus) => void
  private readonly onLevel?: (level: number) => void
  private readonly onPcm?: (pcm: Uint8Array, level: number, sampleSeq?: number) => void
  private readonly onStreamingStarted?: () => void
  private readonly onClientDisconnected?: (reason: string) => void

  private httpsServer: Server | null = null
  private wss: WebSocketServer | null = null
  private activeClient: WebSocket | null = null
  private heartbeatTimer: NodeJS.Timeout | null = null
  private lastPongAt = 0
  private lastLevelEmitAt = 0
  private config: PersistedPhoneMicConfig | null = null
  private running = false

  private status: PhoneMicStatus

  constructor(options: PhoneMicServerOptions) {
    this.storageDir = options.storageDir
    this.configPath = join(options.storageDir, CONFIG_FILE_NAME)
    this.candidatePorts =
      options.candidatePorts && options.candidatePorts.length > 0
        ? options.candidatePorts
        : PHONE_MIC_CANDIDATE_PORTS
    this.host = options.host ?? '0.0.0.0'
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 10_000
    this.heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 25_000
    this.onStatusChange = options.onStatusChange
    this.onLevel = options.onLevel
    this.onPcm = options.onPcm
    this.onStreamingStarted = options.onStreamingStarted
    this.onClientDisconnected = options.onClientDisconnected

    this.status = {
      ...DEFAULT_PHONE_MIC_STATUS,
      primaryPort: this.candidatePorts[0] ?? PHONE_MIC_CANDIDATE_PORTS[0]
    }
  }

  public getStatus(): PhoneMicStatus {
    return {
      ...this.status,
      availableAddresses: [...this.status.availableAddresses]
    }
  }

  public async start(): Promise<PhoneMicStatus> {
    if (this.running && this.httpsServer) {
      return this.getStatus()
    }

    this.status.state = 'starting'
    this.status.errorMessage = null

    try {
      const addresses = selectLanAddresses()
      const cfg = await this.loadOrCreateConfig(addresses)
      this.config = cfg

      const selectedAddress = this.resolveSelectedAddress(cfg.selectedAddress, addresses)
      if (selectedAddress !== cfg.selectedAddress) {
        cfg.selectedAddress = selectedAddress
        this.saveConfig(cfg)
      }

      const httpsServer = createServer(
        { cert: cfg.cert, key: cfg.key },
        (req, res) => this.handleHttpRequest(req, res)
      )
      const wss = new WebSocketServer({ noServer: true })

      httpsServer.on('upgrade', (req, socket, head) => {
        this.handleUpgrade(req, socket, head)
      })

      const { port, fallbackUsed } = await listenServerWithFallback(
        httpsServer,
        this.candidatePorts,
        this.host
      )

      this.httpsServer = httpsServer
      this.wss = wss
      this.running = true

      this.status.port = port
      this.status.portFallbackUsed = fallbackUsed
      this.status.availableAddresses = addresses
      this.status.selectedAddress = selectedAddress
      this.status.errorMessage = null

      await this.refreshConnectUrlAndQr()
      this.syncStateAndEmit()
      this.startHeartbeat()

      return this.getStatus()
    } catch (err) {
      this.running = false
      this.status.state = 'error'
      this.status.errorMessage = err instanceof Error ? err.message : '手机麦克风服务启动失败'
      this.emitStatus()
      return this.getStatus()
    }
  }

  public async stop(): Promise<void> {
    this.stopHeartbeat()

    const client = this.activeClient
    this.activeClient = null
    if (client) {
      try {
        client.close(1001, 'server_stopping')
      } catch {
        // ignore close error on shutdown
      }
    }

    const wss = this.wss
    this.wss = null
    if (wss) {
      await new Promise<void>((resolve) => {
        wss.close(() => resolve())
      })
    }

    const server = this.httpsServer
    this.httpsServer = null
    if (server) {
      await new Promise<void>((resolve) => {
        server.close(() => resolve())
      })
    }

    this.running = false
    this.status.port = null
    this.status.connectUrl = null
    this.status.qrCodeDataUrl = null
    this.status.clientConnected = false
    this.status.clientStreaming = false
    this.status.clientMuted = false
    this.status.clientLabel = null
    this.status.level = 0
    this.status.state = 'stopped'
    this.emitStatus()
  }

  public async selectAddress(address: string): Promise<PhoneMicStatus> {
    const trimmed = address.trim()
    if (!trimmed) {
      return this.getStatus()
    }
    const exists = this.status.availableAddresses.some((item) => item.address === trimmed)
    if (!exists && this.status.availableAddresses.length > 0) {
      return this.getStatus()
    }
    this.status.selectedAddress = trimmed
    if (this.config) {
      this.config.selectedAddress = trimmed
      this.saveConfig(this.config)
    }
    await this.refreshConnectUrlAndQr()
    this.emitStatus()
    return this.getStatus()
  }

  public async refreshNetworks(): Promise<PhoneMicStatus> {
    const addresses = selectLanAddresses()
    this.status.availableAddresses = addresses
    const nextSelected = this.resolveSelectedAddress(this.status.selectedAddress, addresses)
    this.status.selectedAddress = nextSelected
    if (this.config && this.config.selectedAddress !== nextSelected) {
      this.config.selectedAddress = nextSelected
      this.saveConfig(this.config)
    }
    await this.refreshConnectUrlAndQr()
    this.emitStatus()
    return this.getStatus()
  }

  public async resetToken(): Promise<PhoneMicStatus> {
    if (!this.config) {
      return this.getStatus()
    }
    this.config.token = randomBytes(16).toString('hex')
    this.saveConfig(this.config)

    const client = this.activeClient
    if (client) {
      this.detachActiveClientAndNotify('token_reset')
      try {
        client.close(4001, 'token_reset')
      } catch {
        // ignore
      }
    }

    await this.refreshConnectUrlAndQr()
    this.syncStateAndEmit()
    return this.getStatus()
  }

  public async disconnectClient(): Promise<PhoneMicStatus> {
    const client = this.activeClient
    if (client) {
      this.detachActiveClientAndNotify('disconnected_by_desktop')
      try {
        client.close(4003, 'disconnected_by_desktop')
      } catch {
        // ignore
      }
    }
    this.syncStateAndEmit()
    return this.getStatus()
  }

  private resolveSelectedAddress(
    preferred: string | null,
    available: PhoneMicNetworkOption[]
  ): string | null {
    if (preferred && available.some((item) => item.address === preferred)) {
      return preferred
    }
    return available[0]?.address ?? null
  }

  private async loadOrCreateConfig(
    addresses: PhoneMicNetworkOption[]
  ): Promise<PersistedPhoneMicConfig> {
    let existing: Partial<PersistedPhoneMicConfig> = {}
    if (existsSync(this.configPath)) {
      try {
        const raw = readFileSync(this.configPath, 'utf8')
        const parsed = JSON.parse(raw) as Partial<PersistedPhoneMicConfig>
        if (parsed && typeof parsed === 'object') {
          existing = parsed
        }
      } catch {
        existing = {}
      }
    }

    let dirty = false
    let token = typeof existing.token === 'string' && existing.token.trim() ? existing.token.trim() : ''
    if (!token) {
      token = randomBytes(16).toString('hex')
      dirty = true
    }

    let cert = typeof existing.cert === 'string' ? existing.cert : ''
    let key = typeof existing.key === 'string' ? existing.key : ''
    let certExpiresAt =
      typeof existing.certExpiresAt === 'number' && Number.isFinite(existing.certExpiresAt)
        ? existing.certExpiresAt
        : 0

    const needsCert = !cert || !key || certExpiresAt - Date.now() < CERT_RENEW_THRESHOLD_MS
    if (needsCert) {
      const notAfterDate = new Date(Date.now() + CERT_VALIDITY_MS)
      const ipSet = new Set<string>(['127.0.0.1'])
      for (const item of addresses) {
        ipSet.add(item.address)
      }
      const altNames: Array<{ type: 2; value: string } | { type: 7; ip: string }> = [
        { type: 2, value: 'localhost' },
        ...Array.from(ipSet).map((ip) => ({ type: 7 as const, ip }))
      ]

      const pems = await generate(
        [{ name: 'commonName', value: 'Interview Assistant Local Mic' }],
        {
          keySize: 2048,
          algorithm: 'sha256',
          notAfterDate,
          extensions: [
            { name: 'basicConstraints', cA: true },
            { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
            { name: 'extKeyUsage', serverAuth: true },
            { name: 'subjectAltName', altNames }
          ]
        }
      )

      cert = pems.cert
      key = pems.private
      certExpiresAt = notAfterDate.getTime()
      dirty = true
    }

    const selectedAddress =
      typeof existing.selectedAddress === 'string' && existing.selectedAddress.trim()
        ? existing.selectedAddress.trim()
        : null

    const config: PersistedPhoneMicConfig = {
      cert,
      key,
      certExpiresAt,
      token,
      selectedAddress
    }

    if (dirty || !existsSync(this.configPath)) {
      this.saveConfig(config)
    }

    return config
  }

  private saveConfig(config: PersistedPhoneMicConfig): void {
    mkdirSync(this.storageDir, { recursive: true })
    writeFileSync(this.configPath, JSON.stringify(config, null, 2), 'utf8')
  }

  private handleHttpRequest(req: IncomingMessage, res: ServerResponse): void {
    const reqUrl = new URL(req.url ?? '/', 'https://localhost')
    if (req.method === 'GET' && (reqUrl.pathname === '/' || reqUrl.pathname === '/index.html')) {
      const html = renderPhoneMicPageHtml()
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store'
      })
      res.end(html)
      return
    }

    if (req.method === 'GET' && reqUrl.pathname === '/health') {
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store'
      })
      res.end(JSON.stringify({ ok: true }))
      return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not Found')
  }

  private handleUpgrade(req: IncomingMessage, socket: Duplex, head: Buffer): void {
    if (!this.wss) {
      socket.destroy()
      return
    }

    const reqUrl = new URL(req.url ?? '/', 'https://localhost')
    if (reqUrl.pathname !== '/ws') {
      socket.write('HTTP/1.1 404 Not Found\r\n\r\n')
      socket.destroy()
      return
    }

    const providedToken = (reqUrl.searchParams.get('t') ?? '').trim()
    const validToken = this.config?.token ?? ''

    this.wss.handleUpgrade(req, socket, head, (ws) => {
      if (!validToken || providedToken !== validToken) {
        ws.close(4001, 'unauthorized')
        return
      }
      this.attachClient(ws)
    })
  }

  private attachClient(ws: WebSocket): void {
    const previous = this.activeClient
    this.activeClient = ws
    this.lastPongAt = Date.now()

    if (previous) {
      try {
        previous.close(4002, 'replaced')
      } catch {
        // ignore
      }
    }

    this.status.clientConnected = true
    this.status.clientStreaming = false
    this.status.clientMuted = false
    this.status.clientLabel = null
    this.status.level = 0
    this.syncStateAndEmit()

    ws.on('pong', () => {
      if (this.activeClient === ws) {
        this.lastPongAt = Date.now()
      }
    })

    ws.on('message', (data, isBinary) => {
      if (this.activeClient !== ws) return
      this.lastPongAt = Date.now()

      if (isBinary) {
        const { pcm, sampleSeq } = decodeSequencedPcmFrame(rawDataToUint8Array(data))
        const level = computePcm16RmsLevel(pcm)
        this.status.level = level
        const now = Date.now()
        if (now - this.lastLevelEmitAt >= LEVEL_THROTTLE_MS) {
          this.lastLevelEmitAt = now
          this.onLevel?.(level)
        }
        this.onPcm?.(pcm, level, sampleSeq)
        return
      }

      const text =
        typeof data === 'string'
          ? data
          : Buffer.isBuffer(data)
            ? data.toString('utf8')
            : Buffer.from(rawDataToUint8Array(data)).toString('utf8')
      let payload: Record<string, unknown> | null = null
      try {
        payload = JSON.parse(text) as Record<string, unknown>
      } catch {
        return
      }

      if (!payload || typeof payload !== 'object') return

      if (payload.type === 'pong') {
        this.lastPongAt = Date.now()
        return
      }

      if (payload.type === 'state') {
        const wasStreaming = this.status.clientStreaming
        this.status.clientStreaming = Boolean(payload.streaming)
        this.status.clientMuted = Boolean(payload.muted)
        if (typeof payload.label === 'string' && payload.label.trim()) {
          this.status.clientLabel = payload.label.trim().slice(0, 64)
        }
        if (!this.status.clientStreaming || this.status.clientMuted) {
          this.status.level = 0
          this.onLevel?.(0)
        }
        this.syncStateAndEmit()
        if (!wasStreaming && this.status.clientStreaming) {
          this.onStreamingStarted?.()
        }
      }
    })

    ws.on('close', (_code, reasonBuf) => {
      if (this.activeClient !== ws) return
      const reason = reasonBuf.toString('utf8') || 'disconnected'
      this.detachActiveClientAndNotify(reason)
      this.syncStateAndEmit()
    })

    ws.on('error', () => {
      if (this.activeClient !== ws) return
      this.detachActiveClientAndNotify('socket_error')
      this.syncStateAndEmit()
    })
  }

  private detachActiveClientAndNotify(reason: string): void {
    this.activeClient = null
    this.status.clientConnected = false
    this.status.clientStreaming = false
    this.status.clientMuted = false
    this.status.clientLabel = null
    this.status.level = 0
    this.onLevel?.(0)
    this.onClientDisconnected?.(reason)
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeatTimer = setInterval(() => {
      const client = this.activeClient
      if (!client || client.readyState !== WebSocket.OPEN) {
        return
      }
      if (Date.now() - this.lastPongAt > this.heartbeatTimeoutMs) {
        client.terminate()
        return
      }
      try {
        client.ping()
        client.send(JSON.stringify({ type: 'ping' }))
      } catch {
        // ignore send errors, close handler will clean up
      }
    }, this.heartbeatIntervalMs)
    this.heartbeatTimer.unref()
  }

  private stopHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer)
      this.heartbeatTimer = null
    }
  }

  private async refreshConnectUrlAndQr(): Promise<void> {
    const port = this.status.port
    const address = this.status.selectedAddress
    const token = this.config?.token ?? null
    const nextUrl =
      port && address && token ? `https://${address}:${port}/?t=${encodeURIComponent(token)}` : null

    if (nextUrl === this.status.connectUrl && (nextUrl === null || this.status.qrCodeDataUrl)) {
      return
    }

    this.status.connectUrl = nextUrl
    if (!nextUrl) {
      this.status.qrCodeDataUrl = null
      return
    }

    try {
      this.status.qrCodeDataUrl = await QRCode.toDataURL(nextUrl, { width: 240, margin: 1 })
    } catch {
      this.status.qrCodeDataUrl = null
    }
  }

  private computeState(): PhoneMicConnectionState {
    if (this.status.errorMessage) return 'error'
    if (!this.running) return 'stopped'
    if (this.status.clientConnected) {
      if (this.status.clientStreaming) {
        return this.status.clientMuted ? 'muted' : 'streaming'
      }
      return 'connected'
    }
    return 'listening'
  }

  private syncStateAndEmit(): void {
    this.status.state = this.computeState()
    this.emitStatus()
  }

  private emitStatus(): void {
    this.onStatusChange?.(this.getStatus())
  }
}
