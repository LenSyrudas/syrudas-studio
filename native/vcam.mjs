// Virtual camera manager: spawns the syrudas-vcam helper (libobs +
// win-dshow virtualcam_output, GPLv2 — shipped as separate unmodified OBS
// binaries in native/gamecap/runtime), connects to its frame pipe, and pushes
// program-canvas frames (NV12 or RGB family) received from the renderer.
//
// The Syrudas Virtual Camera device must be registered on the system (CLSID
// {A3FCE0F5-3493-419F-958A-ABA1250EC20B}); install/uninstall run regsvr32
// elevated on the bundled obs-virtualcam-module64.dll, and install rebrands
// the registered device name to "Syrudas Virtual Camera".
import { spawn, execFile } from 'node:child_process'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const STREAM_MAGIC = 0x4652414d // "FRAM"
const STOP_TIMEOUT_MS = 3_000
const VCAM_CLSID = '{A3FCE0F5-3493-419F-958A-ABA1250EC20B}'
// Frame pixel formats on the pipe (written into the header's format field);
// must match kFormat* in native/vcam/src/main.cpp.
const PIPE_FORMATS = { NV12: 0, RGBA: 1, BGRA: 2, BGRX: 3, RGBX: 4 }

const gamecapDir = fileURLToPath(new URL('./gamecap', import.meta.url)).replace('app.asar', 'app.asar.unpacked')
const runtimeDir = path.join(gamecapDir, 'runtime')
const helperExe = path.join(runtimeDir, 'bin', '64bit', 'syrudas-vcam.exe')
const moduleDll = path.join(runtimeDir, 'core', 'win-dshow', 'data', 'obs-virtualcam-module64.dll')

export function virtualCameraAvailable() {
  return process.platform === 'win32' && fs.existsSync(helperExe) && fs.existsSync(moduleDll)
}

function regQuery(key) {
  return new Promise((resolve) => {
    execFile('reg.exe', ['query', key], { windowsHide: true }, (error) => resolve(!error))
  })
}

export function virtualCameraInstalled() {
  return regQuery(`HKLM\\SOFTWARE\\Classes\\CLSID\\${VCAM_CLSID}`)
}

// Elevated regsvr32 on the bundled module. Windows shows the UAC prompt.
function runRegsvr32(args) {
  return new Promise((resolve) => {
    const script = `Start-Process regsvr32.exe -Verb RunAs -Wait -ArgumentList '${args.join("','")}'; exit $LASTEXITCODE`
    execFile('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true }, (error, stdout, stderr) => {
      resolve({ ok: !error, error: error ? String(stderr || error.message).slice(0, 200) : undefined })
    })
  })
}

// The win-dshow module self-registers as "OBS Virtual Camera"; right after an
// elevated install we rebrand the device name to "Syrudas Virtual Camera" in
// the same elevated session (single UAC prompt). A .reg import is used
// because nested PowerShell quoting mangles inline `reg add` commands.
const VCAM_DEVICE_NAME = 'Syrudas Virtual Camera'
const RENAME_REG = [
  'Windows Registry Editor Version 5.00',
  '',
  `[HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\CLSID\\${VCAM_CLSID}]`,
  `@="${VCAM_DEVICE_NAME}"`,
  '',
  `[HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\WOW6432Node\\CLSID\\${VCAM_CLSID}]`,
  `@="${VCAM_DEVICE_NAME}"`,
  '',
  `[HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\CLSID\\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\\Instance\\${VCAM_CLSID}]`,
  `"FriendlyName"="${VCAM_DEVICE_NAME}"`,
  '',
  `[HKEY_LOCAL_MACHINE\\SOFTWARE\\Classes\\WOW6432Node\\CLSID\\{860BB310-5D01-11d0-BD3B-00A0C911CE86}\\Instance\\${VCAM_CLSID}]`,
  `"FriendlyName"="${VCAM_DEVICE_NAME}"`,
  '',
].join('\r\n')

// Elevated regsvr32 + reg import via one UAC prompt.
function runElevated(innerCommand) {
  return new Promise((resolve) => {
    const escaped = innerCommand.replace(/'/g, "''")
    const script = `$p = Start-Process powershell.exe -Verb RunAs -Wait -PassThru -ArgumentList '-NoProfile','-Command','${escaped}'; exit $p.ExitCode`
    execFile('powershell.exe', ['-NoProfile', '-Command', script], { windowsHide: true }, (error, stdout, stderr) => {
      resolve({ ok: !error, error: error ? String(stderr || error.message).slice(0, 200) : undefined })
    })
  })
}

export async function installVirtualCamera() {
  const regFile = path.join(os.tmpdir(), 'syrudas-vcam-name.reg')
  fs.writeFileSync(regFile, RENAME_REG)
  const inner = [`regsvr32.exe /i /s "${moduleDll}"`, '$rc = $LASTEXITCODE', `reg.exe import "${regFile}"`, 'exit $rc'].join('; ')
  const result = await runElevated(inner)
  fs.rmSync(regFile, { force: true })
  if (!result.ok) return result
  return (await virtualCameraInstalled()) ? { ok: true } : { ok: false, error: 'Registration did not complete — was the UAC prompt declined?' }
}

export async function uninstallVirtualCamera() {
  const result = await runRegsvr32(['/u', '/s', moduleDll])
  if (!result.ok) return result
  return (await virtualCameraInstalled()) ? { ok: false, error: 'Unregistration did not complete' } : { ok: true }
}

export class VirtualCameraManager {
  constructor(onStatus) {
    this.onStatus = onStatus
    this.session = null // { child, socket, pending, writing, frames }
  }

  start(config) {
    const width = Math.max(160, Math.min(3840, Math.round(Number(config?.width) || 1280)))
    const height = Math.max(90, Math.min(2160, Math.round(Number(config?.height) || 720)))
    const fps = Math.max(10, Math.min(60, Math.round(Number(config?.fps) || 30)))
    if (!virtualCameraAvailable()) return { ok: false, error: 'The virtual camera runtime is not available in this build' }
    if (this.session) this.stop()

    const pipe = `\\\\.\\pipe\\syrudas-vcam-${process.pid}-${randomUUID().slice(0, 8)}`
    const child = spawn(helperExe, ['--runtime', runtimeDir, '--pipe', pipe, '--width', String(width), '--height', String(height), '--fps', String(fps)], {
      cwd: path.join(runtimeDir, 'bin', '64bit'),
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    const session = { child, socket: null, pending: null, writing: false, frames: 0, stopping: false, width, height }
    this.session = session
    this.emitStatus({ state: 'starting' })
    // EPIPE on a dead helper's stdin must not crash the main process.
    child.stdin.on('error', () => {})

    let stdoutBuf = ''
    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk
      const lines = stdoutBuf.split('\n')
      stdoutBuf = lines.pop()
      for (const line of lines) {
        if (!line.startsWith('{')) continue
        let message
        try { message = JSON.parse(line) } catch { continue }
        if (message.type === 'pipe') this.connectPipe(session, pipe)
        else if (message.type === 'started') this.emitStatus({ state: 'started', width, height })
        else if (message.type === 'error') this.emitStatus({ state: 'error', message: message.message })
      }
    })
    child.stderr.resume()
    child.on('exit', (code) => {
      if (this.session === session) this.session = null
      session.socket?.destroy()
      if (!session.stopping) this.emitStatus({ state: 'stopped', reason: `helper exited (code ${code})` })
    })
    child.on('error', (error) => {
      if (this.session === session) this.session = null
      this.emitStatus({ state: 'error', message: error.message })
    })
    return { ok: true }
  }

  connectPipe(session, pipe, attempt = 0) {
    const socket = net.connect(pipe)
    socket.on('connect', () => {
      session.socket = socket
      this.emitStatus({ state: 'live', frames: session.frames })
    })
    socket.on('error', (err) => {
      if (err.code === 'ENOENT' && attempt < 100 && this.session === session) {
        setTimeout(() => this.connectPipe(session, pipe, attempt + 1), 100)
      }
    })
    socket.on('close', () => {
      if (session.socket === socket) session.socket = null
    })
  }

  /** Push one frame (NV12 or RGB family); if the pipe is back-pressured, the newest frame wins. */
  pushFrame(frame) {
    const session = this.session
    if (!session?.socket || session.stopping) return
    const width = Number(frame?.width) | 0
    const height = Number(frame?.height) | 0
    const fmt = PIPE_FORMATS[String(frame?.format ?? 'NV12').toUpperCase()] ?? 0
    const data = Buffer.from(frame?.data ?? new ArrayBuffer(0))
    const expected = width * height * (fmt === 0 ? 3 / 2 : 4)
    if (width !== session.width || height !== session.height || data.length !== expected) return
    const header = Buffer.alloc(32)
    header.writeUInt32LE(STREAM_MAGIC, 0)
    header.writeUInt32LE(width, 4)
    header.writeUInt32LE(height, 8)
    header.writeUInt32LE(fmt, 12)
    // Date.now() * 1e6 overflows Number's safe integer range (lossy/garbled
    // timestamps) — compute the microsecond fallback in BigInt.
    const stamp = Number(frame?.timestamp)
    const timestampUs = Number.isFinite(stamp) && stamp > 0 ? BigInt(Math.round(stamp)) : BigInt(Date.now()) * 1_000_000n
    header.writeBigUInt64LE(timestampUs, 16)
    header.writeBigUInt64LE(BigInt(data.length), 24)
    if (session.writing) { session.pending = Buffer.concat([header, data]); return }
    session.writing = true
    session.frames++
    session.socket.write(Buffer.concat([header, data]), () => {
      session.writing = false
      if (session.pending) {
        const next = session.pending
        session.pending = null
        this.pushRaw(session, next)
      }
    })
  }

  pushRaw(session, buffer) {
    if (this.session !== session || !session.socket || session.writing) { session.pending = buffer; return }
    session.writing = true
    session.frames++
    session.socket.write(buffer, () => {
      session.writing = false
      if (session.pending) {
        const next = session.pending
        session.pending = null
        this.pushRaw(session, next)
      }
    })
  }

  emitStatus(status) {
    this.onStatus({ ...status, frames: this.session?.frames ?? 0 })
  }

  stop() {
    const session = this.session
    if (!session) return { ok: false, error: 'The virtual camera is not running' }
    session.stopping = true
    this.session = null
    try { session.child.stdin.write('stop\n') } catch { /* already gone */ }
    const child = session.child
    setTimeout(() => { if (child.exitCode === null) child.kill() }, STOP_TIMEOUT_MS)
    session.socket?.destroy()
    this.emitStatus({ state: 'stopped' })
    return { ok: true }
  }

  dispose() {
    if (this.session) this.stop()
  }
}
