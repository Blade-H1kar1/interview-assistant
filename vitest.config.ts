import { buildSync } from 'esbuild'
import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

const worker = resolve('test-results/voiceprint-worker.js')
if (process.env.LAB_VOICEPRINT_DIR) {
  buildSync({
    entryPoints: ['src/main/adapters/voiceprint-worker.ts'], bundle: true,
    platform: 'node', external: ['sherpa-onnx-node'], outfile: worker,
    alias: { '@shared': resolve('src/shared') }
  })
}

export default defineConfig({
  define: { __VOICEPRINT_WORKER__: JSON.stringify(worker) },
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared'),
      '@renderer': resolve(__dirname, 'src/renderer/src')
    }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/renderer/src/**/*.test.ts']
  }
})
