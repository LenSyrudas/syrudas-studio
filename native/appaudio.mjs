// Per-application audio capture manager: spawns the syrudas-appaudio helper
// (WASAPI process loopback, Windows 10 2004+), reads float32 PCM off its
// named pipe, and relays status + PCM chunks to the renderer, where an
// AudioWorklet turns them into a MediaStream for the mixer.
//
// Pipe wire format (little-endian):
//   stream header: u32 magic "APCM" | u32 sampleRate | u32 channels | u32 reserved
//   packets:       u32 payloadBytes  | float32 interleaved PCM
import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const STREAM_HEADER_BYTES = 16
const STREAM_MAGIC = 0x4d435041 // "APCM"
const STOP_TIMEOUT_MS = 3_000
const MAX_CAPTURES = 6
// One PCM packet should never approach this: 16 MB covers ~40 s of 48 kHz
// stereo float32. Anything larger means the framing is corrupt.
const MAX_PCM_BYTES = 16 * 1024 * 1024

const appaudioDir = fileURLToPath(new URL('./appaudio', import.meta.url)).replace('app.asar', 'app.asar.unpacked')
const helperExe = path.join(appaudioDir, 'bin', 'syrudas-appaudio.exe')

export function appAudioAvailable() {
  return process.platform === 'win32' && fs.existsSync(helperExe)
}

/** Processes that currently hold an audio session on the default output device. */
export function listAppAudioSessions() {
  return new Promise((resolve) => {
    if (!appAudioAvailable()) { resolve({ ok: false, sessions: [], error: 'Per-app audio capture is not available in this build' }); return }
    const child = spawn(helperExe, ['--list'], { stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    const done = (sessions, error) => resolve(error ? { ok: false, sessions: [], error } : { ok: true, sessions })
    let settled = false
    const finish = (...args) => { if (!settled) { settled = true; done(...args) } }
    const timer = setTimeout(() => { child.kill(); finish([], 'session enumeration timed out') }, 8000)
    child.stdout.on('data', (chunk) => { out += chunk })
    child.stderr.resume()
    // 'close' (not 'exit') also waits for the stdout pipe to flush — 'exit' can
    // race the final JSON chunk and parse a truncated document.
    child.on('close', () => {
      clearTimeout(timer)
      try { finish(JSON.parse(out.trim() || '[]')) } catch { finish([], 'session list was not valid JSON') }
    })
    child.on('error', (error) => { clearTimeout(timer); finish([], error.message) })
  })
}

export class AppAudioManager {
  constructor(onPcm, onStatus) {
    this.onPcm = onPcm
    this.onStatus = onStatus
    this.captures = new Map() // id -> session
  }

  start(config) {
    const id = String(config?.id ?? randomUUID()).slice(0, 80)
    const pid = Number(config?.pid)
    if (!Number.isInteger(pid) || pid <= 0) return { ok: false, id, error: 'A target process id is required' }
    if (!appAudioAvailable()) return { ok: false, id, error: 'Per-app audio capture is not available in this build' }
    if (this.captures.has(id)) this.stop(id)
    if (this.captures.size >= MAX_CAPTURES) return { ok: false, id, error: `At most ${MAX_CAPTURES} app audio captures can run at once` }

    const pipe = `\\\\.\\pipe\\syrudas-appaudio-${process.pid}-${randomUUID().slice(0, 8)}`
    const child = spawn(helperExe, ['--pid', String(pid), '--pipe', pipe], { stdio: ['pipe', 'pipe', 'pipe'] })
    const session = { id, pid, child, stopping: false }
    this.captures.set(id, session)
    this.emitStatus(id, { state: 'starting' })
    // EPIPE on a dead helper's stdin must not crash the main process.
    child.stdin.on('error', () => {})

    let stdoutBuf = ''
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk
      const lines = stdoutBuf.split('\n')
      stdoutBuf = lines.pop()
      for (const line of lines) this.handleStatusLine(session, line.trim())
    })
    child.stderr.resume()
    child.on('exit', (code) => {
      this.captures.delete(id)
      if (!session.stopping) this.emitStatus(id, { state: 'stopped', reason: `helper exited (code ${code})` })
    })
    child.on('error', (error) => {
      this.captures.delete(id)
      this.emitStatus(id, { state: 'error', message: error.message })
    })

    this.connectPipe(session, pipe)
    return { ok: true, id }
  }

  connectPipe(session, pipe, attempt = 0) {
    const socket = net.connect(pipe)
    let buf = Buffer.alloc(0)
    let headerSeen = false
    socket.on('data', (chunk) => {
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
      for (;;) {
        if (!headerSeen) {
          if (buf.length < STREAM_HEADER_BYTES) return
          if (buf.readUInt32LE(0) !== STREAM_MAGIC) {
            session.child.kill()
            this.emitStatus(session.id, { state: 'error', message: 'audio stream desynchronized' })
            return
          }
          headerSeen = true
          buf = buf.subarray(STREAM_HEADER_BYTES)
        }
        if (buf.length < 4) return
        const payload = buf.readUInt32LE(0)
        // Corrupt lengths must not grow the receive buffer without bound.
        if (payload > MAX_PCM_BYTES) {
          session.child.kill()
          this.emitStatus(session.id, { state: 'error', message: 'audio stream desynchronized' })
          return
        }
        if (buf.length < 4 + payload) return
        if (payload > 0) {
          // Exact copy: a subarray would pin the receive buffer while the
          // renderer worklet still holds the chunk.
          this.onPcm({ id: session.id, data: Buffer.from(buf.subarray(4, 4 + payload)) })
        }
        buf = buf.subarray(4 + payload)
      }
    })
    socket.on('error', (err) => {
      if (err.code === 'ENOENT' && attempt < 100 && this.captures.has(session.id)) {
        setTimeout(() => this.connectPipe(session, pipe, attempt + 1), 100)
      }
    })
  }

  handleStatusLine(session, line) {
    if (!line.startsWith('{')) return
    let message
    try { message = JSON.parse(line) } catch { return }
    if (message.type === 'error') this.emitStatus(session.id, { state: 'error', message: message.message })
    else if (message.type === 'ended') this.emitStatus(session.id, { state: 'ended', message: message.message })
    else this.emitStatus(session.id, { state: message.type })
  }

  emitStatus(id, status) {
    this.onStatus({ id, ...status })
  }

  stop(id) {
    const session = this.captures.get(String(id ?? ''))
    if (!session) return { ok: false, error: 'No such app audio capture' }
    session.stopping = true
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
