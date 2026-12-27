import assert from 'node:assert/strict'
import test from 'node:test'
import { AudioMixerEngine } from '../src/audioMixer.ts'

// Fake Web Audio surface used by ensureContext: MediaStreamDestination, Gain,
// worklet loading and resume. setSinkId is captured for assertions.
class FakeContext {
  state = 'running'
  sinkCalls = []
  constructor() {
    this.destination = {}
    this.audioWorklet = { addModule: () => Promise.resolve() }
  }
  createMediaStreamDestination() { return { stream: { audioWorklet: true } } }
  createGain() { return { gain: { value: 0, setTargetAtTime() {} }, connect() {}, disconnect() {} } }
  resume() { return Promise.resolve() }
  async setSinkId(id) { this.sinkCalls.push(id) }
}

// ensureContext() loads `audio-worklet.js` via Vite's import.meta.env.BASE_URL,
// which plain node test processes don't define — polyfill the tiny surface.
Object.defineProperty(import.meta, 'env', { value: { BASE_URL: '/' }, configurable: true })
globalThis.AudioContext = FakeContext
globalThis.requestAnimationFrame = () => 0
globalThis.cancelAnimationFrame = () => {}

test('monitor playback routes to the selected output device', async () => {
  const engine = new AudioMixerEngine()
  // Inject the fake context directly — ensureContext would otherwise try to
  // load a worklet via import.meta.env, which plain Node doesn't provide.
  engine.context = new FakeContext()
  await engine.setMonitorSink('headphones-1')
  assert.equal(engine.context.sinkCalls[0], 'headphones-1')
  await engine.setMonitorSink('')
  assert.equal(engine.context.sinkCalls[1], '', 'empty restores the OS default output')
})

test('unsupported environments reject cleanly rather than silently no-op', async () => {
  const engine = new AudioMixerEngine()
  engine.context = new FakeContext()
  engine.context.setSinkId = undefined // simulate old/no-SinkId platform
  await assert.rejects(engine.setMonitorSink('other-output'))
})