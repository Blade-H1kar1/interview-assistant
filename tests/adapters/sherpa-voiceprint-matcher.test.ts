import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { InferenceWorker } from '../../src/main/adapters/sherpa-voiceprint-matcher'

const tempDir = mkdtempSync(join(tmpdir(), 'vp-worker-test-'))
const mockWorkerPath = join(tempDir, 'mock-worker.cjs')

writeFileSync(
  mockWorkerPath,
  `
const { parentPort } = require('node:worker_threads')
const instanceId = Math.random().toString(36).slice(2)

parentPort.on('message', (msg) => {
  const mode = msg.pcm ? Buffer.from(msg.pcm).toString('utf8') : msg.kind
  if (mode === 'hang') return
  if (mode === 'crash') {
    process.exit(1)
  }
  if (mode === 'slow') {
    setTimeout(() => {
      parentPort.postMessage({ id: msg.id, result: { instanceId, ok: true } })
    }, 120)
    return
  }
  parentPort.postMessage({ id: msg.id, result: { instanceId, mode } })
})
`
)

afterAll(() => {
  rmSync(tempDir, { recursive: true, force: true })
})

describe('InferenceWorker 工作线程生命周期', () => {
  it('队列达到上限时立即拒绝新请求，不阻塞调用方', async () => {
    const worker = new InferenceWorker('unused.onnx', 1, {
      workerPath: mockWorkerPath,
      maxPendingTasks: 2,
      scoreTimeoutMs: 500
    })
    const ref = { embedding: new Float32Array([1]), threshold: 0.55 }
    const p1 = worker.request({ kind: 'score', pcm: Buffer.from('hang'), reference: ref })
    const p2 = worker.request({ kind: 'score', pcm: Buffer.from('hang'), reference: ref })

    await expect(
      worker.request({ kind: 'score', pcm: Buffer.from('ok'), reference: ref })
    ).rejects.toThrow('声纹请求队列已满')

    worker.stop()
    await expect(p1).rejects.toThrow('声纹任务已取消')
    await expect(p2).rejects.toThrow('声纹任务已取消')
  })

  it('单次评分真实超时后终止旧线程，后续请求自动重建新线程', async () => {
    const worker = new InferenceWorker('unused.onnx', 1, {
      workerPath: mockWorkerPath,
      scoreTimeoutMs: 250
    })
    const ref = { embedding: new Float32Array([1]), threshold: 0.55 }

    const first = await worker.request<{ instanceId: string }>({
      kind: 'score',
      pcm: Buffer.from('ok'),
      reference: ref
    })

    await expect(
      worker.request({ kind: 'score', pcm: Buffer.from('hang'), reference: ref })
    ).rejects.toThrow('声纹推理超时')

    const rebuilt = await worker.request<{ instanceId: string }>({
      kind: 'score',
      pcm: Buffer.from('ok'),
      reference: ref
    })
    expect(rebuilt.instanceId).not.toBe(first.instanceId)
    worker.stop()
  })

  it('工作线程异常退出时拒绝在途请求并在下次调用自动重建', async () => {
    const worker = new InferenceWorker('unused.onnx', 1, {
      workerPath: mockWorkerPath,
      scoreTimeoutMs: 500
    })
    const ref = { embedding: new Float32Array([1]), threshold: 0.55 }

    const first = await worker.request<{ instanceId: string }>({
      kind: 'score',
      pcm: Buffer.from('ok'),
      reference: ref
    })

    await expect(
      worker.request({ kind: 'score', pcm: Buffer.from('crash'), reference: ref })
    ).rejects.toThrow('声纹工作线程已退出')

    const rebuilt = await worker.request<{ instanceId: string }>({
      kind: 'score',
      pcm: Buffer.from('ok'),
      reference: ref
    })
    expect(rebuilt.instanceId).not.toBe(first.instanceId)
    worker.stop()
  })

  it('取消在途录入后立即拒绝并隔离迟到结果', async () => {
    const worker = new InferenceWorker('unused.onnx', 1, {
      workerPath: mockWorkerPath,
      enrollTimeoutMs: 500
    })

    const enrollPromise = worker.request({ kind: 'enroll', pcm: Buffer.from('slow') })
    worker.stop()
    await expect(enrollPromise).rejects.toThrow('声纹任务已取消')

    const next = await worker.request<{ mode: string }>({ kind: 'warmup' })
    expect(next.mode).toBe('warmup')
    worker.stop()
  })
})
