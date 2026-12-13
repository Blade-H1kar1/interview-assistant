import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

const RENDERER_PORT_CANDIDATES = [5173, 15173, 15174, 15175, 15176, 15177, 25173, 25174]

function canListenOnPort(port: number, host = '127.0.0.1'): Promise<boolean> {
  return new Promise((resolvePort) => {
    const server = createServer()
    server.unref()
    server.once('error', () => resolvePort(false))
    server.once('listening', () => {
      server.close(() => resolvePort(true))
    })
    server.listen(port, host)
  })
}

async function resolveAvailablePort(candidates: readonly number[]): Promise<number> {
  for (const port of candidates) {
    if (await canListenOnPort(port)) {
      return port
    }
  }
  return 0
}

export default defineConfig(async ({ command }) => {
  const lab = { __REPLAY_LAB__: JSON.stringify(command === 'serve') }
  const rendererPort = command === 'serve' ? await resolveAvailablePort(RENDERER_PORT_CANDIDATES) : undefined

  return {
    main: {
      build: { rollupOptions: { input: {
        index: resolve('src/main/index.ts'),
        'voiceprint-worker': resolve('src/main/adapters/voiceprint-worker.ts')
      } } },
      plugins: [externalizeDepsPlugin({ include: ['pdfjs-dist'] })],
      define: {
        ...lab,
        __BUNDLED_SHARE_PAYLOAD__: JSON.stringify(process.env.INTERVIEW_ASSIST_SHARE_PAYLOAD || '')
      },
      resolve: {
        alias: {
          '@shared': resolve('src/shared')
        }
      }
    },
    preload: {
      define: lab,
      plugins: [externalizeDepsPlugin()],
      resolve: {
        alias: {
          '@shared': resolve('src/shared')
        }
      }
    },
    renderer: {
      define: lab,
      server: rendererPort !== undefined ? { host: '127.0.0.1', port: rendererPort, strictPort: false } : undefined,
      resolve: {
        alias: {
          '@shared': resolve('src/shared'),
          '@renderer': resolve('src/renderer/src')
        }
      },
      plugins: [react(), tailwindcss()]
    }
  }
})
