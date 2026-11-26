import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { promisify } from 'node:util'
import { mkdir, readFile, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { NativeEncoder, resolveFfmpegExecutable } from './encoder.mjs'

const ffmpegStatic = resolveFfmpegExecutable()

// FFmpeg 9.x emits a benign notice when the null-muxer re-encode drops
// container DURATION metadata; it is not a decode defect.
const decodeDefects = (stderr) => stderr.split(/\r?\n/).filter((line) => line.trim() && !line.includes("Discarding stream metadata 'DURATION'")).join('\n').trim()

const exec = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const temp = path.join(root, 'native', '.encoder-test')
const input = path.join(temp, 'input.webm')
const silentInput = path.join(temp, 'input-silent.webm')
const outputA = path.join(temp, 'output-a.flv')
const outputB = path.join(temp, 'output-b.flv')
const outputSilent = path.join(temp, 'output-silent.flv')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function feed(encoder, buffer) {
  for (let offset = 0; offset < buffer.length; offset += 64 * 1024) {
    await encoder.writeChunk(buffer.subarray(offset, offset + 64 * 1024))
  }
}

async function feedRealtime(encoder, seconds = 3) {
  const source = spawn(ffmpegStatic, [
    '-hide_banner', '-loglevel', 'error', '-re',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000',
    '-t', String(seconds), '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M',
    '-c:a', 'libopus', '-flush_packets', '1', '-f', 'webm', 'pipe:1',
  ], { stdio: ['ignore', 'pipe', 'pipe'] })
  const sourceExit = once(source, 'exit')
  let sourceError = ''
  source.stderr.on('data', (chunk) => { sourceError += chunk.toString() })
  for await (const chunk of source.stdout) {
    if (!encoder.running) {
      source.kill('SIGTERM')
      break
    }
    try {
      await encoder.writeChunk(chunk)
    } catch (error) {
      if (!encoder.running || encoder.stopping) {
        source.kill('SIGTERM')
        break
      }
      throw new Error(`${error.message}\n${encoder.lastLog}\n${JSON.stringify(encoder.destinationHealth)}`)
    }
  }
  const [code, signal] = await sourceExit
  if (code !== 0 && signal !== 'SIGTERM') throw new Error(`Realtime source failed: ${sourceError}`)
}

try {
  await mkdir(temp, { recursive: true })
  await exec(ffmpegStatic, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30',
    '-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000',
    '-t', '2', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M',
    '-c:a', 'libopus', input,
  ])
  await exec(ffmpegStatic, [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30',
    '-t', '2', '-an', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', silentInput,
  ])
  process.env.SYRUDAS_ENCODER_TEST = '1'

  const statuses = []
  const encoder = new NativeEncoder()
  const capabilities = await encoder.getCapabilities()
  assert.deepEqual(capabilities.encoders.map((item) => item.id), ['nvenc', 'amf', 'qsv'])
  assert.ok(['nvenc', 'amf', 'qsv'].includes(capabilities.recommended), 'A passing NVIDIA, AMD, or Intel hardware probe is required for this integration test')

  await encoder.start({
    resolution: '1280x720', fps: 30, bitrate: 4, audioBitrate: 192,
    videoEncoder: 'auto', qualityPreset: 'quality', rateControl: 'CBR', keyframeInterval: 2,
    destinations: [
      { name: 'Local A', serverUrl: pathToFileURL(outputA).href, streamKey: '' },
      { name: 'Local B', serverUrl: pathToFileURL(outputB).href, streamKey: '' },
    ],
  }, (status) => statuses.push(status))
  await feedRealtime(encoder)
  const stopped = await encoder.stop()
  assert.equal(stopped.ok, true, encoder.lastLog)

  const outputs = []
  for (const file of [outputA, outputB]) {
    const info = await stat(file)
    assert.ok(info.size > 10_000, `Output is too small: ${file}`)
    const { stderr } = await exec(ffmpegStatic, ['-hide_banner', '-i', file, '-f', 'null', '-'])
    assert.ok(stderr.includes('Video: h264') && stderr.includes('Audio: aac'), `Unexpected codecs in ${file}: ${stderr}`)
    const { stderr: decodeWarnings } = await exec(ffmpegStatic, ['-hide_banner', '-loglevel', 'warning', '-xerror', '-i', file, '-f', 'null', '-'])
    assert.equal(decodeDefects(decodeWarnings), '', `Decode validation failed for ${file}: ${decodeWarnings}`)
    outputs.push({ file: path.basename(file), bytes: info.size, video: 'h264', audio: 'aac', cleanDecode: true })
  }
  const liveStatus = statuses.find((status) => status.state === 'live')
  assert.ok(liveStatus, `Encoder never reported live statistics: ${JSON.stringify(statuses)}\n${encoder.lastLog}`)
  assert.equal(liveStatus.encoderId, capabilities.recommended)
  assert.equal(liveStatus.hardware, true)
  assert.equal(liveStatus.rateControl, 'CBR')

  const silentEncoder = new NativeEncoder()
  await silentEncoder.start({
    resolution: '1280x720', fps: 30, bitrate: 4, audioBitrate: 192, hasAudio: false,
    videoEncoder: 'auto', qualityPreset: 'low-latency', rateControl: 'CBR', keyframeInterval: 1,
    destinations: [{ name: 'Hardware video only', serverUrl: pathToFileURL(outputSilent).href, streamKey: '' }],
  })
  await feed(silentEncoder, await readFile(silentInput))
  const silentStop = await silentEncoder.stop()
  assert.equal(silentStop.ok, true, silentEncoder.lastLog)
  const { stderr: silentProbe } = await exec(ffmpegStatic, ['-hide_banner', '-i', outputSilent, '-f', 'null', '-'])
  assert.ok(silentProbe.includes('Video: h264') && !silentProbe.includes('Audio:'), silentProbe)
  const { stderr: silentWarnings } = await exec(ffmpegStatic, ['-hide_banner', '-loglevel', 'warning', '-xerror', '-i', outputSilent, '-f', 'null', '-'])
  assert.equal(decodeDefects(silentWarnings), '')

  const unavailable = capabilities.encoders.find((item) => !item.available)
  if (unavailable) {
    const unavailableEncoder = new NativeEncoder()
    await assert.rejects(
      unavailableEncoder.start({ videoEncoder: unavailable.id, destinations: [{ name: 'Unavailable', serverUrl: pathToFileURL(outputA).href, streamKey: '' }] }),
      new RegExp(`${unavailable.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} is unavailable`),
    )
    unavailableEncoder.kill()
  }

  // Real HEVC hardware encode + strict decode when the recommended GPU probed
  // HEVC-capable; also verify the capability guard rejects HEVC where unprobed.
  const recommendedEncoder = capabilities.encoders.find((item) => item.id === capabilities.recommended)
  let hevcEncode = 'not-supported'
  if (recommendedEncoder?.hevc) {
    const hevcOutput = path.join(temp, 'output-hevc.flv')
    const hevcEncoder = new NativeEncoder()
    const hevcStatuses = []
    await hevcEncoder.start({
      resolution: '1280x720', fps: 30, bitrate: 4, audioBitrate: 192,
      videoEncoder: 'auto', qualityPreset: 'balanced', rateControl: 'CBR', keyframeInterval: 2, streamCodec: 'hevc',
      destinations: [{ name: 'Local HEVC', serverUrl: pathToFileURL(hevcOutput).href, streamKey: '' }],
    }, (status) => hevcStatuses.push(status))
    await feedRealtime(hevcEncoder, 2)
    const hevcStop = await hevcEncoder.stop()
    assert.equal(hevcStop.ok, true, hevcEncoder.lastLog)
    const { stderr: hevcProbe } = await exec(ffmpegStatic, ['-hide_banner', '-i', hevcOutput, '-f', 'null', '-'])
    assert.ok(hevcProbe.includes('Video: hevc'), `Expected HEVC in ${hevcOutput}: ${hevcProbe}`)
    const { stderr: hevcWarnings } = await exec(ffmpegStatic, ['-hide_banner', '-loglevel', 'warning', '-xerror', '-i', hevcOutput, '-f', 'null', '-'])
    assert.equal(decodeDefects(hevcWarnings), '', `HEVC decode validation failed: ${hevcWarnings}`)
    assert.ok(hevcStatuses.some((status) => status.streamCodec === 'HEVC'), 'HEVC session never reported its codec')
    hevcEncode = { bytes: (await stat(hevcOutput)).size, video: 'hevc', cleanDecode: true }
  }
  const noHevc = capabilities.encoders.find((item) => item.available && !item.hevc)
  if (noHevc) {
    const guardEncoder = new NativeEncoder()
    await assert.rejects(
      guardEncoder.start({ videoEncoder: noHevc.id, streamCodec: 'hevc', destinations: [{ name: 'Guard', serverUrl: pathToFileURL(outputA).href, streamKey: '' }] }),
      new RegExp(`${noHevc.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} cannot encode HEVC`),
    )
    guardEncoder.kill()
  }

  await assert.rejects(new NativeEncoder().start({
    videoEncoder: 'auto', destinations: [{ name: 'Unsafe', serverUrl: 'rtmp://example.com/live|[f=flv]file:///tmp/injected', streamKey: 'secret' }],
  }), /unsupported characters/)

  const secret = 'DO-NOT-LEAK-THIS-KEY'
  let resolveFailure
  const failure = new Promise((resolve) => { resolveFailure = resolve })
  const failedEncoder = new NativeEncoder()
  const failedStatuses = []
  await failedEncoder.start({
    resolution: '1280x720', fps: 30, bitrate: 4, audioBitrate: 192, autoReconnect: false, videoEncoder: 'auto',
    destinations: [{ id: 'unreachable', name: 'Unreachable', serverUrl: 'rtmp://127.0.0.1:1/live', streamKey: secret }],
  }, (status) => {
    failedStatuses.push(status)
    if (status.destinationHealth?.some((health) => health.id === 'unreachable' && health.state === 'offline')) resolveFailure(status)
  })
  const failedFeeding = feedRealtime(failedEncoder, 15).catch(() => undefined)
  const failedStatus = await Promise.race([failure, sleep(15_000).then(() => null)])
  assert.ok(failedStatus, `Unreachable RTMP endpoint did not produce an offline destination state: ${JSON.stringify(failedStatuses.slice(-4))}\n${failedEncoder.lastLog}`)
  assert.equal(JSON.stringify(failedStatuses).includes(secret), false, 'Stream key leaked in encoder status')
  await failedEncoder.stop()
  await failedFeeding

  console.log(JSON.stringify({
    probedEncoders: capabilities.encoders.map(({ id, name, available, hevc, av1 }) => ({ id, name, available, hevc, av1 })),
    activeEncoder: liveStatus.encoderName,
    automaticSelection: liveStatus.encoderId,
    hardwareAccelerated: liveStatus.hardware,
    rateControl: liveStatus.rateControl,
    qualityPreset: liveStatus.qualityPreset,
    simultaneousOutputs: outputs,
    videoOnly: { bytes: (await stat(outputSilent)).size, cleanDecode: true, cleanStop: true },
    hevcEncode,
    unavailableEncoderRejected: unavailable?.id ?? 'not-applicable',
    liveStatusObserved: true,
    injectionRejected: true,
    connectionFailureObserved: true,
    streamKeyRedacted: true,
  }, null, 2))
} finally {
  await rm(temp, { recursive: true, force: true })
}
