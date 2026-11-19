// End-to-end test of the GameCaptureManager (the exact module the Electron
// main process uses): successful hook, substring title matching, and the
// classified error path for blocklisted exes (anti-cheat message).
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { setTimeout as delay } from 'node:timers/promises'
import { GameCaptureManager } from './gamecap.mjs'

const APP = 'D:/projects/app/native/gamecap/bin/gamecap-test-app.exe'
const FAKE_CHROME = 'D:/projects/app/native/gamecap/bin/chrome.exe'

let failures = 0
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`)
  if (!ok) failures++
}

const statuses = []
let frameCount = 0
const manager = new GameCaptureManager(
  () => { frameCount++ },
  (status) => { statuses.push(status); console.log('[status]', JSON.stringify(status).slice(0, 160)) },
)

async function waitFor(pred, timeoutMs, what) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (pred()) return true
    await delay(200)
  }
  console.log(`[timeout] waiting for ${what}`)
  return false
}

// --- Test A: exact title hooks and delivers frames -------------------------
let app = spawn(APP, [], { stdio: 'ignore' })
await delay(2000)
let r = manager.start({ id: 'e2e-a', title: 'GameCap Test Pattern' })
check('A: start accepted', r.ok)
const hooked = await waitFor(() => statuses.some((s) => s.id === 'e2e-a' && s.state === 'hooked'), 15000, 'hooked')
check('A: hooked', hooked)
await delay(2000)
check('A: frames flowing', frameCount > 10, `${frameCount} frames`)
manager.stop('e2e-a')

// --- Test B: substring title matches ---------------------------------------
statuses.length = 0
r = manager.start({ id: 'e2e-b', title: 'Test Pattern' })
check('B: start accepted', r.ok)
const hookedSub = await waitFor(() => statuses.some((s) => s.id === 'e2e-b' && s.state === 'hooked'), 15000, 'hooked (substring)')
check('B: substring title hooked', hookedSub)
manager.stop('e2e-b')
app.kill()
await delay(1000)

// --- Test C: blocklisted exe surfaces the anti-cheat error -----------------
fs.copyFileSync(APP, FAKE_CHROME)
app = spawn(FAKE_CHROME, [], { stdio: 'ignore' })
await delay(2000)
statuses.length = 0
r = manager.start({ id: 'e2e-c', title: 'GameCap Test Pattern' })
check('C: start accepted', r.ok)
const blocked = await waitFor(() => statuses.some((s) => s.id === 'e2e-c' && s.state === 'error'), 15000, 'classified error')
const err = statuses.find((s) => s.id === 'e2e-c' && s.state === 'error')
check('C: error state emitted', blocked)
check('C: anti-cheat message', !!err && /blocks capture hooks \(anti-cheat\)/.test(err.message ?? ''), err?.message)
await new Promise((resolve) => { app.once('exit', resolve); app.kill(); setTimeout(resolve, 5000) })
for (let i = 0; i < 20; i++) {
  try { fs.unlinkSync(FAKE_CHROME); break } catch { await delay(500) }
}

manager.dispose()
await delay(500)
console.log(failures === 0 ? 'ALL PASS' : `${failures} FAILURES`)
process.exit(failures === 0 ? 0 : 1)
