// Stop-path stress suite.
//
// Reproduces the user-visible wedge class: "trying to stop a recording halts
// the app". Every scenario runs against the real native encoder + FFmpeg
// local recording and MUST resolve within a hard deadline — a hang here fails
// the test instead of shipping.
//
//   node native/test-stop-stress.mjs
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { NativeEncoder, resolveFfmpegExecutable } from './encoder.mjs'

const exec = promisify(execFile)
const ffmpegStatic = resolveFfmpegExecutable()
const root = fileURLToPath(new URL('..', import.meta.url))
const temp = path.join(root, 'native', '.stop-stress-test')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// A wedge must fail loudly, not hang the suite.
const bounded = (promise, ms, label) => Promise.race([
  promise,
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`HANG: ${label} did not resolve within ${ms}ms`)), ms)
    timer.unref?.()
  }),
])

async function feed(encoder, seconds = 1.5) {
  const source = spawn(ffmpegStatic, ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000', '-t', String(seconds), '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-c:a', 'libopus', '-f', 'webm', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = once(source, 'exit')
  source.stderr.resume()
  for await (const chunk of source.stdout) {
    if (!encoder.running || encoder.stopping) { source.kill('SIGTERM'); break }
    try { await encoder.writeChunk(chunk) } catch { break }
  }
  await exited
}

const startRecording = (file, format = 'mkv', statuses = []) => {
  const encoder = new NativeEncoder()
  return { encoder, started: encoder.start({ resolution: '1280x720', fps: 30, bitrate: 4, audioBitrate: 192, videoEncoder: 'auto', qualityPreset: 'low-latency', rateControl: 'VBR', keyframeInterval: 1, destinations: [], localRecording: { path: file, format } }, (status) => statuses.push(status)) }
}

const results = []
try {
  await mkdir(temp, { recursive: true })
  process.env.SYRUDAS_ENCODER_TEST = '1'

  // 1. Stop with zero frames written: FFmpeg sees an empty input and may exit
  //    uncleanly — but stop() must still answer and keep future start()s sane.
  {
    const file = path.join(temp, 'empty.mkv')
    const { encoder, started } = startRecording(file)
    await bounded(started, 20_000, 'start (empty recording)')
    const stopped = await bounded(encoder.stop(), 30_000, 'stop (empty recording)')
    assert.equal(typeof stopped.ok, 'boolean', 'empty stop returns a real verdict')
    results.push({ scenario: 'empty-stop', resolved: true, ok: stopped.ok })
    console.log('PASS empty-stop', JSON.stringify(stopped.ok))
  }

  // 2. Two concurrent stop() calls (double-clicked Stop / hotkey + click).
  {
    const file = path.join(temp, 'double-stop.mkv')
    const { encoder, started } = startRecording(file)
    await bounded(started, 20_000, 'start (double stop)')
    const feeding = feed(encoder, 2)
    await sleep(700)
    const [a, b] = await bounded(Promise.all([encoder.stop(), encoder.stop()]), 30_000, 'concurrent stops')
    await feeding
    assert.equal(a.ok, true, 'first stop reports clean finalization')
    assert.ok(b && typeof b.ok === 'boolean', 'second stop resolves too')
    const info = await stat(file)
    assert.ok(info.size > 10_000, 'double-stopped recording still finalizes real bytes')
    results.push({ scenario: 'concurrent-stops', resolved: true, ok: a.ok, bytes: info.size })
  }

  // 3. Rapid recycle: stop then immediately start again on the same instance.
  {
    const first = path.join(temp, 'recycle-1.mkv')
    const second = path.join(temp, 'recycle-2.mkv')
    const { encoder, started } = startRecording(first)
    await bounded(started, 20_000, 'start (recycle)')
    await feed(encoder, 1)
    const stop1 = await bounded(encoder.stop(), 30_000, 'recycle stop #1')
    const re = await bounded(encoder.start({ resolution: '1280x720', fps: 30, bitrate: 4, audioBitrate: 192, videoEncoder: 'auto', qualityPreset: 'low-latency', rateControl: 'VBR', keyframeInterval: 1, destinations: [], localRecording: { path: second, format: 'mkv' } }, () => {}), 20_000, 'recycle restart')
    assert.equal(re.ok, true, 'same encoder instance restarts cleanly')
    await feed(encoder, 1)
    const stop2 = await bounded(encoder.stop(), 30_000, 'recycle stop #2')
    assert.equal(stop1.ok, true)
    assert.equal(stop2.ok, true)
    for (const file of [first, second]) {
      const info = await stat(file)
      assert.ok(info.size > 10_000, `${path.basename(file)} finalizes real bytes`)
    }
    results.push({ scenario: 'rapid-recycle', resolved: true, ok: true })
  }

  // 4. Stop racing in-flight frame writes (user mashes Stop mid-frame).
  {
    const file = path.join(temp, 'stop-mid-write.mkv')
    const { encoder, started } = startRecording(file)
    await bounded(started, 20_000, 'start (stop mid write)')
    const feeding = feed(encoder, 3)
    await sleep(400)
    const stopped = await bounded(encoder.stop(), 30_000, 'stop mid write')
    await feeding
    assert.equal(typeof stopped.ok, 'boolean', 'mid-write stop resolves')
    let bytes = 0
    try { bytes = (await stat(file)).size } catch { bytes = 0 }
    // A stop that lands before the first frame legitimately produces no file
    // (the recorder has nothing to write yet) — what must never happen is a
    // wedged stop.
    if (bytes === 0) assert.equal(stopped.recording?.state, 'error', 'empty early stop is reported honestly')
    results.push({ scenario: 'stop-mid-write', resolved: true, ok: stopped.ok, bytes })
    console.log('PASS stop-mid-write', JSON.stringify({ ok: stopped.ok, bytes }))
  }

  console.log(JSON.stringify({ stopStress: results }, null, 2))
  console.log('ALL PASS')
} finally {
  await rm(temp, { recursive: true, force: true })
}