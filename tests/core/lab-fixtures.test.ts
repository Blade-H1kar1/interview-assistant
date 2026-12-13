import { existsSync } from 'node:fs'
import { expect, it } from 'vitest'
import { loadScene } from '../../src/main/lab/fixtures'

it.skipIf(!existsSync('音频/百炼'))('场景保留原音频坐标，裁切后的转写和分轨从零对齐', () => {
  const scene = loadScene(2, 'dual')
  expect(scene.reference).toHaveLength(6)
  expect(scene.reference[0].start - scene.offset).toBe(350)
  expect(scene.fixture.tracks.mic.length).toBe(scene.fixture.mixed.length)
  expect(scene.fixture.events.every(item => item.atMs >= 0)).toBe(true)
  expect(scene.fixture.events.some(item => item.event.text.includes('慢查询'))).toBe(true)
  expect(scene.fixture.events.some(item => item.event.text.includes('全部状态'))).toBe(false)
  expect(loadScene(5, 'mic').fixture.events.every(item => item.channel === 'mic')).toBe(true)
})
