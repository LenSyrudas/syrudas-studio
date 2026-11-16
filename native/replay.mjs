import { spawn } from 'node:child_process'
import { copyFile, mkdtemp, rm, stat, writeFile } from 'node:fs/promises'
import path from 'node:path'
import ffmpegStatic from 'ffmpeg-static'

function runFfmpeg(executable, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    const timeout = setTimeout(() => {
      child.kill('SIGTERM')
      reject(new Error('Replay finalization timed out'))
    }, 60_000)
    child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-6000) })
    child.once('error', (error) => { clearTimeout(timeout); reject(error) })
    child.once('exit', (code) => {
      clearTimeout(timeout)
      if (code === 0) resolve()
      else reject(new Error(stderr.trim().split('\n').slice(-3).join(' ') || `Replay encoder exited with code ${code}`))
    })
  })
}

export async function saveWebmReplay({ data, destination, durationSeconds, tempRoot }) {
  const executable = ffmpegStatic?.replace('app.asar', 'app.asar.unpacked')
  if (!executable) throw new Error('The bundled FFmpeg binary is unavailable')
  const duration = Math.max(5, Math.min(300, Math.round(Number(durationSeconds) || 30)))
  const temporary = await mkdtemp(path.join(tempRoot, 'emit-replay-'))
  try {
    const raw = path.join(temporary, 'buffer.webm')
    const normalized = path.join(temporary, 'normalized.webm')
    const trimmed = path.join(temporary, 'trimmed.webm')
    await writeFile(raw, data)
    // The rolling buffer retains WebM initialization plus recent GOPs. Remuxing
    // first establishes a duration; the second pass seeks to a keyframe near the
    // requested trailing interval instead of returning undecodable P-frames.
    await runFfmpeg(executable, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-i', raw, '-c', 'copy', '-y', normalized])
    await runFfmpeg(executable, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-sseof', String(-duration), '-i', normalized, '-c', 'copy', '-y', trimmed])
    if ((await stat(trimmed)).size === 0) throw new Error('The replay buffer did not contain a decodable keyframe')
    await copyFile(trimmed, destination)
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}
