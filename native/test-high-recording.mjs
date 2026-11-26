import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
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
const temp = path.join(root, 'native', '.high-recording-test')
const file = path.join(temp, 'high-recording.mkv')

try {
  await mkdir(temp, { recursive: true })
  process.env.SYRUDAS_ENCODER_TEST = '1'
  const encoder = new NativeEncoder()
  await encoder.start({
    resolution: '1920x1080', fps: 60, bitrate: 24, audioBitrate: 320, hasAudio: false,
    videoEncoder: 'auto', qualityPreset: 'quality', rateControl: 'CBR', keyframeInterval: 2,
    destinations: [], localRecording: { path: file, format: 'mkv' },
  })
  const source = spawn(ffmpegStatic, [
    '-hide_banner', '-loglevel', 'error', '-re',
    '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '3',
    '-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-b:v', '1M',
    '-flush_packets', '1', '-f', 'webm', 'pipe:1',
  ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const sourceExit = once(source, 'exit')
  let sourceError = ''
  source.stderr.on('data', (chunk) => { sourceError += chunk.toString() })
  for await (const chunk of source.stdout) {
    if (!encoder.running) { source.kill('SIGTERM'); break }
    try { await encoder.writeChunk(chunk) } catch (error) {
      if (encoder.stopping) break
      throw error
    }
  }
  const [code, signal] = await sourceExit
  if (code !== 0 && signal !== 'SIGTERM') throw new Error(sourceError)
  const stopped = await encoder.stop()
  assert.equal(stopped.ok, true, JSON.stringify({
    stopped,
    outputLog: encoder.outputManager?.outputs.get('__local_recording__')?.log,
    encoderLog: encoder.lastLog,
  }))
  assert.ok((await stat(file)).size > 10_000)
  const { stderr } = await exec(ffmpegStatic, ['-hide_banner', '-loglevel', 'warning', '-xerror', '-i', file, '-f', 'null', '-'])
  assert.equal(decodeDefects(stderr), '', 'High-profile recording must strictly decode without warnings')
  console.log(JSON.stringify({ highProfileSilentRecording: true, bytes: (await stat(file)).size, cleanDecode: true }))
} finally {
  await rm(temp, { recursive: true, force: true })
}
