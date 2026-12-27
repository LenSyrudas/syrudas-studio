import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import { stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { multitrackArguments, probeEncoders, selectEncoder, videoArguments } from './encoders.mjs'
import { DestinationOutputManager } from './outputs.mjs'
import { writeToChildStdin, writeToStream } from './stream-write.mjs'

const activeStates = new Set(['starting', 'live', 'stopping'])

/**
 * Resolve the FFmpeg executable: SYRUDAS_FFMPEG_PATH lets advanced users point
 * at another build; otherwise the bundled FFmpeg (native/bin, 9.x — multitrack
 * FLV for Twitch Enhanced Broadcasting and VOD tracks needs 8.0+).
 */
export function resolveFfmpegExecutable() {
  const override = String(process.env.SYRUDAS_FFMPEG_PATH ?? '').trim()
  if (override && existsSync(override)) return override
  const bundled = path.join(fileURLToPath(new URL('.', import.meta.url)), 'bin', 'ffmpeg.exe').replace('app.asar', 'app.asar.unpacked')
  if (existsSync(bundled)) return bundled
  throw new Error('The bundled FFmpeg binary is missing. Reinstall Syrudas or set SYRUDAS_FFMPEG_PATH to an FFmpeg 8.0+ executable.')
}

/** Supported output resolutions in landscape and portrait (Aitum-style vertical track). */
const SUPPORTED_RESOLUTIONS = new Set([
  '3840x2160', '2560x1440', '1920x1080', '1280x720',
  '2160x3840', '1440x2560', '1080x1920', '720x1280',
])

export function normalizeResolution(value) {
  const resolution = String(value || '1920x1080')
  if (!SUPPORTED_RESOLUTIONS.has(resolution)) throw new Error('Unsupported output resolution')
  const [width, height] = resolution.split('x').map(Number)
  return { width, height, resolution }
}

function sanitizeDestination(destination, allowFile) {
  const serverUrl = String(destination?.serverUrl ?? '').trim()
  const streamKey = String(destination?.streamKey ?? '').trim()
  const protocolValid = /^rtmps?:\/\//i.test(serverUrl) || (allowFile && /^file:\/\//i.test(serverUrl))
  if (!protocolValid) throw new Error('Every destination needs a valid RTMP or RTMPS URL')
  if (/[|\[\]\r\n]/.test(serverUrl) || /[|\[\]\r\n]/.test(streamKey)) throw new Error('Destination contains unsupported characters')
  if (!allowFile && !streamKey) throw new Error(`${destination.name || 'Destination'} needs a stream key`)
  const normalizedServer = allowFile && /^file:\/\//i.test(serverUrl) ? fileURLToPath(serverUrl).replace(/\\/g, '/') : serverUrl.replace(/\/$/, '')
  return {
    id: String(destination.id || destination.name || 'Output'),
    name: String(destination.name || 'Output'),
    url: `${normalizedServer}${streamKey ? `/${streamKey}` : ''}`,
    streamKey,
    kind: allowFile && /^file:\/\//i.test(serverUrl) ? 'file' : 'rtmp',
    format: 'flv',
    // Twitch VOD track: publish the clean audio bus as the stream's second
    // audio track so Twitch can strip muted sources from the saved VOD.
    vodTrack: destination?.vodTrack === true,
  }
}

export class NativeEncoder {
  constructor() {
    this.process = null
    this.state = 'stopped'
    this.stopping = false
    this.starting = false
    this.liveEmitted = false
    this.secrets = []
    this.lastLog = ''
    this.exitPromise = null
    this.capabilitiesPromise = null
    this.encoderStatus = {}
    this.lastTelemetry = {}
    this.destinationHealth = []
    this.destinationNames = []
    this.onStatus = null
    this.outputManager = null
    this.recordingStatus = null
  }

  get running() {
    return Boolean(this.process && activeStates.has(this.state))
  }

  getCapabilities() {
    const executable = resolveFfmpegExecutable()
    if (!executable) throw new Error('The bundled FFmpeg binary is unavailable')
    if (!this.capabilitiesPromise) this.capabilitiesPromise = probeEncoders(executable)
    return this.capabilitiesPromise
  }

  emitStatus(patch = {}) {
    const status = {
      ...this.encoderStatus,
      ...this.lastTelemetry,
      ...patch,
      outputs: this.destinationNames,
      destinationHealth: this.destinationHealth,
      ...(this.recordingStatus ? { recording: this.recordingStatus } : {}),
    }
    this.lastTelemetry = status
    this.onStatus?.(status)
  }

  async finalizeRecording(state = 'stopped') {
    if (!this.recordingStatus || this.recordingStatus.finalized) return this.recordingStatus ?? undefined
    const fileOutput = this.outputManager?.snapshot().find((output) => output.kind === 'file')
    const outputFailed = fileOutput?.state === 'error' || fileOutput?.state === 'offline'
    try {
      const info = await stat(this.recordingStatus.path)
      const failed = state === 'error' || outputFailed || info.size === 0
      this.recordingStatus = {
        ...this.recordingStatus,
        state: failed ? 'error' : state,
        bytes: info.size,
        message: failed ? fileOutput?.lastError ?? (info.size === 0 ? 'The recording is empty' : 'The recording did not finalize cleanly') : undefined,
        finalized: true,
      }
    } catch (error) {
      this.recordingStatus = {
        ...this.recordingStatus,
        state: 'error',
        // ENOENT here is almost always "stopped before the first frame" —
        // there was never a file to finalize, not a loss of footage.
        message: fileOutput?.lastError ?? (error && error.code === 'ENOENT'
          ? 'The recording stopped before any frames were captured'
          : 'The recording file could not be finalized'),
        finalized: true,
      }
    }
    this.emitStatus({ recording: this.recordingStatus })
    return this.recordingStatus
  }

  async start(config, onStatus) {
    // The synchronous starting/running guard closes the race where two
    // overlapping starts both pass `running` (that check is meaningless until
    // state flips at spawn time) and the second spawn orphans a live FFmpeg.
    if (this.running || this.starting) throw new Error('The native encoder is already running')
    this.starting = true
    try {
      return await this.launchSession(config, onStatus)
    } catch (error) {
      if (!this.process && !activeStates.has(this.state)) this.state = 'stopped'
      throw error
    } finally {
      this.starting = false
    }
  }

  async launchSession(config, onStatus) {
    const allowFile = process.env.SYRUDAS_ENCODER_TEST === '1'
    const remoteDestinations = (config.destinations ?? []).slice(0, 8).map((item) => sanitizeDestination(item, allowFile))
    const local = config.localRecording
    let localDestination = null
    if (local) {
      const requestedPath = String(local.path ?? '')
      const format = ['mkv', 'flv', 'mp4'].includes(local.format) ? local.format : 'mkv'
      if (!path.isAbsolute(requestedPath)) throw new Error('Choose an absolute recording path')
      const filePath = path.resolve(requestedPath)
      if (path.extname(filePath).toLowerCase() !== `.${format}`) throw new Error(`Choose an absolute .${format} recording path`)
      localDestination = { id: '__local_recording__', name: 'Local recording', url: filePath, kind: 'file', format, streamKey: '', vodTrack: config.vodTrack === true }
      this.recordingStatus = { state: 'starting', path: filePath, format, bytes: 0 }
    } else {
      this.recordingStatus = null
    }
    const destinations = localDestination ? [localDestination] : remoteDestinations
    if (!destinations.length) throw new Error('Enable at least one destination')
    const { width, height } = normalizeResolution(config.resolution)
    const fps = config.fps === 60 ? 60 : 30
    const bitrate = Math.max(2, Math.min(80, Number(config.bitrate) || 12))
    const audioBitrate = Math.max(96, Math.min(320, Number(config.audioBitrate) || 192))
    const executable = resolveFfmpegExecutable()
    if (!executable) throw new Error('The bundled FFmpeg binary is unavailable')
    const capabilities = await this.getCapabilities()
    const selected = selectEncoder(capabilities, config.videoEncoder)
    const requestedCodec = String(config.streamCodec ?? 'h264').toLowerCase()
    const streamCodec = requestedCodec === 'hevc' || requestedCodec === 'av1' ? requestedCodec : 'h264'
    if (streamCodec === 'hevc' && !selected.hevc) throw new Error(`${selected.name} cannot encode HEVC on this PC. Choose H.264 or update the GPU driver.`)
    if (streamCodec === 'av1' && !selected.av1) throw new Error(`${selected.name} cannot encode AV1 on this PC. AV1 hardware encoding needs an RTX 40-series, RX 7000-series, or Intel Arc GPU or newer.`)
    const qualityPreset = ['quality', 'balanced', 'low-latency'].includes(config.qualityPreset) ? config.qualityPreset : 'quality'
    // Local recordings encode quality-based (VBR/CQ) — see videoArguments.
    const rateControl = localDestination ? 'VBR-CQ' : 'CBR'
    const keyframeInterval = Math.max(1, Math.min(4, Math.round(Number(config.keyframeInterval) || 2)))
    const advanced = {
      nvencPreset: config.nvencPreset,
      tuning: config.tuning,
      multipass: config.multipass,
      bFrames: config.bFrames,
      profile: config.profile,
      recording: Boolean(localDestination),
    }

    // Twitch Enhanced Broadcasting: several quality encodes are muxed as one
    // Enhanced-RTMP multitrack connection straight to the Twitch ingest URL —
    // the per-destination pipe fan-out cannot carry multiple video tracks.
    const multitrackTracks = Array.isArray(config.multitrack?.tracks) && config.multitrack.tracks.length ? config.multitrack.tracks : null
    if (multitrackTracks) {
      if (localDestination) throw new Error('Enhanced Broadcasting applies to Twitch destinations, not local recordings')
      if (remoteDestinations.length !== 1) throw new Error('Enhanced Broadcasting sessions publish exactly one destination')
      if (streamCodec !== 'h264') throw new Error('Enhanced Broadcasting publishes H.264 tracks only')
      if (!capabilities.multitrack) throw new Error('Enhanced Broadcasting needs FFmpeg 8.0 or newer. Set SYRUDAS_FFMPEG_PATH to a current FFmpeg build to enable it.')
    }
    // A second audio track (the Twitch VOD / clean-feed mix) enters the session
    // as an extra audio-only webm on pipe:3. Enhanced Broadcasting publishes one
    // multitrack FLV connection and cannot carry it; audio-less sessions skip it.
    const vodTrack = config.vodTrack === true && !multitrackTracks && config.hasAudio !== false

    this.encoderStatus = { encoderId: selected.id, encoderName: selected.name, hardware: true, qualityPreset, rateControl, keyframeInterval, streamCodec: streamCodec === 'hevc' ? 'HEVC' : streamCodec === 'av1' ? 'AV1' : 'H.264', ...(multitrackTracks ? { multitrack: multitrackTracks.length } : {}), ...(advanced.nvencPreset ? { nvencPreset: advanced.nvencPreset } : {}), ...(advanced.tuning ? { tuning: advanced.tuning } : {}), ...(advanced.multipass ? { multipass: advanced.multipass } : {}), ...(advanced.bFrames !== undefined ? { bFrames: advanced.bFrames } : {}), ...(advanced.profile ? { profile: advanced.profile } : {}) }

    this.onStatus = onStatus
    this.destinationNames = remoteDestinations.map((item) => item.name)
    this.destinationHealth = []
    this.lastTelemetry = {}
    this.secrets = remoteDestinations.map((item) => item.streamKey).filter(Boolean)
    this.stopping = false
    this.liveEmitted = false
    this.lastLog = ''
    this.state = 'starting'
    this.outputManager = null
    let args
    if (multitrackTracks) {
      const target = remoteDestinations[0]
      args = [
        '-hide_banner', '-loglevel', 'info', '-nostdin',
        '-stats_period', '1', '-progress', 'pipe:4',
        '-fflags', '+genpts', '-f', 'webm', '-i', 'pipe:0',
        ...multitrackArguments({ tracks: multitrackTracks, encoderId: selected.id, qualityPreset, keyframeInterval, audioBitrate, advanced }),
        '-bsf:v', 'dump_extra', '-f', 'flv', target.url,
      ]
      this.destinationHealth = [{ id: target.id, name: target.name, state: 'connecting', attempt: 1 }]
    } else {
      this.outputManager = new DestinationOutputManager({
        executable,
        destinations,
        autoReconnect: config.autoReconnect !== false,
        multitrackCapable: Boolean(capabilities.multitrack),
        redact: (value) => this.redact(value),
        onHealth: (health) => {
          this.destinationHealth = localDestination ? [] : health
          if (this.recordingStatus && !this.recordingStatus.finalized) {
            const output = health.find((item) => item.id === '__local_recording__')
            if (output) this.recordingStatus = { ...this.recordingStatus, state: output.state === 'offline' ? 'error' : output.state, bytes: output.bytes, message: output.lastError }
          }
          this.emitStatus()
        },
      })
      args = [
        '-hide_banner', '-loglevel', 'info', '-nostdin',
        '-stats_period', '1', '-progress', 'pipe:4',
        '-fflags', '+genpts', '-f', 'webm', '-i', 'pipe:0',
        ...(vodTrack ? ['-fflags', '+genpts', '-f', 'webm', '-i', 'pipe:3'] : []),
        '-map', '0:v:0', '-map', '0:a:0?', ...(vodTrack ? ['-map', '1:a:0?'] : []),
        '-vf', `scale=${width}:${height}`,
        ...videoArguments(selected.id, qualityPreset, streamCodec, advanced),
        // Streaming: CBR at the configured bitrate. Recording: quality mode
        // (VBR/CQ) picks its own bitrate — no -b:v/-maxrate/-bufsize.
        ...(localDestination ? [] : ['-b:v', `${bitrate}M`, '-maxrate', `${bitrate}M`, '-bufsize', `${bitrate * 2}M`]),
        '-r', String(fps), '-g', String(fps * keyframeInterval),
        '-c:a', 'aac', '-b:a', `${audioBitrate}k`, '-ar', '48000', '-ac', '2',
        '-bsf:v', 'dump_extra', '-flush_packets', '1', '-f', 'mpegts', '-mpegts_flags', 'resend_headers', 'pipe:1',
      ]
    }

    this.emitStatus({ state: 'starting', message: `${localDestination ? 'Recording' : 'Starting'} with ${selected.name}` })
    const child = spawn(executable, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', vodTrack ? 'pipe' : 'ignore', 'pipe'] })
    this.process = child
    child.stdout.on('data', (chunk) => this.outputManager?.write(chunk))
    // FFmpeg 8.0+ only prints the classic stderr stats line at exit when stderr
    // is not a TTY; -progress gives periodic machine-readable telemetry instead.
    let progressBuffer = ''
    child.stdio[4]?.on('data', (chunk) => {
      progressBuffer += chunk.toString()
      let marker = progressBuffer.indexOf('progress=')
      while (marker !== -1) {
        const lineEnd = progressBuffer.indexOf('\n', marker)
        if (lineEnd === -1) break
        const block = progressBuffer.slice(0, lineEnd)
        progressBuffer = progressBuffer.slice(lineEnd + 1)
        const fields = Object.fromEntries(block.split('\n').map((line) => line.split('=')).filter((pair) => pair.length === 2 && pair[0]))
        const frame = Number(fields.frame)
        // Progress blocks can lag behind realtime input; the first frame>0
        // block may arrive after stop() flipped the state to 'stopping'.
        // Still report that the session went live once, without regressing
        // the state machine back to 'live'.
        if (frame > 0 && (this.state !== 'stopping' || !this.liveEmitted)) {
          this.liveEmitted = true
          const late = this.state === 'stopping'
          if (!late) this.state = 'live'
          if (multitrackTracks) this.destinationHealth = this.destinationHealth.map((item) => ({ ...item, state: 'live' }))
          this.emitStatus({ state: 'live', frame, fps: Number(fields.fps) || 0, bitrate: fields.bitrate, speed: Number.parseFloat(fields.speed) || 0, message: localDestination ? `${selected.name} is recording` : multitrackTracks ? `${selected.name} is publishing ${multitrackTracks.length} encodes` : `${selected.name} is publishing` })
          if (late) this.lastTelemetry = { ...this.lastTelemetry, state: 'stopping' }
        }
        marker = progressBuffer.indexOf('progress=')
      }
    })
    this.exitPromise = new Promise((resolve) => {
      let settled = false
      const finishExit = (code, signal, spawnError) => {
        if (settled) return
        settled = true
        void (async () => {
          // try/finally: whatever happens during cleanup, this promise MUST
          // settle — stop() awaits it, and a throw before resolve() wedged
          // the UI on "Finalizing…" with no recovery.
          try {
            const wasStopping = this.stopping
            const cleanExit = code === 0 || (wasStopping && signal === 'SIGTERM')
            if (this.process === child) this.process = null
            this.state = cleanExit ? 'stopped' : 'error'
            if (!cleanExit && multitrackTracks) {
              const failure = spawnError ? this.redact(spawnError.message) : this.redact(this.lastLog.split('\n').filter(Boolean).slice(-1).join(' ') || `Encoder exited (${code ?? signal})`)
              this.destinationHealth = this.destinationHealth.map((item) => ({ ...item, state: 'offline', lastError: failure }))
            }
            await this.outputManager?.stop()
            const recording = await this.finalizeRecording(cleanExit ? 'stopped' : 'error')
            // Redact the assembled tail too: a stream key split across two
            // stderr chunks escapes per-chunk redaction.
            const detail = this.redact(this.lastLog.split('\n').filter(Boolean).slice(-3).join(' '))
            this.emitStatus({
              state: this.state,
              code,
              signal,
              recording,
              message: cleanExit
                ? `${selected.name} stopped`
                : spawnError
                  ? `${selected.name} could not start: ${this.redact(spawnError.message)}`
                  : `${selected.name} exited (` + (code ?? signal) + ')' + (detail ? ': ' + detail : ''),
            })
          } catch (error) {
            // Cleanup failures must still produce a visible terminal status.
            try {
              this.emitStatus({ state: 'error', recording: this.recordingStatus, message: this.redact(error instanceof Error ? error.message : 'The encoder could not be finalized') })
            } catch { /* last resort: never throw out of here */ }
          } finally {
            this.secrets = []
            resolve()
          }
        })()
      }
      child.once('exit', (code, signal) => finishExit(code, signal))
      // spawn() failures emit 'error' and never 'exit' — settle there as well,
      // otherwise stop() awaits exitPromise forever and the UI wedges.
      child.once('error', (error) => finishExit(null, null, error))
    })

    child.stderr.on('data', (chunk) => {
      const text = this.redact(chunk.toString())
      this.lastLog = (this.lastLog + '\n' + text).slice(-6000)
    })

    // Writes to a pipe whose reader died fail asynchronously (EPIPE); with no
    // listener that is an uncaught exception that kills the main process.
    child.stdin.on('error', () => {})
    child.stdio[3]?.on?.('error', () => {})

    this.outputManager?.start()
    try {
      await new Promise((resolve, reject) => {
        const onSpawn = () => { cleanup(); resolve() }
        const onError = (error) => { cleanup(); reject(error) }
        const timer = setTimeout(() => { cleanup(); reject(new Error('FFmpeg did not start within 5 seconds')) }, 5000)
        const cleanup = () => { clearTimeout(timer); child.off('spawn', onSpawn); child.off('error', onError) }
        child.once('spawn', onSpawn)
        child.once('error', onError)
      })
    } catch (error) {
      this.outputManager?.kill()
      this.kill()
      throw error
    }
    return { ok: true, ...this.encoderStatus, pid: child.pid, outputs: this.destinationNames, ...(this.recordingStatus ? { recording: this.recordingStatus } : {}) }
  }

  async writeChunk(chunk) {
    const child = this.process
    if (!child || !this.running || this.stopping) throw new Error('The native encoder is not accepting frames')
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    if (!buffer.length) return
    await writeToChildStdin(child, buffer)
  }

  /** The VOD/clean audio track arrives on the session's second input (pipe:3). */
  async writeVodChunk(chunk) {
    const child = this.process
    const stream = child?.stdio?.[3]
    if (!child || !this.running || this.stopping || !stream) throw new Error('The native encoder is not accepting VOD audio')
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    if (!buffer.length) return
    await writeToStream(stream, buffer)
  }

  async reconnectDestination(id) {
    if (!this.running) return { ok: false, error: 'The native stream is not running' }
    if (!this.outputManager) return { ok: false, error: 'Enhanced Broadcasting sessions publish one multitrack connection — stop and go live again to reconnect' }
    const ok = this.outputManager.reconnect(String(id))
    return ok ? { ok: true } : { ok: false, error: 'Destination is not part of the active stream' }
  }

  async stop() {
    const t0 = Date.now()
    const child = this.process
    if (!child) {
      await this.outputManager?.stop()
      const recording = await this.finalizeRecording(this.state === 'error' ? 'error' : 'stopped')
      const failed = this.state === 'error' || recording?.state === 'error'
      if (!failed) this.state = 'stopped'
      this.secrets = []
      return { ok: !failed, error: failed ? recording?.message ?? 'The encoder stopped with an error' : undefined, recording, timings: { stopMs: Date.now() - t0, exitMs: 0, finalizeMs: 0 } }
    }
    this.stopping = true
    this.state = 'stopping'
    this.emitStatus({ state: 'stopping', message: 'Stopping the master encoder and finalizing outputs' })
    // end() can throw synchronously on an already-destroyed pipe — never let
    // teardown itself fail the stop.
    try { child.stdin.end() } catch { /* already closed */ }
    try { child.stdio?.[3]?.end?.() } catch { /* already closed */ }
    const timeout = setTimeout(() => {
      if (this.process) this.process.kill('SIGTERM')
    }, 5000)
    // Absolute ceiling: file workers are given up to 15s to finalize inside
    // exit resolution, so 25s covers every honest teardown. Beyond it the UI
    // must not stay wedged on "Finalizing…".
    const hardStop = new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.process = null
        resolve()
      }, 25_000)
      timer.unref?.()
    })
    await Promise.race([this.exitPromise, hardStop])
    const tExit = Date.now()
    clearTimeout(timeout)
    const recording = await this.finalizeRecording(this.state === 'error' ? 'error' : 'stopped')
    const failed = this.state === 'error' || recording?.state === 'error'
    this.secrets = []
    return { ok: !failed, error: failed ? recording?.message ?? 'The encoder stopped with an error' : undefined, recording, timings: { stopMs: Date.now() - t0, exitMs: tExit - t0, finalizeMs: Date.now() - tExit } }
  }

  kill() {
    this.stopping = true
    this.outputManager?.kill()
    this.secrets = []
    if (this.process) {
      this.process.stdin.destroy()
      this.process.stdio?.[3]?.destroy?.()
      this.process.kill('SIGTERM')
    }
  }

  redact(value) {
    return this.secrets.reduce((text, secret) => text.split(secret).join('••••••'), String(value))
  }
}
