import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { saveWebmReplay } from './replay.mjs'
import { resolveFfmpegExecutable } from './encoder.mjs'

const executable = resolveFfmpegExecutable()
const temporary = await mkdtemp(path.join(tmpdir(), 'emit-replay-test-'))

function run(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
    child.once('error', reject)
    child.once('exit', (code) => code === 0 ? resolve() : reject(new Error(stderr)))
  })
}

try {
  const source = path.join(temporary, 'source.webm')
  const destination = path.join(temporary, 'replay.webm')
  await run(['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=30', '-t', '8', '-c:v', 'libvpx-vp9', '-b:v', '500k', '-deadline', 'realtime', '-cpu-used', '8', '-g', '30', '-y', source])
  await saveWebmReplay({ data: await readFile(source), destination, durationSeconds: 5, tempRoot: temporary })
  assert.ok((await stat(destination)).size > 1000)
  await run(['-hide_banner', '-loglevel', 'warning', '-xerror', '-i', destination, '-f', 'null', '-'])
  console.log(JSON.stringify({ keyframeAlignedReplay: true, strictDecode: true, bytes: (await stat(destination)).size }))
} finally {
  await rm(temporary, { recursive: true, force: true })
}
