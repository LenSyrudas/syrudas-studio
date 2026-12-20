// Game capture manager: spawns the syrudas-gamecap helper (libobs +
// win-capture, GPLv2 — shipped as separate unmodified OBS binaries in
// native/gamecap/runtime), reads NV12 frames off its named pipe, and relays
// status + frames to the renderer.
//
// Frame wire format (little-endian, 32-byte header):
//   u32 magic "FRAM" | u32 width | u32 height | u32 reserved
//   u64 timestamp    | u64 payloadBytes       | NV12 payload
import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const HEADER_BYTES = 32
const FRAME_MAGIC = 0x4652414d
// Upper bound for one NV12 frame payload (8K NV12 ≈ 50 MB with pitch); a
// corrupt header above this is treated as stream desynchronization.
const MAX_FRAME_BYTES = 128 * 1024 * 1024
const HOOK_TIMEOUT_MS = 20_000
const STOP_TIMEOUT_MS = 3_000
const MAX_CAPTURES = 2

const gamecapDir = fileURLToPath(new URL('./gamecap', import.meta.url)).replace('app.asar', 'app.asar.unpacked')
const runtimeDir = path.join(gamecapDir, 'runtime')
const helperExe = path.join(runtimeDir, 'bin', '64bit', 'syrudas-gamecap.exe')

export function gameCaptureAvailable() {
  return process.platform === 'win32' && fs.existsSync(helperExe)
}

export class GameCaptureManager {
  constructor(onFrame, onStatus) {
    this.onFrame = onFrame
    this.onStatus = onStatus
    this.captures = new Map() // id -> session
  }

  start(config) {
    const id = String(config?.id ?? randomUUID()).slice(0, 80)
    const title = String(config?.title ?? '').slice(0, 200)
    const exe = String(config?.exe ?? '').slice(0, 200)
    const anyFullscreen = config?.anyFullscreen === true
    const antiCheat = config?.antiCheat === true
    if (!anyFullscreen && !title && !exe) return { ok: false, id, error: 'A window title or executable name is required' }
    if (!gameCaptureAvailable()) return { ok: false, id, error: 'The game capture runtime is not available in this build' }
    if (this.captures.has(id)) this.stop(id)
    if (this.captures.size >= MAX_CAPTURES) return { ok: false, id, error: `At most ${MAX_CAPTURES} game captures can run at once` }

    const pipe = `\\\\.\\pipe\\syrudas-gamecap-${process.pid}-${randomUUID().slice(0, 8)}`
    const args = ['--runtime', runtimeDir, '--pipe', pipe]
    if (anyFullscreen) args.push('--any')
    else {
      if (title) args.push('--title', title)
      if (exe) args.push('--exe', exe)
    }
    if (antiCheat) args.push('--anti-cheat')
    const child = spawn(helperExe, args, { cwd: path.join(runtimeDir, 'bin', '64bit'), stdio: ['pipe', 'pipe', 'pipe'] })
    const session = { id, child, hooked: false, frames: 0, hookTimer: null, stopping: false, antiCheatTried: antiCheat, config: { id, title, exe, anyFullscreen, antiCheat } }
    this.captures.set(id, session)
    this.emitStatus(id, { state: 'starting' })
    // Writes to a dead helper's stdin fail asynchronously (EPIPE) — swallow
    // instead of crashing the main process.
    child.stdin.on('error', () => {})

    let stdoutBuf = ''
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk
      const lines = stdoutBuf.split('\n')
      stdoutBuf = lines.pop()
      for (const line of lines) this.handleStatusLine(session, line.trim())
    })
    // libobs/win-capture diagnostics go to stderr. Drain so the pipe never
    // fills, and classify the two failure signatures that otherwise surface
    // as a misleading "did not accept the hook" timeout: a game running as
    // administrator (injection denied) and blocklisted/anti-cheat titles.
    let stderrBuf = ''
    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk
      const lines = stderrBuf.split('\n')
      stderrBuf = lines.pop()
      for (const line of lines) this.handleDiagnosticLine(session, line)
    })
    child.on('exit', (code) => {
      clearTimeout(session.hookTimer)
      this.captures.delete(id)
      if (!session.stopping) this.emitStatus(id, { state: 'stopped', reason: `helper exited (code ${code})` })
    })
    child.on('error', (error) => {
      clearTimeout(session.hookTimer)
      this.captures.delete(id)
      this.emitStatus(id, { state: 'error', message: error.message })
    })

    // The hook watchdog arms only once the target window is found and the
    // source exists — waiting for a game to launch can legitimately take
    // forever, but a source that never hooks within 20s is wedged.
    this.connectPipe(session, pipe)
    return { ok: true, id }
  }

  connectPipe(session, pipe, attempt = 0) {
    const socket = net.connect(pipe)
    let buf = Buffer.alloc(0)
    socket.on('connect', () => this.emitStatus(session.id, { state: 'pipe' }))
    socket.on('data', (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
      // Parse every complete frame in this burst but forward only the
      // NEWEST one. Frames are real-time previews: when the event loop
      // falls behind (e.g. encoder contention on slower PCs), relaying
      // hundreds of stale 3 MB frames per turn deepens the backlog until
      // the main process wedges. Dropping stale frames keeps turns short
      // and lets the loop recover automatically.
      let newest = null
      let parsed = 0
      for (;;) {
        if (buf.length < HEADER_BYTES) break
        if (buf.readUInt32LE(0) !== FRAME_MAGIC) {
          session.child.kill()
          this.emitStatus(session.id, { state: 'error', message: 'frame stream desynchronized' })
          return
        }
        const width = buf.readUInt32LE(4)
        const height = buf.readUInt32LE(8)
        const payload = Number(buf.readBigUInt64LE(24))
        // Corrupt headers must not make the receive buffer grow without bound.
        if (width < 1 || height < 1 || width > 7680 || height > 4320 || !Number.isSafeInteger(payload) || payload < 0 || payload > MAX_FRAME_BYTES) {
          session.child.kill()
          this.emitStatus(session.id, { state: 'error', message: 'frame stream desynchronized' })
          return
        }
        if (buf.length < HEADER_BYTES + payload) break
        newest = { width, height, slice: buf.subarray(HEADER_BYTES, HEADER_BYTES + payload) }
        buf = buf.subarray(HEADER_BYTES + payload)
        parsed++
      }
      if (!parsed) return
      session.frames += parsed
      session.dropped = (session.dropped ?? 0) + (parsed - 1)
      // Exact copy: a subarray would pin the (possibly much larger) receive
      // buffer for as long as the renderer holds the frame.
      const data = Buffer.from(newest.slice)
      this.onFrame({ id: session.id, width: newest.width, height: newest.height, data })
    })
    socket.on('error', (err) => {
      if (err.code === 'ENOENT' && attempt < 100 && this.captures.has(session.id)) {
        setTimeout(() => this.connectPipe(session, pipe, attempt + 1), 100)
      }
    })
  }

  handleDiagnosticLine(session, line) {
    if (session.hooked || session.diagError) return
    // Anti-cheat games (Rocket League / Easy Anti-Cheat, BattlEye) reject the
    // ordinary hook injection; OBS's compatibility hook gets through. Retry
    // once in that mode before writing the capture off.
    if (line.includes('blacklisted') && !session.antiCheatTried && session.config) {
      const retry = { ...session.config, antiCheat: true }
      session.diagError = true
      this.emitStatus(session.id, { state: 'retrying', message: 'This game runs anti-cheat protection (Rocket League, Fortnite and similar) — retrying in compatibility mode' })
      this.stop(session.id)
      this.start(retry)
      return
    }
    let message = null
    if (line.includes('could not open process'))
      message = 'The game is running as administrator — restart this app as administrator so the capture hook can attach'
    else if (line.includes('due to being blacklisted'))
      message = 'This game blocks capture hooks (anti-cheat) — use display capture for it instead'
    if (!message) return
    session.diagError = true
    this.emitStatus(session.id, { state: 'error', message })
    this.stop(session.id)
  }

  handleStatusLine(session, line) {
    if (!line.startsWith('{')) return
    let message
    try { message = JSON.parse(line) } catch { return }
    if (message.type === 'source' && !session.hooked && !session.hookTimer) {
      session.hookTimer = setTimeout(() => {
        if (!session.hooked && this.captures.has(session.id)) {
          this.emitStatus(session.id, { state: 'error', message: 'The game did not accept the capture hook in time — if it runs as administrator, this app must too; anti-cheat games need display capture' })
          this.stop(session.id)
        }
      }, HOOK_TIMEOUT_MS)
    }
    if (message.type === 'hooked') {
      session.hooked = true
      clearTimeout(session.hookTimer)
    }
    if (message.type === 'error') this.emitStatus(session.id, { state: 'error', message: message.message })
    // Carry human-readable detail (waiting target, scan snapshots) into the
    // status so it lands in diagnostics.log and any UI that shows it.
    else this.emitStatus(session.id, { state: message.type, detail: message, ...(message.message ? { message: String(message.message).slice(0, 1200) } : {}) })
  }

  emitStatus(id, status) {
    this.onStatus({ id, frames: this.captures.get(id)?.frames ?? 0, ...status })
  }

  stop(id) {
    const session = this.captures.get(String(id ?? ''))
    if (!session) return { ok: false, error: 'No such game capture' }
    session.stopping = true
    clearTimeout(session.hookTimer)
    this.captures.delete(session.id)
    try { session.child.stdin.write('stop\n') } catch { /* already gone */ }
    const child = session.child
    setTimeout(() => { if (child.exitCode === null) child.kill() }, STOP_TIMEOUT_MS)
    this.emitStatus(session.id, { state: 'stopped' })
    return { ok: true }
  }

  dispose() {
    for (const id of [...this.captures.keys()]) this.stop(id)
  }
}
