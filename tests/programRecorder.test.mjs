import assert from 'node:assert/strict'
import test from 'node:test'
import { createProgramRecorder } from '../src/lib/programRecorder.ts'

class FakeTrack {
  stopped = false
  stop() { this.stopped = true }
}

class FakeStream {
  tracks = [new FakeTrack()]
  getVideoTracks() { return this.tracks }
  getAudioTracks() { return [] }
  addTrack() {}
}

class FakeRecorder {
  static stall = false
  static isTypeSupported() { return true }
  state = 'inactive'
  stream
  listeners = new Map()
  constructor(stream, opts) { this.stream = stream; this.opts = opts }
  start() { this.state = 'recording' }
  addEventListener(type, listener) { this.listeners.set(type, listener) }
  stop() {
    if (FakeRecorder.stall) return
    this.state = 'inactive'
    queueMicrotask(() => this.listeners.get('stop')?.())
  }
}

function setup() {
  globalThis.window = globalThis
  globalThis.MediaRecorder = FakeRecorder
  FakeRecorder.stall = false
  const stream = new FakeStream()
  const canvas = { width: 0, height: 0, captureStream: () => stream }
  const program = createProgramRecorder(canvas, { resolution: '1280x720', fps: 30, bitrate: 8, audioBitrate: 192 }, null, () => {}, () => {})
  program.recorder.start()
  return { program, stream }
}

test('normal recorder stop finalizes and stops only capture video tracks', async () => {
  const { program, stream } = setup()
  await program.stop()
  assert.equal(program.recorder.state, 'inactive')
  assert.equal(stream.tracks[0].stopped, true)
})

test('recording prefers a cheap VP8 intermediate with a settings-derived bitrate', () => {
  const { program } = setup()
  // VP8 keeps MediaRecorder off the game's CPU budget; NVENC still does the
  // final encode. Floor of 12 Mbps even when configured lower.
  assert.equal(program.recorder.opts.mimeType, 'video/webm;codecs=vp8,opus')
  assert.equal(program.recorder.opts.videoBitsPerSecond, 12_000_000)
})

test('a stalled recorder cannot block native finalization indefinitely', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { program, stream } = setup()
  FakeRecorder.stall = true
  const stopping = program.stop()
  t.mock.timers.tick(5000)
  await stopping
  assert.equal(stream.tracks[0].stopped, true)
})
