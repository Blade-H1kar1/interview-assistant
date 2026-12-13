import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { LabConfig } from '@shared/replay-lab'
import { createLab } from '../../src/main/lab/session'
import { FakeAsrProvider } from '../fakes/fake-asr-provider'
import { FakeVoiceprintMatcher } from '../fakes/fake-voiceprint-matcher'

const config: LabConfig = {
  capture: 'dual', scene: 2, silence: 500, mode: 'offline', polish: 'off',
  answer: 'standard', effort: 'low', budget: 1, model: 'qwen3.7-plus',
  voiceprint: false, threshold: 0.55, speakerAI: false
}

it.skipIf(!existsSync('音频/百炼'))('批量离线对比、预算拦截和本地报告恢复不泄露密钥', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'replay-lab-'))
  const provider = new FakeAsrProvider()
  const key = 'private-placeholder'
  const open = () => createLab(folder, new FakeVoiceprintMatcher(), provider, {
    ai: key, asr: key, model: config.model
  })
  try {
    const lab = open()
    lab.run([config, { ...config, silence: 800 }])
    expect(() => lab.run([config])).toThrow()
    await vi.waitFor(() => expect(lab.state().running).toBe(false), { timeout: 5000 })
    const restored = open()
    expect(restored.state().history.map(row => row.status)).toEqual(['done', 'done'])
    const report = restored.report(restored.state().history[0].id)
    expect(report.events.some(row => row.kind === 'qa' && row.prompt)).toBe(true)
    expect(existsSync(join(folder, `${report.id}.diag.md`))).toBe(true)
    expect(existsSync(join(folder, 'latest.diag.md'))).toBe(true)
    expect(provider.openedStreams).toHaveLength(0)
    expect(JSON.stringify(lab.state())).not.toContain(key)
    expect(() => lab.report('../share-secrets.local')).toThrow()
    expect(() => lab.run([{ ...config, mode: 'ai' }])).toThrow(/预算/)
    lab.run([config, config])
    await lab.stop()
    expect(lab.state().running).toBe(false)
    expect(lab.state().current?.status).toBe('stopped')
    expect(lab.state().current?.diagnosis?.expectedTurns).toBe(0)
    expect(lab.state().current?.metrics.missedRate).toBeUndefined()
    expect(lab.state().current?.events.some(e => e.kind === 'reference')).toBe(false)
    expect(lab.state().history).toHaveLength(3)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
