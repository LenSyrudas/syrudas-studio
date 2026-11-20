// Fetches the bundled FFmpeg (gyan.dev release-essentials, currently 9.1) into
// native/bin/ffmpeg.exe. The binary is gitignored (~100 MB); run this after a
// fresh clone and before packaging. Multitrack FLV (Twitch Enhanced
// Broadcasting + VOD audio track) needs FFmpeg 8.0+; ffmpeg-static's 6.1.1
// remains as the fallback in resolveFfmpegExecutable().
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
const root = fileURLToPath(new URL('..', import.meta.url))
const target = path.join(root, 'native', 'bin', 'ffmpeg.exe')
const zipUrl = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
const shaUrl = `${zipUrl}.sha256`

const download = async (url, destination) => {
  const response = await fetch(url, { redirect: 'follow' })
  if (!response.ok || !response.body) throw new Error(`Download failed: ${response.status} ${url}`)
  await pipeline(response.body, createWriteStream(destination))
}

if (existsSync(target)) {
  const { stdout } = await exec(target, ['-version']).catch(() => ({ stdout: '' }))
  const match = stdout.match(/ffmpeg version (\d+)\./)
  if (match && Number(match[1]) >= 8) {
    console.log(`native/bin/ffmpeg.exe already present (${match[0]}) — nothing to do`)
    process.exit(0)
  }
}

const tempZip = path.join(root, 'native', 'bin', '.ffmpeg-download.zip')
await mkdir(path.dirname(target), { recursive: true })
console.log('Downloading FFmpeg release essentials (~120 MB)…')
await download(zipUrl, tempZip)
const expected = (await (await fetch(shaUrl)).text()).trim().toLowerCase()
const actual = createHash('sha256').update(await readFile(tempZip)).digest('hex')
if (actual !== expected) {
  await rm(tempZip, { force: true })
  throw new Error(`Checksum mismatch: expected ${expected}, got ${actual}`)
}
console.log('Checksum verified; extracting ffmpeg.exe…')
// Python ships with the dev environment and has a reliable zipfile module.
await exec('python', ['-c', `
import zipfile, sys
z = zipfile.ZipFile(sys.argv[1])
name = next(n for n in z.namelist() if n.endswith('/bin/ffmpeg.exe'))
with z.open(name) as src, open(sys.argv[2], 'wb') as dst:
    while True:
        chunk = src.read(1 << 20)
        if not chunk: break
        dst.write(chunk)
`, tempZip, target])
await rm(tempZip, { force: true })
const { stdout } = await exec(target, ['-version'])
console.log(stdout.split('\n')[0])
const info = await stat(target)
await writeFile(path.join(root, 'native', 'bin', 'SOURCE.txt'), `${zipUrl}\nsha256: ${actual}\n${stdout.split('\n')[0]}\n`)
console.log(`Bundled FFmpeg ready at ${target} (${Math.round(info.size / 1024 / 1024)} MB)`)
