// Debug: full frame pipeline + child process polling to catch the hang red-handed.
import { spawn, execFileSync } from 'node:child_process'
import net from 'node:net'
import { setTimeout as delay } from 'node:timers/promises'

const RUNTIME = 'D:/projects/app/native/gamecap/runtime'
const PIPE = '\\\\.\\pipe\\gc-dbg3'
const helper = spawn(`${RUNTIME}/bin/64bit/syrudas-gamecap.exe`,
  ['--runtime', RUNTIME, '--pipe', PIPE, '--title', 'GameCap Test Pattern'],
  { stdio: ['pipe', 'pipe', 'pipe'], cwd: `${RUNTIME}/bin/64bit` })
let outBuf = ''
helper.stdout.on('data', (d) => { outBuf += d; const lines = outBuf.split('\n'); outBuf = lines.pop(); lines.forEach((l) => l.trim().startsWith('{') && console.log('[H]', l.trim())) })
let errBuf = ''
helper.stderr.on('data', (d) => { errBuf += d; if (errBuf.length > 4000) errBuf = errBuf.slice(-2000) })

let frames = 0
function wireSocket(socket) {
  let buf = Buffer.alloc(0)
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk])
    for (;;) {
      if (buf.length < 24) return
      const payload = Number(buf.readBigUInt64LE(16))
      if (buf.length < 24 + payload) return
      buf = buf.subarray(24 + payload)
      frames++
    }
  })
}
function connectPipe(attempt = 0) {
  const socket = net.connect(PIPE)
  socket.on('error', () => { if (attempt < 50) setTimeout(() => connectPipe(attempt + 1), 100) })
  socket.on('connect', () => console.log('[pipe] connected'))
  wireSocket(socket)
}
connectPipe()

for (let i = 0; i < 14; i++) {
  await delay(2000)
  let children = 'none'
  try {
    children = execFileSync('powershell', ['-NoProfile', '-Command',
      "Get-CimInstance Win32_Process -Filter \"Name like '%get-graphics%' or Name like '%inject%'\" | Select-Object ProcessId, Name | ConvertTo-Json -Compress"], { timeout: 8000 }).toString().trim() || 'none'
  } catch { /* empty */ }
  console.log(`[t=${(i + 1) * 2}s] frames=${frames} children: ${children}`)
}
console.log('[stderr tail]', errBuf.slice(-600))
helper.kill()
process.exit(0)
