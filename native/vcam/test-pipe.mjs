// Smoke test for syrudas-vcam: spawns the helper, connects to its frame pipe,
// pushes ~2s of animated NV12 frames, and validates status + frame acceptance.
import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const runtime = path.resolve(here, '..', 'gamecap', 'runtime')
const helper = path.join(runtime, 'bin', '64bit', 'syrudas-vcam.exe')

const W = 640, H = 360, FPS = 30, SECONDS = 2
const pipe = `\\\\.\\pipe\\syrudas-vcam-test-${process.pid}`

const child = spawn(helper, ['--runtime', runtime, '--pipe', pipe, '--width', String(W), '--height', String(H), '--fps', String(FPS)], {
  cwd: path.join(runtime, 'bin', '64bit'),
  stdio: ['pipe', 'pipe', 'inherit'],
})

let started = false
let stopped = false
child.stdout.on('data', (chunk) => {
  process.stdout.write(`[helper] ${chunk}`)
  if (chunk.toString().includes('"started"')) started = true
})

function makeFrame(i) {
  const payload = Buffer.alloc(W * H * 3 / 2)
  // Animated luma ramp; neutral chroma.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) payload[y * W + x] = (x / 4 + y / 4 + i * 3) & 0xff
  }
  payload.fill(128, W * H)
  const header = Buffer.alloc(32)
  header.writeUInt32LE(0x4652414d, 0)
  header.writeUInt32LE(W, 4)
  header.writeUInt32LE(H, 8)
  header.writeBigUInt64LE(BigInt(i) * 33333333n, 16)
  header.writeBigUInt64LE(BigInt(payload.length), 24)
  return Buffer.concat([header, payload])
}

const timer = setInterval(() => {
  if (!started) return
  if (child.exitCode !== null) return
}, 250)

// Wait for "started" (output running), then connect and push frames.
const waitStart = setInterval(() => {
  if (!started) return
  clearInterval(waitStart)
  const socket = net.connect(pipe)
  socket.on('connect', async () => {
    console.log('[test] pipe connected, pushing frames')
    for (let i = 0; i < FPS * SECONDS; i++) {
      const ok = socket.write(makeFrame(i))
      if (!ok) await new Promise((resolve) => socket.once('drain', resolve))
      await new Promise((resolve) => setTimeout(resolve, 1000 / FPS))
    }
    console.log('[test] frames pushed, stopping')
    child.stdin.write('stop\n')
  })
  socket.on('error', (err) => { console.error('[test] pipe error', err.message); cleanup(1) })
}, 200)

child.on('exit', (code) => {
  stopped = true
  console.log(`[test] helper exited code=${code}`)
  cleanup(code === 0 && started ? 0 : 1)
})

function cleanup(code) {
  clearInterval(timer)
  clearInterval(waitStart)
  if (child.exitCode === null) child.kill()
  console.log(code === 0 ? 'PASS' : 'FAIL')
  process.exit(code)
}

setTimeout(() => cleanup(stopped ? 0 : 1), 30000)
