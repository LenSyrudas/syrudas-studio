// Freeze diagnostics (renderer side): rAF gap watchdog, 2 s heartbeat, and
// error hooks, forwarded to the main process which appends them to
// <userData>/diagnostics.log. No-op outside the native Electron shell.

let started = false

export function initDiagnostics() {
  if (started) return
  started = true
  const bridge = () => window.syrudasNative
  if (!bridge()?.diagLog) return // web preview / dev without the native shell
  const send = (source: string, message: string, data?: Record<string, unknown>) => {
    try { bridge()?.diagLog?.({ source, message, data }) } catch { /* diagnostics must never break the app */ }
  }

  // rAF watchdog: a long gap between frames means the renderer main thread
  // (or compositor) stalled — exactly what a frozen window looks like.
  let frames = 0
  let lastFrame = performance.now()
  let worstGap = 0
  const tick = (now: number) => {
    const gap = now - lastFrame
    lastFrame = now
    frames += 1
    if (gap > worstGap) worstGap = gap
    if (gap > 750) send('raf', `RAF GAP ${Math.round(gap)}ms`)
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)

  // Heartbeat: while the app is healthy this logs every 2 s. When the window
  // freezes, heartbeats stop — the log's last heartbeat marks the freeze.
  let lastBeat = performance.now()
  setInterval(() => {
    const now = performance.now()
    const seconds = Math.max(0.001, (now - lastBeat) / 1000)
    send('heartbeat', `HEARTBEAT fps=${Math.round(frames / seconds)} worstGap=${Math.round(worstGap)}ms`, {
      visible: document.visibilityState,
    })
    frames = 0
    worstGap = 0
    lastBeat = now
  }, 2000)

  window.addEventListener('error', (event) => {
    send('error', `window.onerror: ${String(event.message).slice(0, 300)}`, { source: event.filename, line: event.lineno })
  })
  window.addEventListener('unhandledrejection', (event) => {
    send('error', `unhandledrejection: ${String(event.reason).slice(0, 300)}`)
  })
}
