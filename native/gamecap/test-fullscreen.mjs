// Fullscreen game-capture repro harness.
//
//   node test-fullscreen.mjs --app "--exclusive" --mode window
//   node test-fullscreen.mjs --app "--borderless" --mode any
//
// Spawns the D3D11 test pattern app (optionally fullscreen), runs
// syrudas-gamecap against it, counts pipe frames, checks the first frame for
// real colorful content, and tees the helper's libobs stderr to a log file.
import { spawn } from 'node:child_process'
import net from 'node:net'
import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'

function arg(name, fallback = '') {
  const i = process.argv.indexOf(`--${name}`)
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : fallback
}
const appArgs = arg('app').split(' ').filter(Boolean)
const mode = arg('mode', 'window') // window | any
const secs = Number(arg('secs', '14'))

const RUNTIME = 'D:/projects/app/native/gamecap/runtime'
const EXE = `${RUNTIME}/bin/64bit/syrudas-gamecap.exe`
const APP = arg('exe', 'D:/projects/app/native/gamecap/bin/gamecap-test-app.exe')
const PIPE = `\\\\.\\pipe\\syrudas-gamecap-fstest-${process.pid}`
const LOG = `D:/projects/app/native/gamecap/fstest-${mode}-${appArgs.join('').replace(/-/g, '') || 'windowed'}.log`

console.log(`[setup] app args: ${appArgs.join(' ') || '(windowed)'} | mode: ${mode} | log: ${LOG}`)
const app = spawn(APP, appArgs, { stdio: 'ignore' })
await delay(2500) // let the game reach fullscreen before the hook tries

const helperArgs = ['--runtime', RUNTIME, '--pipe', PIPE]
if (mode === 'any') helperArgs.push('--any')
else {
  // --exeFilter mirrors the app's layer targeting: both filters are passed
  // when known, so title-drift cases can fall back to the exe match.
  const exe = arg('exeFilter')
  if (exe) helperArgs.push('--exe', exe)
  helperArgs.push('--title', arg('title', 'GameCap Test Pattern'))
}

const logStream = fs.createWriteStream(LOG)
const helper = spawn(EXE, helperArgs, { stdio: ['pipe', 'pipe', 'pipe'], cwd: `${RUNTIME}/bin/64bit` })
helper.stderr.on('data', (d) => {
  logStream.write(d)
  for (const line of d.toString().split('\n')) {
    if (/hook|inject|capture|error|fail|warn|shared|fullscreen/i.test(line) && line.trim())
      console.log('[stderr]', line.trim().slice(0, 220))
  }
})
let stdoutBuf = ''
helper.stdout.on('data', (d) => { stdoutBuf += d; const lines = stdoutBuf.split('\n'); stdoutBuf = lines.pop(); lines.forEach((l) => l.trim() && console.log('[helper]', l.trim())) })

let frames = 0
let lastStats = null
let lastSize = ''
function wireSocket(socket) {
  let buf = Buffer.alloc(0)
  socket.on('data', (chunk) => {
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
    for (;;) {
      if (buf.length < 32) return
      if (buf.readUInt32LE(0) !== 0x4652414d) { console.error('BAD MAGIC'); process.exit(1) }
      const width = buf.readUInt32LE(4)
      const height = buf.readUInt32LE(8)
      const payload = Number(buf.readBigUInt64LE(24))
      if (buf.length < 32 + payload) return
      const frame = buf.subarray(32, 32 + payload)
      buf = buf.subarray(32 + payload)
      frames++
      lastSize = `${width}x${height}`
      // Sample every frame; judge the LAST one before stop — the animation
      // cycles through gray-ish moments, so a single early frame is flaky.
      if (frames >= 30) {
        const yPlane = frame.subarray(0, width * height)
        const uvPlane = frame.subarray(width * height, width * height + (width * height) / 2)
        let ySum = 0, uvSum = 0
        for (let i = 0; i < 50000; i++) { ySum += yPlane[(i * 977) % yPlane.length]; uvSum += uvPlane[(i * 613) % uvPlane.length] }
        lastStats = { width, height, yAvg: ySum / 50000, uvAvg: uvSum / 50000 }
      }
    }
  })
}
function connectPipe(attempt = 0) {
  const socket = net.connect(PIPE)
  socket.on('error', (err) => {
    if (err.code === 'ENOENT' && attempt < 100) setTimeout(() => connectPipe(attempt + 1), 100)
    else if (err.code !== 'ENOENT') console.error('[pipe]', err.message)
  })
  socket.on('connect', () => console.log('[pipe] connected'))
  wireSocket(socket)
}
connectPipe()

await delay(secs * 1000)
console.log(`[result] ${frames} frames in ${secs}s, last size ${lastSize || 'none'}`)
try { helper.stdin.write('stop\n') } catch {}
await delay(1500)
helper.kill()
app.kill()
logStream.end()
let contentOk = false
if (lastStats) {
  console.log(`[check] last frame ${lastStats.width}x${lastStats.height} Y avg=${lastStats.yAvg.toFixed(1)} UV avg=${lastStats.uvAvg.toFixed(1)}`)
  contentOk = lastStats.yAvg >= 10 && Math.abs(lastStats.uvAvg - 128) >= 3
  console.log(contentOk ? '[check] frame has real, colorful content' : '[check] FAIL: frame black or colorless')
}
const pass = frames > 100 && contentOk
console.log(pass ? 'PASS' : 'FAIL: hook did not deliver real frames from the fullscreen app')
process.exit(pass ? 0 : 1)
