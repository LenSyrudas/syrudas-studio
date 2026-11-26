import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { NativeEncoder, resolveFfmpegExecutable } from './encoder.mjs'
import { probeEncoders } from './encoders.mjs'

const ffmpegStatic = resolveFfmpegExecutable()

const exec = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const temp = path.join(root, 'native', '.vod-test')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Feed one lavfi pipeline into the encoder at realtime pace. */
async function feedRealtime(encoder, write, args, seconds = 3) {
  const source = spawn(ffmpegStatic, ['-hide_banner', '-loglevel', 'error', '-re', ...args, '-t', String(seconds), '-f', 'webm', 'pipe:1'], { stdio: ['ignore', 'pipe', 'pipe'] })
  const exited = once(source, 'exit')
  let sourceError = ''
  source.stderr.on('data', (chunk) => { sourceError += chunk.toString() })
  for await (const chunk of source.stdout) {
    if (!encoder.running) { source.kill('SIGTERM'); break }
    try { await write(chunk) } catch (error) {
      if (encoder.stopping) break
      throw error
    }
  }
  const [code, signal] = await exited
  if (code !== 0 && signal !== 'SIGTERM') throw new Error(sourceError)
}

const probeStreams = async (file) => {
  const { stdout } = await exec(ffmpegStatic.replace(/ffmpeg(\.exe)?$/, 'ffprobe$1'), ['-v', 'error', '-show_entries', 'stream=index,codec_type,codec_name', '-of', 'json', file]).catch(() => ({ stdout: '' }))
  if (stdout) return JSON.parse(stdout).streams
  // The bundled binary ships ffmpeg only; fall back to ffmpeg's own stream listing.
  // Only the "Input #0" block describes the file — the null-muxer output side
  // re-lists wrapped streams and would double the count.
  const { stderr } = await exec(ffmpegStatic, ['-hide_banner', '-i', file, '-f', 'null', '-']).catch((error) => error)
  const inputSection = String(stderr).split(/Stream mapping|Output #/)[0]
  const streams = []
  for (const match of inputSection.matchAll(/Stream #\d+:\d+.*?: (Video|Audio): (\w+)/g)) streams.push({ codec_type: match[1].toLowerCase(), codec_name: match[2] })
  return streams
}

try {
  await mkdir(temp, { recursive: true })
  process.env.SYRUDAS_ENCODER_TEST = '1'
  const ffmpeg = resolveFfmpegExecutable()
  const capabilities = await probeEncoders(ffmpeg)
  console.log('encoder binary:', ffmpeg)
  console.log('multitrack capable:', capabilities.multitrack)

  // 1) MKV recording with the VOD track — the file must carry two audio streams.
  const mkvFile = path.join(temp, 'vod-recording.mkv')
  const recording = new NativeEncoder()
  await recording.start({ resolution: '1280x720', fps: 30, bitrate: 4, audioBitrate: 192, videoEncoder: 'auto', qualityPreset: 'low-latency', rateControl: 'CBR', keyframeInterval: 1, vodTrack: true, destinations: [], localRecording: { path: mkvFile, format: 'mkv' } }, () => {})
  assert.equal(Boolean(recording.process?.stdio?.[3]), true, 'VOD sessions spawn a fourth stdio pipe')
  await Promise.all([
    feedRealtime(recording, (chunk) => recording.writeChunk(chunk), ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-c:a', 'libopus']),
    feedRealtime(recording, (chunk) => recording.writeVodChunk(chunk), ['-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000', '-c:a', 'libopus']),
  ])
  const recordStop = await recording.stop()
  assert.equal(recordStop.ok, true, JSON.stringify({ recordStop, log: recording.lastLog, outputLog: recording.outputManager?.outputs.get('__local_recording__')?.log }))
  const mkvStreams = await probeStreams(mkvFile)
  const mkvAudio = mkvStreams.filter((stream) => stream.codec_type === 'audio')
  assert.equal(mkvStreams.filter((stream) => stream.codec_type === 'video').length, 1, 'one video stream')
  assert.equal(mkvAudio.length, 2, `MKV must carry program + VOD audio (got ${JSON.stringify(mkvStreams)})`)

  // 2) FLV output with vodTrack — multitrack E-RTMP when FFmpeg supports it,
  //    otherwise a documented single-track fallback.
  const flvFile = path.join(temp, 'vod-stream.flv')
  const stream = new NativeEncoder()
  await stream.start({ resolution: '1280x720', fps: 30, bitrate: 4, audioBitrate: 192, videoEncoder: 'auto', qualityPreset: 'low-latency', rateControl: 'CBR', keyframeInterval: 1, vodTrack: true, destinations: [{ name: 'Local flv', serverUrl: pathToFileURL(flvFile).href, streamKey: '', vodTrack: true }] }, () => {})
  await Promise.all([
    feedRealtime(stream, (chunk) => stream.writeChunk(chunk), ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-c:a', 'libopus']),
    feedRealtime(stream, (chunk) => stream.writeVodChunk(chunk), ['-f', 'lavfi', '-i', 'sine=frequency=880:sample_rate=48000', '-c:a', 'libopus']),
  ])
  const streamStop = await stream.stop()
  assert.equal(streamStop.ok, true, JSON.stringify({ streamStop, log: stream.lastLog }))
  const flvStreams = await probeStreams(flvFile)
  const flvAudio = flvStreams.filter((item) => item.codec_type === 'audio')
  if (capabilities.multitrack) {
    assert.equal(flvAudio.length, 2, `multitrack FLV must carry both audio tracks (got ${JSON.stringify(flvStreams)})`)
  } else {
    assert.equal(flvAudio.length, 1, 'legacy FFmpeg falls back to the program track only')
  }

  // 3) Sessions without vodTrack keep the classic three-pipe spawn.
  const plain = new NativeEncoder()
  await plain.start({ resolution: '1280x720', fps: 30, bitrate: 4, videoEncoder: 'auto', destinations: [], localRecording: { path: path.join(temp, 'plain.mkv'), format: 'mkv' } }, () => {})
  assert.equal(plain.process?.stdio?.[3] === undefined || plain.process?.stdio?.[3] === null, true, 'non-VOD sessions keep three pipes')
  await feedRealtime(plain, (chunk) => plain.writeChunk(chunk), ['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M', '-c:a', 'libopus'], 2)
  const plainStop = await plain.stop()
  assert.equal(plainStop.ok, true)

  console.log(JSON.stringify({ mkvTwoAudioTracks: true, flvMultitrack: capabilities.multitrack ? flvAudio.length === 2 : 'skipped-legacy-ffmpeg', plainSessionUnchanged: true }, null, 2))
} finally {
  await rm(temp, { recursive: true, force: true })
}
