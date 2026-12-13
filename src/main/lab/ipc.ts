import { dialog, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { AsrProviderPort, VoiceprintMatcherPort } from '../core/ports'
import { audioPath } from './fixtures'
import { createLab } from './session'

export function registerLab(matcher: VoiceprintMatcherPort, provider: AsrProviderPort) {
  const folder = join(process.cwd(), 'test-results', 'lab', 'reports')
  let lab: ReturnType<typeof createLab> | undefined
  const windows = new WeakSet<Electron.WebContents>()
  function get(event: IpcMainInvokeEvent) {
    const frame = event.senderFrame
    const devUrl = new URL(process.env.ELECTRON_RENDERER_URL!)
    if (!frame || frame !== event.sender.mainFrame || new URL(frame.url).origin !== devUrl.origin) {
      throw new Error('仅限本地开发窗口')
    }
    if (!windows.has(event.sender)) {
      windows.add(event.sender)
      event.sender.once('destroyed', () => lab?.stop())
    }
    return lab ??= createLab(folder, matcher, provider)
  }
  ipcMain.handle('lab:state', event => get(event).state())
  ipcMain.handle('lab:run', (event, batch) => get(event).run(batch))
  ipcMain.handle('lab:stop', event => get(event).stop())
  ipcMain.handle('lab:report', (event, id) => get(event).report(id))
  ipcMain.handle('lab:audio', event => {
    get(event)
    return readFile(audioPath)
  })
  ipcMain.handle('lab:save', async (event, id) => {
    const report = get(event).report(id)
    const result = await dialog.showSaveDialog({
      defaultPath: `测试报告-${report.id}.json`, filters: [{ name: 'JSON', extensions: ['json'] }]
    })
    if (!result.filePath || result.canceled) return false
    await writeFile(result.filePath, JSON.stringify(report, null, 2))
    return true
  })
}
