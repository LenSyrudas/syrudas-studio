// Lists what desktopCapturer sees while the gamecap test app runs fullscreen.
// Usage: electron list-fs-windows.mjs "--exclusive" [withThumbs]
import { app, desktopCapturer } from 'electron'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'

const mode = process.argv[2] || '--exclusive'
const withThumbs = process.argv[3] === 'withThumbs'
const APP = 'D:/projects/app/native/gamecap/bin/gamecap-test-app.exe'

setTimeout(() => { console.log('HARD TIMEOUT — hung'); process.exit(3) }, 15000).unref()

console.log('stage: whenReady')
await app.whenReady()
console.log('stage: spawning test app', mode)
const game = spawn(APP, [mode], { stdio: 'ignore' })
await delay(3000)
console.log('stage: getSources start, thumbs=', withThumbs)
const t0 = Date.now()
const sources = await desktopCapturer.getSources({
  types: ['window'],
  thumbnailSize: withThumbs ? { width: 160, height: 90 } : { width: 0, height: 0 },
})
console.log(`stage: getSources returned in ${Date.now() - t0} ms`)
const names = sources.map((s) => s.name)
console.log(`mode=${mode} windows=${names.length}`)
console.log('test-app listed:', names.some((n) => /GameCap Test/i.test(n)))
console.log(names.filter((n) => /game|test|pattern/i.test(n)).join('\n'))
game.kill()
process.exit(0)
