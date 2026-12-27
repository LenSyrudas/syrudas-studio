import { spawn } from 'node:child_process'

const MAX_BUFFER_BYTES = 16 * 1024 * 1024
const MAX_REPLAY_BYTES = 48 * 1024 * 1024
const TS_PACKET_BYTES = 188
const MAX_RETRY_DELAY_MS = 30_000
const ANNEX_B_START = Buffer.from([0, 0, 1])

const retryDelay = (attempt) => Math.min(MAX_RETRY_DELAY_MS, 2_000 * (2 ** Math.max(0, attempt - 2)))

function hasNalType(packet, type) {
  let offset = 0
  while ((offset = packet.indexOf(ANNEX_B_START, offset)) !== -1) {
    if (offset + 3 >= packet.length) return false
    if ((packet[offset + 3] & 0x1f) === type) return true
    offset += 3
  }
  return false
}

// Each worker only remuxes the shared H.264/AAC transport stream. A slow or
// disconnected service never applies backpressure to the master encoder or
// to any other destination.
export class DestinationOutputManager {
  constructor({ executable, destinations, autoReconnect = true, onHealth, redact = String, multitrackCapable = false }) {
    this.executable = executable
    this.autoReconnect = autoReconnect
    this.multitrackCapable = multitrackCapable
    this.onHealth = onHealth
    this.redact = redact
    this.active = false
    this.stopping = false
    this.outputs = new Map()
    this.tsCarry = Buffer.alloc(0)
    this.replayPackets = []
    this.replayBytes = 0
    this.stopPromise = null
    this.patPacket = null
    this.pmtPacket = null
    this.spsPackets = []
    this.ppsPackets = []
    this.pmtPid = 0x1000
    for (const destination of destinations) {
      const id = destination.id || destination.name
      this.outputs.set(id, {
        id,
        name: destination.name,
        url: destination.url,
        kind: destination.kind ?? 'rtmp',
        format: destination.format ?? 'flv',
        vodTrack: destination.vodTrack === true,
        bytes: 0,
        state: 'idle',
        attempt: 0,
        process: null,
        generation: 0,
        timer: null,
        closePromise: null,
        log: '',
        lastError: undefined,
        nextRetryAt: undefined,
        fps: undefined,
        bitrate: undefined,
        speed: undefined,
      })
    }
  }

  snapshot() {
    return [...this.outputs.values()].map((output) => ({
      id: output.id,
      name: output.name,
      kind: output.kind,
      format: output.format,
      bytes: output.bytes,
      state: output.state,
      attempt: output.attempt,
      lastError: output.lastError,
      nextRetryAt: output.nextRetryAt,
      fps: output.fps,
      bitrate: output.bitrate,
      speed: output.speed,
    }))
  }

  emit() {
    this.onHealth?.(this.snapshot())
  }

  start() {
    if (this.active) return
    this.active = true
    this.stopping = false
    for (const output of this.outputs.values()) {
      // File workers wait for the first transport packet. Launching FFmpeg
      // against an empty pipe can fail optional stream probing before video arrives.
      if (output.kind !== 'file') this.launch(output, 1)
      else { output.state = 'idle'; this.emit() }
    }
  }

  launch(output, attempt) {
    if (!this.active || this.stopping) return
    if (output.timer) clearTimeout(output.timer)
    output.timer = null
    output.attempt = attempt
    output.state = attempt > 1 ? 'reconnecting' : 'connecting'
    output.lastError = undefined
    output.nextRetryAt = undefined
    output.log = ''
    output.progressLog = ''
    const generation = ++output.generation
    this.emit()

    const localFile = output.kind === 'file'
    const format = localFile && output.format === 'mp4' ? 'mp4' : localFile && output.format === 'mkv' ? 'matroska' : 'flv'
    // Twitch VOD track: publish both audio tracks (program + clean VOD feed) —
    // upstream FFmpeg 8.0+ writes multitrack FLV automatically when several
    // audio streams are mapped. MKV/MP4 recordings carry both tracks natively.
    // Older FFmpeg builds degrade to the program track only.
    const flvOutput = !localFile || format === 'flv'
    const carryVod = Boolean(output.vodTrack) && (!flvOutput || this.multitrackCapable)
    const child = spawn(this.executable, [
      '-hide_banner', '-loglevel', 'info', '-nostdin',
      '-stats_period', '1', '-progress', 'pipe:3',
      '-fflags', '+genpts',
      ...(localFile
        ? ['-analyzeduration', '2000000', '-probesize', '5000000']
        : ['-analyzeduration', '0', '-probesize', '100000']),
      '-f', 'mpegts', '-i', 'pipe:0',
      '-map', '0:v:0', ...(carryVod ? ['-map', '0:a?'] : ['-map', '0:a:0?']), '-c', 'copy', '-flush_packets', '1',
      // Keep the proven +faststart MP4 layout (widest player compatibility).
      // The fragmentation experiment is reverted — field reports got worse
      // rather than better, so the known-good path stays.
      // One output only: copy the hardware-encoded transport stream. (A
      // duplicated -y/-f/format/url pair here made FFmpeg also emit a default
      // libx264/libvorbis re-encode into the same file.)
      ...(localFile ? ['-y', ...(format === 'mp4' ? ['-movflags', '+faststart'] : []), '-f', format, output.url] : ['-rw_timeout', '10000000', '-f', 'flv', output.url]),
    ], { windowsHide: true, stdio: ['pipe', 'ignore', 'pipe', 'pipe'] })
    output.process = child
    output.closePromise = new Promise((resolve) => child.once('close', resolve))
    child.stdin.on('error', (error) => {
      if (generation === output.generation) this.restart(output, error.message)
    })
    // Recovery resumes from the buffered keyframe; concatenate the carried GOP
    // here (lazily) rather than on every captured chunk.
    const replayStart = this.replayBytes ? Buffer.concat(this.replayPackets, this.replayBytes) : Buffer.alloc(0)
    if (replayStart.length) {
      const headers = []
      if (!hasNalType(replayStart, 7)) headers.push(...this.spsPackets)
      if (!hasNalType(replayStart, 8)) headers.push(...this.ppsPackets)
      const prefix = [this.patPacket, this.pmtPacket, ...headers, replayStart].filter(Boolean)
      try { child.stdin.write(Buffer.concat(prefix)) } catch (error) {
        this.restart(output, error instanceof Error ? error.message : 'Replay buffer write failed')
      }
    }

    child.stderr.on('data', (chunk) => {
      if (generation !== output.generation) return
      output.log = (output.log + '\n' + this.redact(chunk.toString())).slice(-5000)
    })
    // FFmpeg 8.0+ prints periodic stats only through -progress on a pipe, not
    // stderr — parse the key=value blocks for live telemetry.
    child.stdio[3].on('data', (chunk) => {
      if (generation !== output.generation) return
      output.progressLog = (output.progressLog ?? '') + chunk.toString()
      let marker = output.progressLog.indexOf('progress=')
      while (marker !== -1) {
        const lineEnd = output.progressLog.indexOf('\n', marker)
        if (lineEnd === -1) break
        const block = output.progressLog.slice(0, lineEnd)
        output.progressLog = output.progressLog.slice(lineEnd + 1)
        const fields = Object.fromEntries(block.split('\n').map((line) => line.split('=')).filter((pair) => pair.length === 2 && pair[0]))
        const bytes = Number(fields.total_size)
        if (bytes > 0 && this.active && !this.stopping) {
          output.state = 'live'
          output.bytes = bytes
          output.bitrate = fields.bitrate
          output.speed = Number.parseFloat(fields.speed) || 0
          this.emit()
        }
        marker = output.progressLog.indexOf('progress=')
      }
    })

    child.once('error', (error) => {
      if (generation === output.generation) this.restart(output, error.message)
    })
    child.once('close', (code, signal) => {
      if (generation !== output.generation) return
      output.process = null
      const detail = this.redact(output.log.split('\n').filter(Boolean).slice(-2).join(' '))
      if (this.stopping || !this.active) {
        const failed = output.kind === 'file' && code !== 0
        output.state = failed ? 'error' : 'stopped'
        output.lastError = failed ? this.redact(detail || `Recording output exited (${code ?? signal})`).slice(-600) : output.lastError
        output.nextRetryAt = undefined
        this.emit()
        return
      }
      this.schedule(output, detail || `Output exited (${code ?? signal})`)
    })
  }

  schedule(output, error, immediate = false, resetAttempts = false) {
    if (!this.active || this.stopping) return
    if (output.timer) clearTimeout(output.timer)
    const attempt = resetAttempts ? 1 : output.attempt + 1
    const delay = immediate ? 0 : retryDelay(attempt)
    const retry = this.autoReconnect && output.kind !== 'file'
    output.state = retry ? 'reconnecting' : 'offline'
    output.lastError = this.redact(error).slice(-600)
    output.nextRetryAt = retry ? Date.now() + delay : undefined
    output.fps = undefined
    output.bitrate = undefined
    output.speed = undefined
    this.emit()
    if (retry) {
      output.timer = setTimeout(() => this.launch(output, attempt), delay)
      output.timer.unref?.()
    }
  }

  restart(output, error, { immediate = false, resetAttempts = false } = {}) {
    if (!this.active || this.stopping) return
    const child = output.process
    output.process = null
    output.generation++
    if (child) {
      child.stdin.destroy()
      child.kill('SIGTERM')
    }
    this.schedule(output, error, immediate, resetAttempts)
  }

  /** Concatenated keyframe-start segment, assembled on read (tests, recovery). */
  get replayBuffer() {
    return this.replayBytes ? Buffer.concat(this.replayPackets, this.replayBytes) : Buffer.alloc(0)
  }

  captureReplay(chunk) {
    const data = this.tsCarry.length ? Buffer.concat([this.tsCarry, chunk]) : chunk
    let offset = 0
    while (offset + TS_PACKET_BYTES <= data.length) {
      if (data[offset] !== 0x47) {
        offset++
        continue
      }
      this.capturePacket(data.subarray(offset, offset + TS_PACKET_BYTES))
      offset += TS_PACKET_BYTES
    }
    this.tsCarry = Buffer.from(data.subarray(offset))
    // The concatenated replay start is not rebuilt per chunk: at up-to-48 MB
    // of carried GOP it cost a full memcpy on every write() and stalled the
    // main loop under load. launch() concatenates on demand instead.
  }

  capturePacket(packet) {
    const pid = ((packet[1] & 0x1f) << 8) | packet[2]
    if (pid === 0) {
      this.patPacket = Buffer.from(packet)
      const hasPayload = Boolean(packet[1] & 0x10)
      const hasAdaptation = Boolean(packet[1] & 0x20)
      const payload = hasAdaptation ? 5 + packet[4] : 4
      if (hasPayload && payload + 12 < packet.length) {
        const table = payload + 1 + packet[payload]
        if (packet[table] === 0 && table + 12 < packet.length) {
          const sectionLength = ((packet[table + 1] & 0x0f) << 8) | packet[table + 2]
          const end = Math.min(packet.length, table + 3 + sectionLength - 4)
          for (let index = table + 8; index + 4 <= end; index += 4) {
            const program = (packet[index] << 8) | packet[index + 1]
            if (program) {
              this.pmtPid = ((packet[index + 2] & 0x1f) << 8) | packet[index + 3]
              break
            }
          }
        }
      }
    }
    if (pid === this.pmtPid) this.pmtPacket = Buffer.from(packet)
    const hasSps = pid === 0x100 && hasNalType(packet, 7)
    const hasPps = pid === 0x100 && hasNalType(packet, 8)
    const hasIdr = pid === 0x100 && hasNalType(packet, 5)
    if (hasSps) this.spsPackets = [Buffer.from(packet)]
    if (hasPps) this.ppsPackets = [Buffer.from(packet)]
    const startsPes = Boolean(packet[1] & 0x40)
    if (this.replayBytes) {
      // Copy the packet view: holding data.subarray() slices pins each parent
      // chunk buffer until the next IDR.
      const copy = Buffer.from(packet)
      if ((hasSps || hasIdr) && startsPes) {
        this.replayPackets = [copy]
        this.replayBytes = copy.length
      } else {
        if (this.replayBytes + copy.length <= MAX_REPLAY_BYTES) {
          this.replayPackets.push(copy)
          this.replayBytes += copy.length
        } else {
          this.replayPackets = []
          this.replayBytes = 0
        }
      }
    } else if ((hasSps || hasIdr) && startsPes) {
      this.replayPackets = [Buffer.from(packet)]
      this.replayBytes = packet.length
    }
  }

  write(chunk) {
    if (!this.active || this.stopping) return
    for (const output of this.outputs.values()) {
      if (output.kind === 'file' && !output.process && output.state === 'idle') this.launch(output, 1)
    }
    this.captureReplay(chunk)
    for (const output of this.outputs.values()) {
      const stdin = output.process?.stdin
      if (!stdin || stdin.destroyed || !stdin.writable) continue
      try {
        stdin.write(chunk)
        if (stdin.writableLength > MAX_BUFFER_BYTES) {
          this.restart(output, 'Destination fell behind; reconnecting to discard stale frames')
        }
      } catch (error) {
        this.restart(output, error instanceof Error ? error.message : 'Destination write failed')
      }
    }
  }

  reconnect(id) {
    const output = this.outputs.get(id)
    if (!output || !this.active || this.stopping) return false
    this.restart(output, 'Manual reconnect requested', { immediate: true, resetAttempts: true })
    return true
  }

  async stop() {
    // Re-entrant stop() callers must await the in-flight teardown — returning
    // early lets a recording finalize (and report bytes) while file workers
    // are still writing the container trailer.
    if (this.stopPromise) return this.stopPromise
    if (this.stopping) return this.snapshot()
    this.stopping = true
    this.stopPromise = this.drainOutputs()
    try {
      return await this.stopPromise
    } finally {
      this.stopPromise = null
    }
  }

  async drainOutputs() {
    this.active = false
    const waits = []
    for (const output of this.outputs.values()) {
      if (output.timer) clearTimeout(output.timer)
      output.timer = null
      output.nextRetryAt = undefined
      const fileAlreadyFailed = output.kind === 'file' && (output.state === 'error' || output.state === 'offline')
      output.state = fileAlreadyFailed ? 'error' : 'stopping'
      const child = output.process
      if (child) {
        try { child.stdin.end() } catch { /* already closed */ }
        waits.push(output.closePromise)
        setTimeout(() => {
          if (output.process === child) {
            child.stdin.destroy()
            child.kill('SIGTERM')
          }
        }, output.kind === 'file' ? 15_000 : 3_000).unref?.()
      } else if (!fileAlreadyFailed) {
        output.state = 'stopped'
      }
    }
    this.emit()
    await Promise.all(waits)
    for (const output of this.outputs.values()) {
      if (output.state !== 'error') output.state = 'stopped'
      output.process = null
      output.generation++
    }
    this.emit()
    return this.snapshot()
  }

  kill() {
    this.stopping = true
    this.active = false
    for (const output of this.outputs.values()) {
      if (output.timer) clearTimeout(output.timer)
      output.timer = null
      output.generation++
      output.process?.stdin.destroy()
      output.process?.kill('SIGTERM')
      output.process = null
      output.state = 'stopped'
      output.nextRetryAt = undefined
    }
  }
}
