import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request as httpsRequest } from 'node:https'
import { createServer as createNetServer, type AddressInfo, type Server as NetServer } from 'node:net'
import type { NetworkInterfaceInfo } from 'node:os'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { PhoneMicServer, selectLanAddresses } from '../src/main/adapters/phone-mic-server'

function makeIpv4(address: string, internal = false): NetworkInterfaceInfo {
  return {
    address,
    netmask: '255.255.255.0',
    family: 'IPv4',
    mac: '00:11:22:33:44:55',
    internal,
    cidr: `${address}/24`
  }
}

function makeIpv6(address: string, internal = false): NetworkInterfaceInfo {
  return {
    address,
    netmask: 'ffff:ffff:ffff:ffff::',
    family: 'IPv6',
    mac: '00:11:22:33:44:55',
    internal,
    cidr: `${address}/64`,
    scopeid: 0
  }
}

async function occupyPort(host = '127.0.0.1'): Promise<{ server: NetServer; port: number }> {
  const server = createNetServer()
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, host, () => resolve())
  })
  const port = (server.address() as AddressInfo).port
  return { server, port }
}

async function allocateFreePort(host = '127.0.0.1'): Promise<number> {
  const { server, port } = await occupyPort(host)
  await new Promise<void>((resolve) => server.close(() => resolve()))
  return port
}

function closeNetServer(server: NetServer): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

function readStoredConfig(storageDir: string): {
  cert: string
  key: string
  certExpiresAt: number
  token: string
  selectedAddress: string | null
} {
  return JSON.parse(readFileSync(join(storageDir, 'phone-mic-config.json'), 'utf8'))
}

function createSinePcm16(sampleCount = 640, amplitude = 16000): Buffer {
  const buf = Buffer.alloc(sampleCount * 2)
  for (let i = 0; i < sampleCount; i += 1) {
    const sample = Math.round(Math.sin((2 * Math.PI * 440 * i) / 16000) * amplitude)
    buf.writeInt16LE(sample, i * 2)
  }
  return buf
}

function waitForWsOpen(ws: WebSocket): Promise<void> {
  return new Promise((resolve, reject) => {
    ws.once('open', () => resolve())
    ws.once('error', reject)
  })
}

function waitForWsClose(ws: WebSocket): Promise<{ code: number; reason: string }> {
  return new Promise((resolve) => {
    ws.once('close', (code, reason) => {
      resolve({ code, reason: reason.toString('utf8') })
    })
  })
}

function httpsGetText(port: number, path: string): Promise<{ statusCode: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      {
        hostname: '127.0.0.1',
        port,
        path,
        method: 'GET',
        rejectUnauthorized: false
      },
      (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode ?? 0,
            body: Buffer.concat(chunks).toString('utf8')
          })
        })
      }
    )
    req.on('error', reject)
    req.end()
  })
}

describe('selectLanAddresses', () => {
  it('filters virtual, VPN, loopback, link-local, and IPv6 addresses and prioritizes private LAN Wi-Fi/Ethernet', () => {
    const mockInterfaces: NodeJS.Dict<NetworkInterfaceInfo[]> = {
      Loopback: [makeIpv4('127.0.0.1', true)],
      'vEthernet (WSL (Hyper-V firewall))': [makeIpv4('172.24.16.1')],
      'VMware Network Adapter VMnet8': [makeIpv4('192.168.120.1')],
      docker0: [makeIpv4('172.17.0.1')],
      Tailscale: [makeIpv4('100.64.12.3')],
      Clash: [makeIpv4('198.18.0.1')],
      'Link Local NIC': [makeIpv4('169.254.10.20')],
      'Public NIC': [makeIpv4('203.0.113.5')],
      'Custom Adapter': [makeIpv4('10.0.0.22')],
      'Wi-Fi': [makeIpv6('fe80::1'), makeIpv4('192.168.1.105')],
      Ethernet: [makeIpv4('172.16.0.8')]
    }

    const result = selectLanAddresses(mockInterfaces)

    expect(result.map((item) => item.address)).toEqual([
      '192.168.1.105',
      '172.16.0.8',
      '10.0.0.22',
      '203.0.113.5'
    ])
    expect(result[0]).toEqual({ address: '192.168.1.105', interfaceName: 'Wi-Fi' })
  })
})

describe('PhoneMicServer', () => {
  const tempDirs: string[] = []
  const serversToStop: PhoneMicServer[] = []
  const netServersToClose: NetServer[] = []
  const socketsToClose: WebSocket[] = []

  function createTempDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'phone-mic-test-'))
    tempDirs.push(dir)
    return dir
  }

  afterEach(async () => {
    for (const ws of socketsToClose.splice(0)) {
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        ws.terminate()
      }
    }
    for (const server of serversToStop.splice(0)) {
      await server.stop()
    }
    for (const netServer of netServersToClose.splice(0)) {
      await closeNetServer(netServer)
    }
    for (const dir of tempDirs.splice(0)) {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('falls back to the 3rd candidate port when the first two are occupied', async () => {
    const blocker1 = await occupyPort('127.0.0.1')
    const blocker2 = await occupyPort('127.0.0.1')
    netServersToClose.push(blocker1.server, blocker2.server)
    const thirdPort = await allocateFreePort('127.0.0.1')

    const server = new PhoneMicServer({
      storageDir: createTempDir(),
      host: '127.0.0.1',
      candidatePorts: [blocker1.port, blocker2.port, thirdPort]
    })
    serversToStop.push(server)

    const status = await server.start()
    expect(status.state).toBe('listening')
    expect(status.port).toBe(thirdPort)
    expect(status.portFallbackUsed).toBe(true)
  })

  it('falls back to an OS-assigned ephemeral port when all candidate ports are occupied', async () => {
    const blocker1 = await occupyPort('127.0.0.1')
    const blocker2 = await occupyPort('127.0.0.1')
    netServersToClose.push(blocker1.server, blocker2.server)

    const server = new PhoneMicServer({
      storageDir: createTempDir(),
      host: '127.0.0.1',
      candidatePorts: [blocker1.port, blocker2.port]
    })
    serversToStop.push(server)

    const status = await server.start()
    expect(status.state).toBe('listening')
    expect(status.port).not.toBeNull()
    expect(status.port!).toBeGreaterThan(0)
    expect(status.port).not.toBe(blocker1.port)
    expect(status.port).not.toBe(blocker2.port)
    expect(status.portFallbackUsed).toBe(true)
  })

  it('persists token and self-signed cert across restarts and serves the H5 page over HTTPS', async () => {
    const storageDir = createTempDir()
    const port1 = await allocateFreePort('127.0.0.1')
    const server1 = new PhoneMicServer({
      storageDir,
      host: '127.0.0.1',
      candidatePorts: [port1]
    })
    serversToStop.push(server1)

    const status1 = await server1.start()
    expect(status1.port).toBe(port1)

    const pageRes = await httpsGetText(port1, '/')
    expect(pageRes.statusCode).toBe(200)
    expect(pageRes.body).toContain('面试助手 · 手机麦克风')

    const config1 = readStoredConfig(storageDir)
    expect(config1.token).toMatch(/^[a-f0-9]{32}$/)
    expect(config1.cert).toContain('BEGIN CERTIFICATE')

    await server1.stop()

    const port2 = await allocateFreePort('127.0.0.1')
    const server2 = new PhoneMicServer({
      storageDir,
      host: '127.0.0.1',
      candidatePorts: [port2]
    })
    serversToStop.push(server2)
    await server2.start()

    const config2 = readStoredConfig(storageDir)
    expect(config2.token).toBe(config1.token)
    expect(config2.cert).toBe(config1.cert)
    expect(config2.key).toBe(config1.key)
  })

  it('rejects invalid tokens, streams PCM from valid clients, replaces cleanly, and invalidates on resetToken', async () => {
    const storageDir = createTempDir()
    const port = await allocateFreePort('127.0.0.1')
    const onStreamingStarted = vi.fn()
    const onClientDisconnected = vi.fn()
    const receivedPcm: Array<{ pcm: Uint8Array; level: number }> = []

    const server = new PhoneMicServer({
      storageDir,
      host: '127.0.0.1',
      candidatePorts: [port],
      onStreamingStarted,
      onClientDisconnected,
      onPcm: (pcm, level) => {
        receivedPcm.push({ pcm: new Uint8Array(pcm), level })
      }
    })
    serversToStop.push(server)

    await server.start()
    const { token: initialToken } = readStoredConfig(storageDir)

    const invalidWs = new WebSocket(`wss://127.0.0.1:${port}/ws?t=invalid-token`, {
      rejectUnauthorized: false
    })
    socketsToClose.push(invalidWs)
    const invalidClose = await waitForWsClose(invalidWs)
    expect(invalidClose.code).toBe(4001)
    expect(server.getStatus().clientConnected).toBe(false)

    const client1 = new WebSocket(`wss://127.0.0.1:${port}/ws?t=${initialToken}`, {
      rejectUnauthorized: false
    })
    socketsToClose.push(client1)
    await waitForWsOpen(client1)

    client1.send(
      JSON.stringify({ type: 'state', streaming: true, muted: false, label: 'iPhone' })
    )
    const pcmPayload = createSinePcm16(640, 16000)
    client1.send(pcmPayload)

    await vi.waitFor(() => {
      expect(onStreamingStarted).toHaveBeenCalledTimes(1)
      expect(receivedPcm.length).toBe(1)
    })

    expect(Buffer.from(receivedPcm[0].pcm)).toEqual(pcmPayload)
    expect(receivedPcm[0].level).toBeGreaterThan(0.1)
    expect(server.getStatus().state).toBe('streaming')
    expect(server.getStatus().clientLabel).toBe('iPhone')

    const client1ClosePromise = waitForWsClose(client1)
    const client2 = new WebSocket(`wss://127.0.0.1:${port}/ws?t=${initialToken}`, {
      rejectUnauthorized: false
    })
    socketsToClose.push(client2)
    await waitForWsOpen(client2)

    const client1Close = await client1ClosePromise
    expect(client1Close.code).toBe(4002)
    expect(onClientDisconnected).not.toHaveBeenCalled()
    expect(server.getStatus().clientConnected).toBe(true)

    const client2ClosePromise = waitForWsClose(client2)
    await server.resetToken()
    const client2Close = await client2ClosePromise
    expect(client2Close.code).toBe(4001)
    expect(onClientDisconnected).toHaveBeenCalledWith('token_reset')

    const { token: nextToken } = readStoredConfig(storageDir)
    expect(nextToken).not.toBe(initialToken)

    const staleClient = new WebSocket(`wss://127.0.0.1:${port}/ws?t=${initialToken}`, {
      rejectUnauthorized: false
    })
    socketsToClose.push(staleClient)
    const staleClose = await waitForWsClose(staleClient)
    expect(staleClose.code).toBe(4001)

    const freshClient = new WebSocket(`wss://127.0.0.1:${port}/ws?t=${nextToken}`, {
      rejectUnauthorized: false
    })
    socketsToClose.push(freshClient)
    await waitForWsOpen(freshClient)
    expect(server.getStatus().clientConnected).toBe(true)
  })
})
