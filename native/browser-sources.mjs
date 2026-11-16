import { BrowserWindow } from 'electron'
import { validateBrowserSource } from './browser-policy.mjs'

export class BrowserSourceManager {
  constructor(onFrame, onError) {
    this.onFrame = onFrame
    this.onError = onError
    this.sources = new Map()
  }

  async open(config) {
    const id = String(config?.id ?? '')
    const url = validateBrowserSource(id, config?.url)
    if (!this.sources.has(id) && this.sources.size >= 8) throw new Error('A maximum of 8 browser sources can run at once')
    const existing = this.sources.get(id)
    if (existing) {
      if (existing.url !== url) {
        existing.url = url
        await existing.window.webContents.loadURL(url)
      }
      return { ok: true, id }
    }
    const window = new BrowserWindow({
      width: 1280, height: 720, show: false,
      backgroundColor: '#000000', autoHideMenuBar: true,
      webPreferences: {
        offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false,
        webSecurity: true, allowRunningInsecureContent: false, safeDialogs: true,
        devTools: false, partition: `syrudas-browser-${id}`, backgroundThrottling: false,
      },
    })
    const contents = window.webContents
    contents.setFrameRate(12)
    contents.setAudioMuted(true)
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.session.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    contents.session.setPermissionCheckHandler(() => false)
    contents.on('will-navigate', (event, destination) => {
      if (!/^https?:\/\//i.test(destination)) event.preventDefault()
    })
    contents.on('paint', (_event, _dirty, image) => {
      if (window.isDestroyed() || image.isEmpty()) return
      const frame = image.resize({ width: 1280, height: 720, quality: 'good' }).toPNG()
      this.onFrame?.({ id, width: 1280, height: 720, image: frame })
    })
    contents.on('render-process-gone', (_event, details) => this.onError?.({ id, error: `Browser renderer stopped: ${details.reason}` }))
    contents.on('did-fail-load', (_event, code, description, destination, mainFrame) => {
      if (mainFrame && code !== -3) this.onError?.({ id, error: `Browser source failed to load: ${description}` })
    })
    const source = { window, url }
    this.sources.set(id, source)
    contents.on('destroyed', () => this.sources.delete(id))
    try {
      await contents.loadURL(url)
      return { ok: true, id }
    } catch (error) {
      if (String(error?.message).includes('ERR_ABORTED')) return { ok: true, id }
      this.close(id)
      throw error
    }
  }

  close(id) {
    const source = this.sources.get(String(id))
    if (!source) return { ok: true }
    this.sources.delete(String(id))
    if (!source.window.isDestroyed()) {
      source.window.webContents.removeAllListeners('paint')
      source.window.destroy()
    }
    return { ok: true }
  }

  dispose() {
    for (const id of this.sources.keys()) this.close(id)
  }
}
