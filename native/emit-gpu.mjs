import { spawn } from 'node:child_process'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { PassThrough } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { writeToChildStdin } from './stream-write.mjs'

const exec = promisify(execFile)
const activeStates = new Set(['starting', 'live', 'stopping'])

export function emitGpuExecutable() {
  return fileURLToPath(new URL('./emit-gpu/bin/emit-gpu.exe', import.meta.url)).replace('app.asar', 'app.asar.unpacked')
}

export async function probeEmitGpu() {
  try {
    const { stderr } = await exec(emitGpuExecutable(), ['--probe', '--rate-control', 'CBR'], {
      timeout: 10000, windowsHide: true, maxBuffer: 256 * 1024,
    })
    const adapter = stderr.match(/adapter=([^|]+)/)?.[1]?.trim() ?? 'D3D12 GPU'
    return { available: true, adapter }
  } catch {
    return { available: false, reason: 'D3D12 H.264 hardware or driver probe failed' }
  }
}

export function createEmitGpuPolicy({ qualityPreset, rateControl, keyframeInterval, bitrate, fps } = {}) {
  const quality = ['quality', 'balanced', 'low-latency'].includes(qualityPreset) ? qualityPreset : 'quality'
  const rate = rateControl === 'CBR' || rateControl === 'VBR' ? rateControl : 'VBR'
  const interval = Math.max(1, Math.min(4, Math.round(Number(keyframeInterval) || 2)))
  const framesPerSecond = fps === 60 ? 60 : 30
  const targetMbps = Math.max(2, Math.min(80, Number(bitrate) || 12))
  return {
    qualityPreset: quality,
    rateControl: rate,
    keyframeInterval: interval,
    gop: framesPerSecond * interval,
    targetMbps,
    initialQp: quality === 'quality' ? 18 : quality === 'balanced' ? 22 : 26,
  }
}

async function waitForSpawn(child, name) {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { cleanup(); reject(new Error(`${name} did not start within 5 seconds`)) }, 5000)
    const onSpawn = () => { cleanup(); resolve() }
    const onError = (error) => { cleanup(); reject(error) }
    const cleanup = () => { clearTimeout(timer); child.off('spawn', onSpawn); child.off('error', onError) }
    child.once('spawn', onSpawn)
    child.once('error', onError)
  })
}

export class EmitGpuEncoder {
  constructor() {
    this.process = null
    this.state = 'stopped'
    this.stopping = false
    this.children = new Set()
    this.secrets = []
    this.lastLog = ''
    this.encoderStatus = {}
    this.exitPromise = null
    this.muxer = null
  }

  get running() {
    return Boolean(this.process && activeStates.has(this.state))
  }

  async start(config, onStatus) {
    const { executable, destinations, width, height, fps, bitrate, audioBitrate, outputManager } = config
    const hasAudio = config.hasAudio !== false
    const policy = createEmitGpuPolicy(config)
    this.encoderStatus = {
      encoderId: 'emit-gpu', encoderName: 'Emit GPU · D3D12', hardware: true,
      qualityPreset: policy.qualityPreset, rateControl: policy.rateControl,
      keyframeInterval: policy.keyframeInterval,
    }
    this.secrets = destinations.map((item) => item.streamKey).filter(Boolean)
    this.stopping = false
    this.state = 'starting'
    this.lastLog = ''
    this.children.clear()
    this.muxer = null
    const outputs = destinations.map((item) => item.name)
    onStatus?.({ ...this.encoderStatus, state: 'starting', outputs, message: 'Starting Emit GPU · D3D12 encoder' })

    const videoBridge = new PassThrough({ highWaterMark: 8 * 1024 * 1024 })
    const audioBridge = new PassThrough({ highWaterMark: 1024 * 1024 })
    let resolveAudioDecision
    let rejectAudioDecision
    const audioDecision = new Promise((resolve, reject) => { resolveAudioDecision = resolve; rejectAudioDecision = reject })
    const exits = new Map()

    const track = (name, child) => {
      this.children.add(child)
      exits.set(name, once(child, 'exit'))
      child.on('error', (error) => {
        this.lastLog = (this.lastLog + `\n${name}: ${this.redact(error.message)}`).slice(-12000)
      })
      child.stderr?.on('data', (chunk) => {
        this.lastLog = (this.lastLog + '\n' + this.redact(chunk.toString())).slice(-12000)
      })
      return child
    }

    const launchMuxer = (hasAudio) => {
      if (this.muxer) return
      const args = [
        '-hide_banner', '-loglevel', 'info', '-nostdin', '-fflags', '+genpts',
        '-thread_queue_size', '512', '-f', 'h264', '-r', String(fps), '-i', 'pipe:0',
        ...(hasAudio ? ['-thread_queue_size', '512', '-f', 'aac', '-i', 'pipe:3'] : []),
        '-map', '0:v:0', ...(hasAudio ? ['-map', '1:a:0'] : []),
        '-c', 'copy', '-bsf:v', 'dump_extra', '-flush_packets', '1', '-f', 'mpegts', '-mpegts_flags', 'resend_headers', 'pipe:1',
      ]
      const muxer = spawn(executable, args, {
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe', ...(hasAudio ? ['pipe'] : [])],
      })
      this.muxer = track('muxer', muxer)
      muxer.stdout.on('data', (chunk) => outputManager.write(chunk))
      videoBridge.pipe(muxer.stdin)
      if (hasAudio) audioBridge.pipe(muxer.stdio[3])
      outputManager.start()
      resolveAudioDecision()
    }

    try {
      const decoder = track('decoder', spawn(executable, [
        '-hide_banner', '-loglevel', 'info', '-nostdin', '-fflags', '+genpts',
        '-f', 'webm', '-i', 'pipe:0',
        '-map', '0:v:0', '-vf', `scale=${width}:${height}`, '-r', String(fps),
        '-pix_fmt', 'nv12', '-f', 'rawvideo', 'pipe:1',
        ...(hasAudio ? [
          '-map', '0:a:0', '-c:a', 'aac', '-b:a', `${audioBitrate}k`, '-ar', '48000', '-ac', '2',
          '-f', 'adts', 'pipe:3',
        ] : ['-an']),
      ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe', ...(hasAudio ? ['pipe'] : [])] }))
      this.process = decoder
      const gpu = track('gpu', spawn(emitGpuExecutable(), [
        '--width', String(width), '--height', String(height), '--fps', String(fps),
        '--gop', String(policy.gop), '--bitrate', String(policy.targetMbps),
        '--rate-control', policy.rateControl, '--quality', String(policy.initialQp),
      ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }))
      let metricsStartedAt = 0
      let metricsLog = ''
      gpu.stderr.on('data', (chunk) => {
        metricsLog = (metricsLog + chunk.toString()).slice(-2048)
        const progress = [...metricsLog.matchAll(/Emit GPU progress \| frames=(\d+) \| bytes=(\d+)/g)].at(-1)
        if (!progress || !this.muxer || this.state === 'stopping' || this.state === 'error') return
        const frame = Number(progress[1])
        const bytes = Number(progress[2])
        if (!metricsStartedAt) metricsStartedAt = performance.now()
        const elapsed = Math.max(0.001, (performance.now() - metricsStartedAt) / 1000)
        const measuredFps = Math.round((frame / elapsed) * 10) / 10
        this.state = 'live'
        onStatus?.({
          ...this.encoderStatus, state: 'live', outputs, frame, fps: measuredFps,
          bitrate: `${(bytes * 8 / elapsed / 1000000).toFixed(1)}Mbps`,
          speed: Math.round((measuredFps / fps) * 100) / 100,
          message: 'Emit GPU · D3D12 is publishing',
        })
      })
      launchMuxer(hasAudio)
      decoder.stdout.pipe(gpu.stdin)
      gpu.stdout.pipe(videoBridge)
      if (hasAudio) decoder.stdio[3].pipe(audioBridge)

      this.exitPromise = (async () => {
        const [decoderResult, gpuResult] = await Promise.all([exits.get('decoder'), exits.get('gpu')])
        await audioDecision
        const muxerResult = this.muxer ? await exits.get('muxer') : [1, null]
        const results = [decoderResult, gpuResult, muxerResult]
        const cleanExit = results.every(([code, signal]) => code === 0 || (this.stopping && signal === 'SIGTERM'))
        this.process = null
        this.state = cleanExit ? 'stopped' : 'error'
        await outputManager.stop()
        const detail = this.lastLog.split('\n').filter(Boolean).slice(-3).join(' ')
        onStatus?.({
          ...this.encoderStatus, state: this.state,
          message: cleanExit ? 'Emit GPU · D3D12 stopped' : `Emit GPU exited with an error${detail ? `: ${detail}` : ''}`,
        })
        this.secrets = []
        this.children.clear()
      })()
      this.exitPromise.catch(() => undefined)
      await Promise.all([waitForSpawn(decoder, 'WebM decoder'), waitForSpawn(gpu, 'Emit GPU')])
      return { ok: true, ...this.encoderStatus, pid: decoder.pid, outputs }
    } catch (error) {
      rejectAudioDecision(error)
      this.kill()
      this.state = 'error'
      throw error
    }
  }

  async writeChunk(chunk) {
    if (!this.process || !this.running || this.stopping) throw new Error('The native encoder is not accepting frames')
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    if (!buffer.length) return
    await writeToChildStdin(this.process, buffer)
  }

  async stop() {
    if (!this.process) {
      const failed = this.state === 'error'
      if (!failed) this.state = 'stopped'
      this.secrets = []
      return { ok: !failed, error: failed ? 'The encoder stopped with an error' : undefined }
    }
    this.stopping = true
    this.state = 'stopping'
    this.process.stdin.end()
    const timeout = setTimeout(() => this.killChildren(), 8000)
    await this.exitPromise
    clearTimeout(timeout)
    const failed = this.state === 'error'
    this.secrets = []
    return { ok: !failed, error: failed ? 'The encoder stopped with an error' : undefined }
  }

  killChildren() {
    for (const child of this.children) {
      child.stdin?.destroy()
      if (Array.isArray(child.stdio) && child.stdio[3]) child.stdio[3].destroy()
      child.kill('SIGTERM')
    }
  }

  kill() {
    this.stopping = true
    this.secrets = []
    this.killChildren()
  }

  redact(value) {
    return this.secrets.reduce((text, secret) => text.split(secret).join('••••••'), String(value))
  }
}
