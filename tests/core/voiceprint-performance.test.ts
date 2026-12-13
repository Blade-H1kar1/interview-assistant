import { it, expect } from 'vitest'
import { SherpaOnnxVoiceprintMatcher } from '../../src/main/adapters/sherpa-voiceprint-matcher'
import { openDatabase } from '../../src/main/core/db'
import { VoiceprintService } from '../../src/main/core/voiceprint-service'
import { loadScene } from '../../src/main/lab/fixtures'
import { FakeClock } from '../fakes/fake-desktop-host'

it.runIf(process.env.LAB_VOICEPRINT_DIR)('真实 CAM++ 预热后测量单句评分和多窗口录入', async () => {
  const { fixture } = loadScene(0, 'mic')
  const db = openDatabase(':memory:')
  const matcher = new SherpaOnnxVoiceprintMatcher({ modelsDir: process.env.LAB_VOICEPRINT_DIR! })
  const service = new VoiceprintService({ matcher, db, clock: new FakeClock() })
  const enroll = () => service.enroll(fixture.enrollment, { profileId: 'bench' })
  const short = fixture.enrollment.subarray(0, 1300 * 32)
  const long = fixture.mixed.subarray(30000 * 32, 47900 * 32)
  try {
    await enroll()
    console.log('enrollment ms', fixture.enrollment.length / 32)
    for (const run of [() => service.scoreSegment(short), () => service.scoreSegment(long), enroll]) {
      const warm = await run()
      if ('similarity' in warm) expect(warm.similarity).toBeTypeOf('number')
      const samples = []
      for (let i = 0; i < 10; i++) {
        const start = performance.now()
        const pending = run()
        const sync = performance.now() - start
        const result = await pending
        const elapsed = performance.now() - start
        expect(sync).toBeLessThan(50)
        samples.push([+sync.toFixed(2), +elapsed.toFixed(2)])
        if ('similarity' in result) expect(result.similarity).toEqual((warm as typeof result).similarity)
      }
      console.log(JSON.stringify(samples), 'RSS MiB', Math.round(process.memoryUsage().rss / 2 ** 20))
    }
  } finally {
    matcher.reset()
    db.close()
  }
}, 60000)
