// Exe-only targeting test: hook the test app by executable name alone.
import { spawn } from 'node:child_process'
import net from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

const RUNTIME = 'D:/projects/app/native/gamecap/runtime'
const EXE = `${RUNTIME}/bin/64bit/syrudas-gamecap.exe`
const APP = 'D:/projects/app/native/gamecap/bin/gamecap-test-app.exe'
const PIPE = `\\\\.\\pipe\\syrudas-gamecap-exetest-${process.pid}`

const app = spawn(APP, [], { stdio: 'ignore' })
await delay(2000)
const helper = spawn(EXE, ['--runtime', RUNTIME, '--pipe', PIPE, '--exe', 'gamecap-test-app.exe'], { stdio: ['pipe', 'pipe', 'pipe'], cwd: `${RUNTIME}/bin/64bit` })
helper.stdout.on('data', (d) => d.toString().split('\n').filter((l) => l.trim()).forEach((l) => console.log('[helper]', l.trim())))
helper.stderr.on('data', () => {})

let frames = 0
const socket = net.connect(PIPE)
socket.on('error', (err) => { if (err.code === 'ENOENT') setTimeout(() => socket.connect(PIPE), 100) })
let buf = Buffer.alloc(0)
socket.on('data', (chunk) => {
  buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
  for (;;) {
    if (buf.length < 32) return
    const payload = Number(buf.readBigUInt64LE(24))
    if (buf.length < 32 + payload) return
    frames++
    buf = buf.subarray(32 + payload)
  }
})

await delay(10000)
console.log(`frames=${frames}`)
helper.kill(); app.kill()
console.log(frames > 30 ? 'PASS' : 'FAIL')
process.exit(frames > 30 ? 0 : 1)
