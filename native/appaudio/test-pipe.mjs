// Smoke test for syrudas-appaudio: lists sessions, captures 3s of PCM from a
// target pid, and validates packet flow + non-silence.
// Usage: node native/appaudio/test-pipe.mjs <pid>
import { spawn } from 'node:child_process'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const helper = path.join(here, 'bin', 'syrudas-appaudio.exe')
const pid = Number(process.argv[2])
if (!pid) { console.error('usage: test-pipe.mjs <pid>'); process.exit(2) }

const pipe = `\\\\.\\pipe\\syrudas-appaudio-test-${process.pid}`
const child = spawn(helper, ['--pid', String(pid), '--pipe', pipe], { stdio: ['pipe', 'pipe', 'inherit'] })
child.stdout.on('data', (chunk) => process.stdout.write(`[helper] ${chunk}`))

const socket = net.connect(pipe)
let attempts = 0
socket.on('error', (err) => {
  if (err.code === 'ENOENT' && attempts++ < 100) setTimeout(() => socket.connect(pipe), 100)
  else if (err.code !== 'ENOENT') { console.error('pipe error', err); process.exit(1) }
})
let buf = Buffer.alloc(0)
let headerSeen = false
let packets = 0
let bytes = 0
let nonSilent = 0

socket.on('data', (chunk) => {
  buf = buf.length ? Buffer.concat([buf, chunk]) : chunk
  for (;;) {
    if (!headerSeen) {
      if (buf.length < 16) return
      const magic = buf.readUInt32LE(0)
      const rate = buf.readUInt32LE(4)
      const channels = buf.readUInt32LE(8)
      if (magic !== 0x4d435041 || rate !== 48000 || channels !== 2) {
        console.error(`FAIL bad stream header magic=${magic.toString(16)} rate=${rate} ch=${channels}`)
        process.exit(1)
      }
      headerSeen = true
      buf = buf.subarray(16)
      console.log('stream header ok: 48000 Hz stereo float32')
    }
    if (buf.length < 4) return
    const payload = buf.readUInt32LE(0)
    if (buf.length < 4 + payload) return
    const pcm = buf.subarray(4, 4 + payload)
    packets++
    bytes += payload
    for (let i = 0; i + 4 <= pcm.length; i += 4) {
      if (Math.abs(pcm.readFloatLE(i)) > 0.001) { nonSilent++; break }
    }
    buf = buf.subarray(4 + payload)
  }
})

setTimeout(() => {
  try { child.stdin.write('stop\n') } catch { /* gone */ }
  setTimeout(() => {
    console.log(`packets=${packets} bytes=${bytes} nonSilentPackets=${nonSilent}`)
    if (packets > 50 && nonSilent > packets * 0.5) { console.log('PASS'); process.exit(0) }
    console.error('FAIL not enough non-silent PCM')
    process.exit(1)
  }, 500)
}, 3000)
