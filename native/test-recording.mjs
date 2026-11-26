import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { NativeEncoder, resolveFfmpegExecutable } from './encoder.mjs'

const ffmpegStatic = resolveFfmpegExecutable()

// FFmpeg 9.x emits a benign notice when the null-muxer re-encode drops
// container DURATION metadata; it is not a decode defect.
const decodeDefects = (stderr) => stderr.split(/\r?\n/).filter((line) => line.trim() && !line.includes("Discarding stream metadata 'DURATION'")).join('\n').trim()

const exec = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const temp = path.join(root, 'native', '.recording-test')
const input = path.join(temp, 'input.webm')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function feedRealtime(encoder, seconds = 3) {
  const source = spawn(ffmpegStatic, ['-hide_banner', '-loglevel', 'error', '-re', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000', '-t', String(seconds), '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-c:a', 'libopus', '-f', 'webm', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = once(source, 'exit')
  let sourceError = ''
  source.stderr.on('data', (chunk) => { sourceError += chunk.toString() })
  for await (const chunk of source.stdout) {
    if (!encoder.running) { source.kill('SIGTERM'); break }
    try { await encoder.writeChunk(chunk) } catch (error) {
      if (encoder.stopping || encoder.gpuSession?.stopping) break
      throw error
    }
  }
  const [code, signal] = await exited
  if (code !== 0 && signal !== 'SIGTERM') throw new Error(sourceError)
}

try {
  await mkdir(temp, { recursive: true })
  await exec(ffmpegStatic, ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=660:sample_rate=48000', '-t', '2', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-c:a', 'libopus', input])
  process.env.SYRUDAS_ENCODER_TEST = '1'
  const results = []
  for (const format of ['mkv', 'flv', 'mp4']) {
    const file = path.join(temp, `recording.${format}`)
    const encoder = new NativeEncoder()
    const statuses = []
    await encoder.start({ resolution: '1280x720', fps: 30, bitrate: 4, audioBitrate: 192, videoEncoder: 'auto', qualityPreset: 'low-latency', rateControl: 'VBR', keyframeInterval: 1, destinations: [], localRecording: { path: file, format } }, (status) => statuses.push(status))
    await feedRealtime(encoder)
    const stopped = await encoder.stop()
    assert.equal(stopped.ok, true, `Clean ${format} stop`)
    assert.equal(stopped.recording.path, file)
    assert.equal(stopped.recording.finalized, true)
    assert.equal(stopped.recording.state, 'stopped')
    assert.ok(stopped.recording.bytes > 10_000)
    assert.equal(statuses.at(-1).destinationHealth.length, 0)
    assert.equal(statuses.at(-1).outputs.length, 0)
    const { stderr } = await exec(ffmpegStatic, ['-hide_banner', '-loglevel', 'warning', '-xerror', '-i', file, '-f', 'null', '-'])
    assert.equal(decodeDefects(stderr), '', `${format} must strictly decode without warnings`)
    const { stdout } = await exec(ffmpegStatic, ['-hide_banner', '-i', file, '-f', 'ffmetadata', 'pipe:1'])
    assert.ok(stdout.includes('encoder'))
    results.push({ format, bytes: stopped.recording.bytes, finalized: true, cleanDecode: true })
  }

  const recording = new NativeEncoder()
  const stream = new NativeEncoder()
  const streamFile = path.join(temp, 'simultaneous-stream.flv')
  const recordFile = path.join(temp, 'simultaneous-recording.mkv')
  await recording.start({ resolution: '1280x720', fps: 30, bitrate: 6, videoEncoder: 'auto', destinations: [], localRecording: { path: recordFile, format: 'mkv' } })
  await stream.start({ resolution: '1280x720', fps: 30, bitrate: 4, videoEncoder: 'auto', destinations: [{ name: 'Local stream', serverUrl: pathToFileURL(streamFile).href, streamKey: '' }] })
  await Promise.all([feedRealtime(recording), feedRealtime(stream)])
  const [recordStop, streamStop] = await Promise.all([recording.stop(), stream.stop()])
  assert.equal(recordStop.ok, true, JSON.stringify({ recordStop, recordingLog: recording.lastLog, outputLog: recording.outputManager?.outputs.get('__local_recording__')?.log }))
  assert.equal(streamStop.ok, true, JSON.stringify({ streamStop, streamLog: stream.lastLog }))
  assert.ok(recordStop.recording.bytes > 10_000, JSON.stringify({ recordStop, recordingLog: recording.lastLog, outputLog: recording.outputManager?.outputs.get('__local_recording__')?.log }))
  assert.ok((await stat(recordFile)).size > 10_000)
  assert.ok((await stat(streamFile)).size > 10_000)
  assert.notEqual(recordStop.recording.bytes, (await stat(streamFile)).size)
  for (const file of [recordFile, streamFile]) {
    const { stderr } = await exec(ffmpegStatic, ['-hide_banner', '-loglevel', 'warning', '-xerror', '-i', file, '-f', 'null', '-'])
    assert.equal(decodeDefects(stderr), '')
  }

  const failedRecording = new NativeEncoder()
  const missingParentFile = path.join(temp, 'missing-parent', 'recording.mkv')
  await failedRecording.start({ resolution: '1280x720', fps: 30, bitrate: 4, videoEncoder: 'auto', destinations: [], localRecording: { path: missingParentFile, format: 'mkv' } })
  await feedRealtime(failedRecording, 2)
  const failedStop = await failedRecording.stop()
  assert.equal(failedStop.ok, false, 'An unwritable recording must fail stop')
  assert.equal(failedStop.recording.state, 'error')
  assert.equal(failedStop.recording.finalized, true)
  assert.ok(failedStop.recording.message)
  await assert.rejects(() => stat(missingParentFile))

  let rejected = false
  try { await new NativeEncoder().start({ destinations: [], localRecording: { path: 'relative.mkv', format: 'mkv' } }) } catch { rejected = true }
  assert.equal(rejected, true)
  assert.ok(input)
  assert.ok(await readFile(recordFile))
  console.log(JSON.stringify({ recordingOnly: results, simultaneousRecordAndStream: true, failedFileFinalizationRejected: true, arbitraryRelativePathRejected: true }, null, 2))
} finally {
  await rm(temp, { recursive: true, force: true })
}
