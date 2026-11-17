// Standalone test: spawn syrudas-gamecap against the test pattern app,
// read frames from the pipe, validate structure and non-black content.
import { spawn } from 'node:child_process'
import net from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

const RUNTIME = 'D:/projects/app/native/gamecap/runtime'
const EXE = `${RUNTIME}/bin/64bit/syrudas-gamecap.exe`
const PIPE = '\\\\.\\pipe\\syrudas-gamecap-test'

const helper = spawn(EXE, ['--runtime', RUNTIME, '--pipe', PIPE, '--title', 'GameCap Test Pattern'], { stdio: ['pipe', 'pipe', 'inherit'], cwd: `${RUNTIME}/bin/64bit` })
let stdoutBuf = ''
helper.stdout.on('data', (d) => { stdoutBuf += d; const lines = stdoutBuf.split('\n'); stdoutBuf = lines.pop(); lines.forEach((l) => l.trim() && console.log('[helper]', l.trim())) })

let frames = 0
let firstFrameChecked = false
const start = Date.now()

function wireSocket(socket) {
  let buf = Buffer.alloc(0)
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    for (;;) {
      if (buf.length < 32) return
      const magic = buf.readUInt32LE(0)
      if (magic !== 0x4652414d) { console.error('BAD MAGIC', magic.toString(16)); process.exit(1) }
      const width = buf.readUInt32LE(4)
      const height = buf.readUInt32LE(8)
      const payload = Number(buf.readBigUInt64LE(24))
      if (buf.length < 32 + payload) return
      const frame = buf.subarray(32, 32 + payload)
      buf = buf.subarray(32 + payload)
      frames++
      if (!firstFrameChecked && width === 960 && height === 540) {
        firstFrameChecked = true
        const yPlane = frame.subarray(0, width * height)
        const uvPlane = frame.subarray(width * height, width * height + (width * height) / 2)
        let ySum = 0, uvSum = 0
        for (let i = 0; i < 50000; i++) { ySum += yPlane[(i * 977) % yPlane.length]; uvSum += uvPlane[(i * 613) % uvPlane.length] }
        const yAvg = ySum / 50000, uvAvg = uvSum / 50000
        console.log(`[check] frame ${width}x${height} Y avg=${yAvg.toFixed(1)} UV avg=${uvAvg.toFixed(1)}`)
        if (yAvg < 10) { console.error('FAIL: frame looks black'); process.exit(1) }
        if (Math.abs(uvAvg - 128) < 3) { console.error('FAIL: UV neutral — no color (test pattern is colorful)'); process.exit(1) }
        console.log('[check] frame has real, colorful content')
      }
    }
  })
}

function connectPipe(attempt = 0) {
  const socket = net.connect(PIPE)
  socket.on('error', (err) => {
    if (err.code === 'ENOENT' && attempt < 50) setTimeout(() => connectPipe(attempt + 1), 100)
    else if (err.code !== 'ENOENT') console.error('[pipe]', err.message)
  })
  socket.on('connect', () => console.log('[pipe] connected'))
  wireSocket(socket)
}

connectPipe()

await delay(12000)
const fps = frames / ((Date.now() - start) / 1000)
console.log(`[result] ${frames} frames in 12s (${fps.toFixed(1)} fps)`)
helper.stdin.write('stop\n')
await delay(1500)
helper.kill()
console.log(frames > 100 && firstFrameChecked ? 'PASS' : 'FAIL: not enough frames')
process.exit(frames > 100 && firstFrameChecked ? 0 : 1)
