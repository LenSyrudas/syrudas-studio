import { app, BrowserWindow, clipboard, desktopCapturer, dialog, globalShortcut, ipcMain, screen, session, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { NativeEncoder } from './encoder.mjs'
import { saveWebmReplay } from './replay.mjs'
import { TwitchChatClient, TwitchEventSubClient, YouTubeChatClient, updateTwitchChannel } from './platforms.mjs'
import { BrowserSourceManager } from './browser-sources.mjs'
import { GameCaptureManager, gameCaptureAvailable } from './gamecap.mjs'
import { AppAudioManager, appAudioAvailable, listAppAudioSessions } from './appaudio.mjs'
import { VirtualCameraManager, virtualCameraAvailable, virtualCameraInstalled, installVirtualCamera, uninstallVirtualCamera } from './vcam.mjs'
import { readObsAssets, readProjectText, saveProjectText } from './projects.mjs'
import { defaultRecordingFolder, ensureRecordingFolder, readRecordingFolderPreference, suggestRecordingFile, writeRecordingFolderPreference } from './recording-path.mjs'
import { RemoteControlServer } from './remote.mjs'
import { diag, logSessionHeader, logDisplays, startMainWatchdog, flushDiagnostics } from './diagnostics.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const encoder = new NativeEncoder() // capability probing and engine info
// Per-platform encode sessions: destinations with distinct encoder overrides
// each get their own NativeEncoder (FFmpeg scales/rate-shapes per session).
const streamSessions = new Map()
const MAX_STREAM_SESSIONS = 4
const sessionName = (value) => {
  const cleaned = String(value ?? 'main').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40)
  return cleaned || 'main'
}
const getStreamSession = (id, create = false) => {
  let session = streamSessions.get(id)
  if (!session && create) {
    if (streamSessions.size >= MAX_STREAM_SESSIONS) throw new Error(`At most ${MAX_STREAM_SESSIONS} parallel encoder sessions are supported — group destinations with matching settings`)
    session = new NativeEncoder()
    streamSessions.set(id, session)
  }
  return session
}
const killStreamSessions = () => { for (const session of streamSessions.values()) session.kill() }
const recordingEncoder = new NativeEncoder()
// Diagnostics counters for the recording path (see native/diagnostics.mjs).
let recChunkCount = 0
let recSlowWrites = 0
let recTailDumped = false
const verticalEncoder = new NativeEncoder()
const authorizedRecordingPaths = new Map()
const pendingRemoteCommands = new Map()
let mainWindow = null
let requestedCaptureId = ''
const remote = new RemoteControlServer((action, payload) => new Promise((resolve, reject) => {
  if (!mainWindow || mainWindow.isDestroyed()) { reject(new Error('The studio window is unavailable')); return }
  const id = randomUUID()
  const timeout = setTimeout(() => { pendingRemoteCommands.delete(id); reject(new Error('The studio did not respond in time')) }, 15_000)
  pendingRemoteCommands.set(id, { resolve: (result) => { clearTimeout(timeout); resolve(result) }, reject })
  mainWindow.webContents.send('syrudas:remote-command', { id, action, payload })
}))
ipcMain.on('syrudas:remote-response', (_event, response) => {
  const pending = pendingRemoteCommands.get(String(response?.id ?? ''))
  if (!pending) return
  pendingRemoteCommands.delete(String(response.id))
  pending.resolve(response.result ?? { ok: false, error: 'No response from the studio' })
})
const sendPlatform = (channel, payload) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload)
}
const cleanMessage = (message) => ({ ...message, author: String(message.author).slice(0, 80), text: String(message.text).slice(0, 500) })
const twitchChat = new TwitchChatClient({
  onStatus: (status) => sendPlatform('syrudas:platform-status', status),
  onMessage: (message) => sendPlatform('syrudas:chat-message', cleanMessage(message)),
  onAlert: (message) => sendPlatform('syrudas:chat-alert', cleanMessage(message)),
})
const youtubeChat = new YouTubeChatClient({
  onStatus: (status) => sendPlatform('syrudas:platform-status', status),
  onMessage: (message) => sendPlatform('syrudas:chat-message', cleanMessage(message)),
  onAlert: (message) => sendPlatform('syrudas:chat-alert', cleanMessage(message)),
})
const twitchAlerts = new TwitchEventSubClient({
  onStatus: (status) => sendPlatform('syrudas:alert-status', status),
  onAlert: (message) => sendPlatform('syrudas:chat-alert', cleanMessage(message)),
})
const browserSources = new BrowserSourceManager(
  (frame) => sendPlatform('syrudas:browser-frame', frame),
  (error) => sendPlatform('syrudas:browser-error', error),
)
const gameCaptures = new GameCaptureManager(
  (frame) => sendPlatform('syrudas:gamecap-frame', frame),
  (status) => {
    sendPlatform('syrudas:gamecap-status', status)
    // Capture lifecycle to diagnostics.log so helper failures (e.g.
    // obs_reset_video rc=-1) are visible in the same timeline as freezes.
    diag('gamecap', `status id=${status.id} state=${status.state ?? '?'}${status.message ? ` msg=${String(status.message).slice(0, 1200)}` : ''}`)
  },
)
const appAudio = new AppAudioManager(
  (pcm) => sendPlatform('syrudas:appaudio-pcm', pcm),
  (status) => sendPlatform('syrudas:appaudio-status', status),
)
const virtualCamera = new VirtualCameraManager(
  (status) => sendPlatform('syrudas:vcam-status', status),
)

function sendStatus(status, session = 'main') {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('syrudas:engine-status', { ...status, session })
}

function sendRecordingStatus(status) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('syrudas:recording-status', status)
}

// Stop IPC must always answer: a teardown that wedges must not leave the
// renderer awaiting forever with dead buttons. The bound sits above the
// longest honest teardown (file workers get 15s to finalize; encoder stop
// caps itself at 25s), so a timeout here is a real stall — and is reported.
const withStopDeadline = (promise, label) => Promise.race([
  promise,
  new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, error: `${label} is taking longer than expected — check its output folder before closing the app` }), 30_000)
    timer.unref?.()
  }),
])

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1580,
    height: 960,
    minWidth: 1100,
    minHeight: 700,
    show: false,
    backgroundColor: '#0d110f',
    title: 'Syrudas',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged,
      // Recording/streaming must keep rendering while the user plays
      // fullscreen — otherwise Chromium throttles rAF on the occluded window
      // and the program canvas only repaints a few times per second.
      backgroundThrottling: false,
    },
  })
  mainWindow.once('ready-to-show', () => mainWindow.show())
  mainWindow.on('close', () => browserSources.dispose())
  mainWindow.on('closed', () => { mainWindow = null; killStreamSessions() })
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // Freeze diagnostics: log window moves/resizes (throttled) and renderer
  // health events so a reproduce-and-send-log pass shows exactly what stalled.
  let lastMoveLog = 0
  const logWindowGeometry = (kind) => {
    const now = Date.now()
    if (now - lastMoveLog < 500 || !mainWindow || mainWindow.isDestroyed()) return
    lastMoveLog = now
    diag('window', kind, mainWindow.getBounds())
  }
  mainWindow.on('move', () => logWindowGeometry('move'))
  mainWindow.on('resize', () => logWindowGeometry('resize'))
  mainWindow.webContents.on('unresponsive', () => diag('renderer', 'WEBCONTENTS UNRESPONSIVE'))
  mainWindow.webContents.on('responsive', () => diag('renderer', 'webcontents responsive again'))
  mainWindow.webContents.on('render-process-gone', (_event, details) => diag('renderer', 'RENDER PROCESS GONE', { reason: details.reason, exitCode: details.exitCode }))
  mainWindow.webContents.on('preload-error', (_event, preloadPath, error) => diag('renderer', 'PRELOAD ERROR', { preloadPath, error: String(error) }))
  mainWindow.loadFile(path.join(__dirname, '../dist/index.html'))
}

// One-time rename migration: carry the legacy "Emit Studio" profile (settings,
// scenes, localStorage) into the new Syrudas userData directory. Electron may
// already have created the new directory, so merge entry by entry instead of
// renaming the directory itself.
try {
  const legacyUserData = path.join(app.getPath('appData'), 'emit-studio')
  const currentUserData = app.getPath('userData')
  if (currentUserData !== legacyUserData && fs.existsSync(legacyUserData)) {
    fs.mkdirSync(currentUserData, { recursive: true })
    for (const entry of fs.readdirSync(legacyUserData)) {
      const from = path.join(legacyUserData, entry)
      const to = path.join(currentUserData, entry)
      if (!fs.existsSync(to)) fs.renameSync(from, to)
    }
    if (fs.readdirSync(legacyUserData).length === 0) fs.rmdirSync(legacyUserData)
  }
} catch (error) { console.warn('Legacy profile migration skipped:', error instanceof Error ? error.message : error) }

// Keep the renderer at full speed while the user plays a game fullscreen on
// top of Syrudas: otherwise Chromium marks the covered window occluded and
// throttles rAF/compositing, so the program canvas stops repainting and
// canvas.captureStream() emits duplicate frames (choppy recordings).
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.commandLine.appendSwitch('disable-renderer-backgrounding')

const singleInstance = app.requestSingleInstanceLock()
if (!singleInstance) app.quit()
else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore()
      mainWindow.focus()
    }
  })

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback(permission === 'media' || permission === 'display-capture')
    })
    session.defaultSession.setDisplayMediaRequestHandler(async (_request, callback) => {
      try {
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 } })
        const selected = sources.find((source) => source.id === requestedCaptureId)
        const primary = selected ?? sources.find((source) => source.id.startsWith('screen:')) ?? sources[0]
        requestedCaptureId = ''
        if (!primary) throw new Error('No capture sources are available')
        callback({ video: primary, audio: primary.id.startsWith('screen:') ? 'loopback' : undefined })
      } catch {
        requestedCaptureId = ''
        callback({})
      }
    })
    // Freeze diagnostics: session header, main-loop watchdog, GPU/child
    // process events, display topology changes, and a 2 s sampler for
    // recording chunk flow + game capture frame flow.
    logSessionHeader()
    startMainWatchdog()
    app.on('gpu-process-crashed', (_event, killed) => diag('gpu', 'GPU PROCESS CRASHED', { killed }))
    app.on('child-process-gone', (_event, details) => diag('process', 'CHILD PROCESS GONE', { type: details.type, reason: details.reason, exitCode: details.exitCode }))
    screen.on('display-added', () => logDisplays('display-added'))
    screen.on('display-removed', () => logDisplays('display-removed'))
    screen.on('display-metrics-changed', (_event, display, changedMetrics) => logDisplays(`display-metrics-changed id=${display.id} metrics=${changedMetrics.join(',')}`))
    let lastRecChunks = 0
    const lastGameFrames = new Map()
    const sampler = setInterval(() => {
      try {
        if (recChunkCount !== lastRecChunks) {
          diag('encoder', `REC chunks +${recChunkCount - lastRecChunks} total=${recChunkCount} slowWrites=${recSlowWrites}`)
          lastRecChunks = recChunkCount
        }
        for (const [id, capture] of gameCaptures.captures ?? []) {
          const prev = lastGameFrames.get(id) ?? 0
          if (capture.frames !== prev) diag('gamecap', `frames id=${id} +${capture.frames - prev} total=${capture.frames}${capture.dropped ? ` dropped=${capture.dropped}` : ''}`)
          lastGameFrames.set(id, capture.frames)
        }
      } catch { /* ignore */ }
    }, 2000)
    sampler.unref?.()
    createWindow()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
  })
}

// Graceful shutdown: stop() flushes FFmpeg's final metadata so recordings
// (especially MP4) are valid files. kill() truncates them, so it is only the
// bounded fallback when a stop wedges.
const stopEncoder = (engine) => new Promise((resolve) => {
  const timer = setTimeout(resolve, 4000)
  timer.unref?.()
  Promise.resolve()
    .then(() => (engine?.running ? engine.stop() : undefined))
    .catch(() => {})
    .then(() => { clearTimeout(timer); resolve() })
})
let quitting = false
app.on('before-quit', (event) => {
  if (quitting) return
  quitting = true
  event.preventDefault()
  void (async () => {
    await Promise.all([
      ...[...streamSessions.values()].map(stopEncoder),
      stopEncoder(recordingEncoder),
      stopEncoder(verticalEncoder),
    ])
    streamSessions.clear()
    killStreamSessions()
    recordingEncoder.kill()
    verticalEncoder.kill()
    twitchChat.disconnect(); twitchAlerts.disconnect(); youtubeChat.disconnect(); browserSources.dispose(); gameCaptures.dispose(); appAudio.dispose(); virtualCamera.dispose(); void remote.stop()
    for (const pending of pendingRemoteCommands.values()) pending.reject(new Error('Studio is closing'))
    pendingRemoteCommands.clear()
    diag('session', 'before-quit (clean shutdown)')
    flushDiagnostics()
    app.quit()
  })()
})
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })

ipcMain.handle('syrudas:engine-info', async () => ({
  native: true,
  platform: process.platform,
  encoder: 'Hardware H.264 / AAC · Auto detect',
  version: app.getVersion(),
  ...await encoder.getCapabilities(),
}))

// Windows source ids carry the owning pid ("window:<pid>:<hwnd>"). Game
// capture targets bind to the exe name, which survives the window-title
// changes games make between windowed, borderless, and fullscreen modes, so
// the picker resolves pid -> exe once per listing.
const processNameByPid = () => new Promise((resolve) => {
  execFile('tasklist', ['/FO', 'CSV', '/NH'], { windowsHide: true, encoding: 'utf8', timeout: 5000 }, (error, stdout) => {
    const names = new Map()
    if (error) return resolve(names)
    for (const line of stdout.split('\n')) {
      const match = /^"([^"]+)","(\d+)"/.exec(line.trim())
      if (match) names.set(match[2], match[1])
    }
    resolve(names)
  })
})

ipcMain.handle('syrudas:capture-sources', async () => {
  const sources = await desktopCapturer.getSources({
    types: ['screen', 'window'],
    thumbnailSize: { width: 480, height: 270 },
    fetchWindowIcons: true,
  })
  const processes = await processNameByPid()
  return sources.map((source) => {
    const isScreen = source.id.startsWith('screen:')
    const pid = isScreen ? '' : (source.id.split(':')[1] ?? '')
    return {
      id: source.id,
      name: source.name,
      kind: isScreen ? 'screen' : 'window',
      exe: processes.get(pid),
      thumbnail: source.thumbnail.isEmpty() ? undefined : source.thumbnail.toDataURL(),
      appIcon: source.appIcon && !source.appIcon.isEmpty() ? source.appIcon.toDataURL() : undefined,
    }
  })
})

ipcMain.handle('syrudas:capture-select', async (_event, id) => {
  requestedCaptureId = String(id ?? '').slice(0, 200)
  return { ok: true }
})

ipcMain.handle('syrudas:gamecap-start', async (_event, config) => gameCaptures.start(config))
ipcMain.handle('syrudas:gamecap-stop', async (_event, id) => gameCaptures.stop(id))
ipcMain.handle('syrudas:gamecap-available', async () => ({ ok: true, available: gameCaptureAvailable() }))

ipcMain.handle('syrudas:appaudio-start', async (_event, config) => appAudio.start(config))
ipcMain.handle('syrudas:appaudio-stop', async (_event, id) => appAudio.stop(id))
ipcMain.handle('syrudas:appaudio-available', async () => ({ ok: true, available: appAudioAvailable() }))
ipcMain.handle('syrudas:appaudio-list', async () => listAppAudioSessions())

ipcMain.handle('syrudas:vcam-available', async () => ({ ok: true, available: virtualCameraAvailable() }))
ipcMain.handle('syrudas:vcam-installed', async () => ({ ok: true, installed: await virtualCameraInstalled() }))
ipcMain.handle('syrudas:vcam-install', async () => installVirtualCamera())
ipcMain.handle('syrudas:vcam-uninstall', async () => uninstallVirtualCamera())
ipcMain.handle('syrudas:vcam-start', async (_event, config) => virtualCamera.start(config))
ipcMain.handle('syrudas:vcam-stop', async () => virtualCamera.stop())
ipcMain.on('syrudas:vcam-frame', (_event, frame) => virtualCamera.pushFrame(frame))

function sanitizeMultitrackTracks(input) {
  return input
    .map((track) => ({
      width: Math.max(160, Math.min(3840, Math.round(Number(track?.width) || 0))),
      height: Math.max(90, Math.min(2160, Math.round(Number(track?.height) || 0))),
      fps: track?.fps === 60 ? 60 : 30,
      bitrate: Math.max(1, Math.min(10, Number(track?.bitrate) || 4)),
    }))
    .filter((track) => track.width > 0 && track.height > 0)
}

function sanitizeStreamConfig(config) {
  const tracks = sanitizeMultitrackTracks(Array.isArray(config?.multitrack?.tracks) ? config.multitrack.tracks.slice(0, 5) : [])
  return {
    resolution: config?.resolution,
    fps: config?.fps,
    bitrate: config?.bitrate,
    audioBitrate: config?.audioBitrate,
    hasAudio: config?.hasAudio !== false,
    autoReconnect: config?.autoReconnect !== false,
    videoEncoder: config?.videoEncoder,
    qualityPreset: config?.qualityPreset,
    rateControl: config?.rateControl,
    keyframeInterval: config?.keyframeInterval,
    streamCodec: ['hevc', 'av1'].includes(config?.streamCodec) ? config.streamCodec : 'h264',
    nvencPreset: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'].includes(config?.nvencPreset) ? config.nvencPreset : undefined,
    tuning: ['hq', 'll', 'ull'].includes(config?.tuning) ? config.tuning : undefined,
    multipass: ['disabled', 'qres', 'fullres'].includes(config?.multipass) ? config.multipass : undefined,
    bFrames: Number.isInteger(Number(config?.bFrames)) && Number(config.bFrames) >= 0 && Number(config.bFrames) <= 4 ? Number(config.bFrames) : undefined,
    profile: ['baseline', 'main', 'high'].includes(config?.profile) ? config.profile : undefined,
    vodTrack: config?.vodTrack === true,
    ...(tracks.length ? { multitrack: { tracks } } : {}),
    destinations: Array.isArray(config?.destinations) ? config.destinations.map((item) => ({
      id: String(item?.id ?? item?.name ?? '').slice(0, 80),
      name: String(item?.name ?? '').slice(0, 80),
      serverUrl: String(item?.serverUrl ?? '').slice(0, 2048),
      streamKey: String(item?.streamKey ?? '').slice(0, 2048),
      vodTrack: item?.vodTrack === true,
    })) : [],
  }
}

ipcMain.handle('syrudas:engine-start', async (_event, config) => {
  const session = sessionName(config?.session)
  try {
    const engine = getStreamSession(session, true)
    try {
      return await engine.start(sanitizeStreamConfig(config), (status) => sendStatus(status, session))
    } catch (error) {
      // A failed start must not hold one of the four encoder slots hostage.
      if (!engine.running && streamSessions.get(session) === engine) streamSessions.delete(session)
      throw error
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The native encoder could not start' }
  }
})

ipcMain.handle('syrudas:engine-chunk', async (_event, sessionId, chunk) => {
  try {
    const engine = getStreamSession(sessionName(sessionId))
    if (!engine) throw new Error('The encoder session is not running')
    await engine.writeChunk(chunk)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Frame delivery failed' }
  }
})

ipcMain.handle('syrudas:engine-vod-chunk', async (_event, sessionId, chunk) => {
  try {
    const engine = getStreamSession(sessionName(sessionId))
    if (!engine) throw new Error('The encoder session is not running')
    await engine.writeVodChunk(chunk)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'VOD audio delivery failed' }
  }
})

ipcMain.handle('syrudas:engine-stop', async (_event, sessionId) => {
  try {
    const engine = getStreamSession(sessionName(sessionId))
    if (!engine) return { ok: true }
    const result = await withStopDeadline(engine.stop(), 'Stopping the stream')
    if (!engine.running) streamSessions.delete(sessionName(sessionId))
    return result
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The encoder could not stop cleanly' }
  }
})

ipcMain.handle('syrudas:engine-reconnect', async (_event, id, sessionId) => {
  try {
    const engine = getStreamSession(sessionName(sessionId))
    if (!engine) return { ok: false, error: 'The encoder session is not running' }
    return await engine.reconnectDestination(String(id ?? '').slice(0, 80))
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The destination could not reconnect' }
  }
})

// Vertical track (Aitum-style portrait canvas) — an independent encoder session
// with its own destinations, status channel, and reconnect control.
const sendVerticalStatus = (status) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('syrudas:vertical-status', status)
}

ipcMain.handle('syrudas:vertical-start', async (_event, config) => {
  try {
    return await verticalEncoder.start(sanitizeStreamConfig(config), sendVerticalStatus)
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The vertical encoder could not start' }
  }
})

ipcMain.handle('syrudas:vertical-chunk', async (_event, chunk) => {
  try {
    await verticalEncoder.writeChunk(chunk)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Vertical frame delivery failed' }
  }
})

ipcMain.handle('syrudas:vertical-stop', async () => {
  try {
    return await withStopDeadline(verticalEncoder.stop(), 'Stopping the vertical stream')
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The vertical encoder could not stop cleanly' }
  }
})

ipcMain.handle('syrudas:vertical-reconnect', async (_event, id) => {
  try {
    return await verticalEncoder.reconnectDestination(String(id ?? '').slice(0, 80))
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The vertical destination could not reconnect' }
  }
})

ipcMain.handle('syrudas:recording-choose', async (_event, options) => {
  // One-click recording: no modal save dialog by default. Native save dialogs
  // can open behind other windows or on a second monitor and never resolve,
  // which left Record looking permanently hung with no error. The folder is
  // a saved preference; the dialog is available on request (manual: true).
  const config = typeof options === 'string' ? { format: options } : options ?? {}
  const format = ['mkv', 'flv', 'mp4'].includes(config.format) ? config.format : 'mkv'
  if (config.manual === true) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Choose recording destination',
      defaultPath: path.join(currentRecordingFolder(), `Syrudas recording ${stamp}.${format}`),
      filters: [{ name: `${format.toUpperCase()} video`, extensions: [format] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    const token = randomUUID()
    authorizedRecordingPaths.set(token, result.filePath)
    return { ok: true, token, path: result.filePath, format }
  }
  const filePath = suggestRecordingFile(ensureRecordingFolder(currentRecordingFolder()), format)
  const token = randomUUID()
  authorizedRecordingPaths.set(token, filePath)
  return { ok: true, token, path: filePath, format }
})

const recordingPreferencesPath = () => path.join(app.getPath('userData'), 'recording-folder.json')
const currentRecordingFolder = () => {
  try {
    return readRecordingFolderPreference(recordingPreferencesPath(), app.getPath('videos'))
  } catch {
    return defaultRecordingFolder(app.getPath('videos'))
  }
}

ipcMain.handle('syrudas:recording-folder-get', () => ({ ok: true, folder: currentRecordingFolder() }))

ipcMain.handle('syrudas:recording-folder-set', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose the recordings folder',
      defaultPath: currentRecordingFolder(),
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled || !result.filePaths?.[0]) return { ok: false, canceled: true }
    const folder = ensureRecordingFolder(result.filePaths[0])
    writeRecordingFolderPreference(recordingPreferencesPath(), folder)
    return { ok: true, folder }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The folder could not be selected' }
  }
})

ipcMain.handle('syrudas:recording-start', async (_event, config) => {
  try {
    const token = String(config?.recordingToken ?? '')
    const filePath = authorizedRecordingPaths.get(token)
    if (!filePath) throw new Error('Choose a recording location with the native file picker')
    const format = ['mkv', 'flv', 'mp4'].includes(config?.format) ? config.format : 'mkv'
    recChunkCount = 0
    recSlowWrites = 0
    recTailDumped = false
    diag('recording', 'start', { resolution: config?.resolution, fps: config?.fps, bitrate: config?.bitrate, format, path: filePath })
    return await recordingEncoder.start({
      resolution: config?.resolution,
      fps: config?.fps,
      bitrate: config?.bitrate,
      audioBitrate: config?.audioBitrate,
      hasAudio: config?.hasAudio !== false,
      autoReconnect: false,
      videoEncoder: config?.videoEncoder,
      qualityPreset: config?.qualityPreset,
      rateControl: config?.rateControl,
      keyframeInterval: config?.keyframeInterval,
      vodTrack: config?.vodTrack === true,
      destinations: [],
      localRecording: { path: filePath, format },
    }, (status) => {
      const file = status.recording
      sendRecordingStatus({ ...status, ...file, recording: file, state: file?.state === 'error' ? 'error' : status.state })
      if ((status.state === 'error' || status.state === 'stopped') && !recTailDumped) {
        recTailDumped = true
        diag('encoder', `ffmpeg ${status.state} log tail`, recordingEncoder.lastLog?.split('\n').filter(Boolean).slice(-6).join(' | '))
      }
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The recording encoder could not start' }
  }
})

ipcMain.handle('syrudas:recording-chunk', async (_event, chunk) => {
  const started = Date.now()
  try {
    await recordingEncoder.writeChunk(chunk)
    const elapsed = Date.now() - started
    recChunkCount += 1
    if (elapsed > 250) {
      recSlowWrites += 1
      diag('encoder', `REC WRITE SLOW ${elapsed}ms (backpressure)`)
    }
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Recording frame delivery failed' }
  }
})

ipcMain.handle('syrudas:recording-vod-chunk', async (_event, chunk) => {
  try {
    await recordingEncoder.writeVodChunk(chunk)
    return { ok: true }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Recording VOD audio delivery failed' }
  }
})

ipcMain.handle('syrudas:recording-stop', async () => {
  try {
    diag('recording', 'stop', { chunks: recChunkCount, slowWrites: recSlowWrites })
    const result = await withStopDeadline(recordingEncoder.stop(), 'Finalizing the recording')
    if (result?.timings) diag('recording', 'stop timings (ms)', { ...result.timings, chunks: recChunkCount, slowWrites: recSlowWrites })
    return result
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'The recording could not be finalized' }
  }
})

// Renderer-side diagnostics (rAF watchdog, heartbeats, errors) land here and
// are appended to the same diagnostics.log so main and renderer timelines line up.
ipcMain.on('syrudas:diag', (_event, entry) => {
  if (!entry || typeof entry.message !== 'string' || entry.message.length > 600) return
  const source = String(entry.source ?? 'renderer').replace(/[^a-z-]/gi, '').slice(0, 24) || 'renderer'
  diag(source, entry.message, entry.data)
})

ipcMain.handle('syrudas:recording-reveal', async (_event, requestedPath) => {
  const filePath = String(requestedPath || recordingEncoder.recordingStatus?.path || '')
  if (!filePath || ![...authorizedRecordingPaths.values()].includes(filePath)) return { ok: false, error: 'This recording is not available in the current session' }
  shell.showItemInFolder(filePath)
  return { ok: true }
})

ipcMain.handle('syrudas:replay-save', async (_event, chunk, durationSeconds) => {
  try {
    const data = Buffer.from(chunk ?? [])
    if (!data.length || data.length > 512 * 1024 * 1024) throw new Error('Replay must contain between 1 byte and 512 MB')
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'Save instant replay',
      defaultPath: path.join(app.getPath('videos'), `Syrudas replay ${new Date().toISOString().replace(/[:.]/g, '-')}.webm`),
      filters: [{ name: 'WebM replay', extensions: ['webm'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    await saveWebmReplay({ data, destination: result.filePath, durationSeconds, tempRoot: app.getPath('temp') })
    return { ok: true, path: result.filePath }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Replay could not be saved' }
  }
})

ipcMain.handle('syrudas:project-export', async (_event, content) => {
  try {
    const result = await dialog.showSaveDialog(mainWindow, { title: 'Export portable Syrudas project', defaultPath: path.join(app.getPath('documents'), `Syrudas project ${new Date().toISOString().slice(0, 10)}.syrudas.json`), filters: [{ name: 'Syrudas project', extensions: ['json'] }], properties: ['createDirectory', 'showOverwriteConfirmation'] })
    if (result.canceled || !result.filePath) return { ok: false, canceled: true }
    return await saveProjectText(result.filePath, content)
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Project export failed' } }
})
ipcMain.handle('syrudas:project-import', async () => {
  try {
    const result = await dialog.showOpenDialog(mainWindow, { title: 'Import project, OBS collection, or extension', filters: [{ name: 'Syrudas and OBS JSON', extensions: ['json'] }], properties: ['openFile'] })
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true }
    const filePath = result.filePaths[0]
    const content = await readProjectText(filePath)
    const raw = JSON.parse(content)
    const assets = raw?.format === 'syrudas-project' || raw?.format === 'syrudas-extension' ? {} : await readObsAssets(filePath, raw)
    return { ok: true, path: filePath, content, assets }
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Project import failed' } }
})
ipcMain.handle('syrudas:remote-start', async () => {
  try { return await remote.start() } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Remote control could not start' } }
})
ipcMain.handle('syrudas:remote-stop', async () => remote.stop())
ipcMain.on('syrudas:remote-event', (_event, message) => {
  const type = String(message?.type ?? '').slice(0, 60)
  if (!/^[a-z0-9._-]+$/i.test(type)) return
  let data = {}
  try {
    data = JSON.parse(JSON.stringify(message?.data ?? {}))
    if (JSON.stringify(data).length > 4096) data = {}
  } catch { data = {} }
  remote.emitEvent(type, data)
})
ipcMain.handle('syrudas:clipboard-write', (_event, value) => {
  if (typeof value !== 'string' || value.length > 16_384) return { ok: false, error: 'Invalid clipboard text' }
  clipboard.writeText(value)
  return { ok: true }
})
ipcMain.handle('syrudas:open-external', async (_event, value) => {
  try {
    const target = new URL(String(value ?? ''))
    const loopback = target.hostname === '127.0.0.1' || target.hostname === 'localhost'
    if (!(target.protocol === 'https:' || (target.protocol === 'http:' && loopback))) return { ok: false, error: 'Only https or loopback URLs can be opened' }
    await shell.openExternal(target.toString())
    return { ok: true }
  } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'The link could not be opened' } }
})

ipcMain.handle('syrudas:browser-open', async (_event, config) => {
  try { return await browserSources.open(config) } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Browser source could not open' } }
})
ipcMain.handle('syrudas:browser-close', async (_event, id) => browserSources.close(id))

ipcMain.handle('syrudas:twitch-connect', async (_event, config) => {
  try {
    return twitchChat.connect({
      channel: String(config?.channel ?? '').slice(0, 30),
      login: String(config?.login ?? '').slice(0, 30),
      token: String(config?.token ?? '').slice(0, 2048),
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Twitch chat could not connect' }
  }
})
ipcMain.handle('syrudas:twitch-disconnect', async () => { twitchChat.disconnect(); return { ok: true } })
ipcMain.handle('syrudas:youtube-connect', async (_event, config) => {
  try {
    return await youtubeChat.connect({
      token: String(config?.token ?? '').slice(0, 2048),
      videoId: String(config?.videoId ?? '').slice(0, 20),
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'YouTube chat could not connect' }
  }
})
ipcMain.handle('syrudas:youtube-disconnect', async () => { youtubeChat.disconnect(); return { ok: true } })
ipcMain.handle('syrudas:twitch-alerts-connect', async (_event, config) => {
  try {
    return await twitchAlerts.connect({
      token: String(config?.token ?? '').slice(0, 2048),
      clientId: String(config?.clientId ?? '').slice(0, 100),
      broadcasterId: String(config?.broadcasterId ?? '').slice(0, 30),
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Follower alerts could not connect' }
  }
})
ipcMain.handle('syrudas:twitch-alerts-disconnect', async () => { twitchAlerts.disconnect(); return { ok: true } })
ipcMain.handle('syrudas:twitch-update-channel', async (_event, config) => {
  try {
    return await updateTwitchChannel({
      token: String(config?.token ?? '').slice(0, 2048),
      clientId: String(config?.clientId ?? '').slice(0, 100),
      broadcasterId: String(config?.broadcasterId ?? '').slice(0, 30),
      title: String(config?.title ?? '').slice(0, 141),
      gameId: String(config?.gameId ?? '').slice(0, 30),
    })
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Twitch channel update failed' }
  }
})

const hotkeyActions = new Set(['transition', 'record', 'stream', 'mute', 'scene-1', 'scene-2', 'scene-3', 'scene-4', 'scene-5', 'scene-6', 'scene-7', 'scene-8', 'scene-9'])
ipcMain.handle('syrudas:hotkeys-update', async (_event, config) => {
  globalShortcut.unregisterAll()
  const failures = []
  for (const [action, accelerator] of Object.entries(config ?? {})) {
    if (!hotkeyActions.has(action) || typeof accelerator !== 'string' || !accelerator || accelerator.length > 60) continue
    try {
      const registered = globalShortcut.register(accelerator, () => {
        if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('syrudas:hotkey', action)
      })
      if (!registered) failures.push(action)
    } catch {
      failures.push(action)
    }
  }
  return { ok: failures.length === 0, failures }
})
app.on('will-quit', () => globalShortcut.unregisterAll())
