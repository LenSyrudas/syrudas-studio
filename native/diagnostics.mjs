// Append-only freeze diagnostics. Timestamped lines go to
// <userData>/diagnostics.log so even a hard-killed session leaves a trail:
// main-loop watchdog, renderer heartbeats (forwarded over IPC), GPU/render
// process events, display changes, window moves, and recording chunk rates.
// Every entry point is wrapped so diagnostics can never break the app.
import { app, screen } from 'electron'
import fs from 'node:fs'
import path from 'node:path'

const MAX_LOG_BYTES = 4 * 1024 * 1024
let logPath = ''
let queue = []
let flushTimer = null
let wroteHeader = false

const ensureLogPath = () => {
  if (!logPath) logPath = path.join(app.getPath('userData'), 'diagnostics.log')
  return logPath
}

const rotateIfNeeded = () => {
  try {
    const file = ensureLogPath()
    const stat = fs.existsSync(file) ? fs.statSync(file) : null
    if (stat && stat.size > MAX_LOG_BYTES) {
      const previous = file.replace(/\.log$/, '-prev.log')
      // Windows rename fails while the destination exists.
      try { fs.rmSync(previous, { force: true }) } catch { /* ignore */ }
      fs.renameSync(file, previous)
    }
  } catch { /* diagnostics must never break the app */ }
}

const flush = () => {
  if (!queue.length) return
  const lines = queue.join('')
  queue = []
  try {
    rotateIfNeeded()
    fs.appendFileSync(ensureLogPath(), lines)
  } catch { /* ignore */ }
}

export function diag(category, message, data) {
  try {
    const stamp = new Date().toISOString()
    let suffix = ''
    if (data !== undefined) {
      try { suffix = ` ${JSON.stringify(data)}`.slice(0, 2000) } catch { suffix = ' [unserializable data]' }
    }
    queue.push(`[${stamp}] [${String(category).slice(0, 24)}] ${String(message).slice(0, 500)}${suffix}\n`)
    // Flood guard: flush instead of dropping — the lines just before a stall
    // are exactly the causal context the log exists for.
    if (queue.length > 2000) flush()
    else if (!flushTimer) {
      flushTimer = setTimeout(() => { flushTimer = null; flush() }, 250)
      flushTimer.unref?.()
    }
  } catch { /* ignore */ }
}

const describeDisplays = () => {
  try {
    const primaryId = screen.getPrimaryDisplay().id
    return screen.getAllDisplays().map((d) => ({
      id: d.id,
      bounds: d.bounds,
      hz: d.displayFrequency,
      scale: d.scaleFactor,
      primary: d.id === primaryId,
    }))
  } catch { return [] }
}

export function logSessionHeader() {
  try {
    rotateIfNeeded()
    if (wroteHeader) return
    wroteHeader = true
    diag('session', '=== Syrudas diagnostics session ===', {
      version: app.getVersion(),
      packaged: app.isPackaged,
      electron: process.versions.electron,
      chrome: process.versions.chrome,
      node: process.versions.node,
      platform: `${process.platform} ${process.arch}`,
      displays: describeDisplays(),
    })
  } catch { /* ignore */ }
}

export function logDisplays(reason) {
  try { diag('display', reason, describeDisplays()) } catch { /* ignore */ }
}

// Detects a stalled main-process event loop: the interval should fire every
// 500 ms; a late fire means something blocked the loop for that long.
export function startMainWatchdog() {
  let last = Date.now()
  const timer = setInterval(() => {
    const now = Date.now()
    const gap = now - last
    last = now
    if (gap > 1000) diag('watchdog', `MAIN LOOP BLOCKED ~${gap}ms`)
  }, 500)
  timer.unref?.()
}

export function flushDiagnostics() {
  if (flushTimer) clearTimeout(flushTimer)
  flushTimer = null
  flush()
}

process.on('exit', () => {
  try { fs.appendFileSync(ensureLogPath(), queue.join('')) } catch { /* ignore */ }
})
