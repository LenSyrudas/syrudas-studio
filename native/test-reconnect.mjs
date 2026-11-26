import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { mkdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { execFile } from 'node:child_process'
import { NativeEncoder, resolveFfmpegExecutable } from './encoder.mjs'

const ffmpegStatic = resolveFfmpegExecutable()

// FFmpeg 9.x emits a benign notice when the null-muxer re-encode drops
// container DURATION metadata; it is not a decode defect.
const decodeDefects = (stderr) => stderr.split(/\r?\n/).filter((line) => line.trim() && !line.includes("Discarding stream metadata 'DURATION'")).join('\n').trim()

const exec = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const temp = path.join(root, 'native', '.reconnect-test')
const outputA = path.join(temp, 'healthy-a.flv')
const outputB = path.join(temp, 'recovered-b.flv')
const manualOutputA = path.join(temp, 'manual-a.flv')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const sinks = new Set()
const sources = new Set()
let encoder

async function waitFor(predicate, description, timeout = 20_000) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    const value = await predicate()
    if (value) return value
    await sleep(100)
  }
  throw new Error(`Timed out: ${description}`)
}

async function freePort() {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  const port = typeof address === 'object' && address ? address.port : 0
  server.close()
  await once(server, 'close')
  return port
}

async function startSink(port, file) {
  const child = spawn(ffmpegStatic, [
    '-hide_banner', '-loglevel', 'info', '-nostdin',
    '-listen', '1', '-rw_timeout', '15000000', '-f', 'flv', '-i', `rtmp://127.0.0.1:${port}/live`,
    '-c', 'copy', '-y', file,
  ], { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  sinks.add(child)
  let log = ''
  child.stderr.on('data', (chunk) => { log = (log + chunk.toString()).slice(-8000) })
  const closed = new Promise((resolve) => child.once('close', resolve))
  child.once('close', () => sinks.delete(child))
  await sleep(600)
  if (child.exitCode !== null || child.signalCode !== null) throw new Error(`RTMP sink ${port} exited before publishing: ${log}`)
  return { child, closed, getLog: () => log }
}

async function stopSink(sink) {
  if (!sink || sink.child.exitCode !== null || sink.child.signalCode !== null) return
  const closed = await Promise.race([sink.closed.then(() => true), sleep(3000).then(() => false)])
  if (!closed) sink.child.kill('SIGTERM')
}

async function feedRealtime(nativeEncoder) {
  const source = spawn(ffmpegStatic, [
    '-hide_banner', '-loglevel', 'error', '-re',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000',
    '-t', '45', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M',
    '-c:a', 'libopus', '-flush_packets', '1', '-f', 'webm', 'pipe:1',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const sourceExit = once(source, 'exit')
  sources.add(source)
  source.once('close', () => sources.delete(source))
  let sourceError = ''
  source.stderr.on('data', (chunk) => { sourceError += chunk.toString() })
  for await (const chunk of source.stdout) {
    if (!nativeEncoder.running) {
      source.kill('SIGTERM')
      break
    }
    try { await nativeEncoder.writeChunk(chunk) } catch (error) {
      if (nativeEncoder.stopping) break
      throw error
    }
  }
  const [code, signal] = await sourceExit
  if (code !== 0 && signal !== 'SIGTERM') throw new Error(`Realtime source failed: ${sourceError}`)
}

try {
  await mkdir(temp, { recursive: true })
  const [portA, portB] = [await freePort(), await freePort()]
  let sinkA = await startSink(portA, outputA)
  let sinkB = await startSink(portB, path.join(temp, 'interrupted-b.flv'))
  const statuses = []
  encoder = new NativeEncoder()
  await encoder.start({
    resolution: '1280x720', fps: 30, bitrate: 2, audioBitrate: 128,
    videoEncoder: 'auto', qualityPreset: 'low-latency', rateControl: 'CBR', keyframeInterval: 1,
    autoReconnect: true,
    destinations: [
      { id: 'local-a', name: 'Local A', serverUrl: `rtmp://127.0.0.1:${portA}/live`, streamKey: 'integration-key' },
      { id: 'local-b', name: 'Local B', serverUrl: `rtmp://127.0.0.1:${portB}/live`, streamKey: 'integration-key' },
    ],
  }, (status) => statuses.push(status))
  const feeding = feedRealtime(encoder)
  feeding.catch(() => undefined)

  await waitFor(() => {
    const health = encoder.destinationHealth
    return health.length === 2 && health.every((item) => item.state === 'live')
  }, 'both RTMP destinations live', 25_000)
  assert.ok(encoder.outputManager.replayBuffer.length > 0, 'No keyframe replay segment was captured')
  const outputWorkerA = encoder.outputManager.outputs.get('local-a')
  const outputWorkerB = encoder.outputManager.outputs.get('local-b')
  const originalPidA = outputWorkerA.process.pid
  const originalPidB = outputWorkerB.process.pid

  sinkB.child.kill('SIGTERM')
  await Promise.race([sinkB.closed, sleep(3000)])
  await waitFor(() => {
    const health = encoder.destinationHealth.find((item) => item.id === 'local-b')
    return health?.state === 'reconnecting' && health.nextRetryAt
  }, 'destination B enters delayed reconnect', 10_000)
  assert.equal(outputWorkerA.process?.pid, originalPidA, 'Healthy destination worker changed during B failure')
  assert.equal(encoder.destinationHealth.find((item) => item.id === 'local-a')?.state, 'live')

  sinkB = await startSink(portB, outputB)
  await waitFor(() => {
    const health = encoder.destinationHealth.find((item) => item.id === 'local-b')
    return health?.state === 'live' && outputWorkerB.process && outputWorkerB.process.pid !== originalPidB
  }, 'destination B automatically reconnects', 20_000)
  assert.equal(outputWorkerA.process?.pid, originalPidA, 'Healthy destination was restarted by B recovery')
  const reconnectAttempt = encoder.destinationHealth.find((item) => item.id === 'local-b').attempt
  assert.ok(reconnectAttempt >= 2)

  const manualPidA = outputWorkerA.process.pid
  const manual = await encoder.reconnectDestination('local-a')
  assert.equal(manual.ok, true)
  await Promise.race([sinkA.closed, sleep(3000)])
  sinkA = await startSink(portA, manualOutputA)
  await waitFor(() => {
    const health = encoder.destinationHealth.find((item) => item.id === 'local-a')
    return health?.state === 'live' && outputWorkerA.process && outputWorkerA.process.pid !== manualPidA
  }, 'destination A manually reconnects', 20_000)

  const stopResult = await encoder.stop()
  assert.equal(stopResult.ok, true)
  await feeding
  await stopSink(sinkA)
  await stopSink(sinkB)

  const decoded = []
  for (const file of [outputA, outputB, manualOutputA]) {
    const info = await stat(file)
    assert.ok(info.size > 10_000, `${path.basename(file)} is too small`)
    const { stderr: probe } = await exec(ffmpegStatic, ['-hide_banner', '-i', file, '-f', 'null', '-'])
    assert.ok(probe.includes('Video: h264') && probe.includes('Audio: aac'), `Unexpected recovered codecs: ${probe}`)
    const { stderr: warnings } = await exec(ffmpegStatic, ['-hide_banner', '-loglevel', 'warning', '-xerror', '-i', file, '-f', 'null', '-'])
    assert.equal(decodeDefects(warnings), '', `Recovered output decode failed: ${warnings}`)
    decoded.push({ file: path.basename(file), bytes: info.size, cleanDecode: true })
  }
  assert.equal(JSON.stringify(statuses).includes('integration-key'), false, 'RTMP key leaked into health telemetry')

  console.log(JSON.stringify({
    localRtmpRecovery: true,
    isolatedHealthyOutput: true,
    automaticReconnectAttempt: reconnectAttempt,
    manualReconnect: true,
    streamKeyRedacted: true,
    decoded,
  }, null, 2))
} catch (error) {
  console.error(encoder?.lastLog ?? '')
  console.error(encoder?.destinationHealth ?? [])
  console.error({ replayBytes: encoder?.outputManager?.replayBuffer.length, pat: Boolean(encoder?.outputManager?.patPacket), pmt: Boolean(encoder?.outputManager?.pmtPacket) })
  console.error([...(encoder?.outputManager?.outputs.values() ?? [])].map((output) => ({ id: output.id, log: output.log })))
  throw error
} finally {
  encoder?.kill()
  for (const sink of sinks) sink.kill('SIGTERM')
  for (const source of sources) source.kill('SIGTERM')
  await rm(temp, { recursive: true, force: true })
}
