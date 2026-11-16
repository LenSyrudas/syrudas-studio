import type { EncoderSettings } from '../types/studio'

export interface ProgramRecorder {
  recorder: MediaRecorder
  stop: () => Promise<void>
}

export function createProgramRecorder(
  canvas: HTMLCanvasElement,
  settings: Pick<EncoderSettings, 'resolution' | 'fps' | 'bitrate' | 'audioBitrate'>,
  audioStream: MediaStream | null,
  onChunk: (blob: Blob) => void,
  onError: (message: string) => void,
): ProgramRecorder {
  const [width, height] = settings.resolution.split('x').map(Number)
  canvas.width = width
  canvas.height = height
  const stream = canvas.captureStream(settings.fps)
  audioStream?.getAudioTracks().forEach((track) => stream.addTrack(track))
  const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find((type) => MediaRecorder.isTypeSupported(type)) ?? ''
  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: Math.min(100_000_000, Math.max(24_000_000, settings.bitrate * 1_500_000)),
    audioBitsPerSecond: settings.audioBitrate * 1000,
  })
  recorder.ondataavailable = (event) => { if (event.data.size) onChunk(event.data) }
  recorder.onerror = () => onError('The browser capture encoder stopped unexpectedly')
  let stopping: Promise<void> | null = null
  return {
    recorder,
    stop: () => {
      if (stopping) return stopping
      stopping = new Promise<void>((resolve) => {
        if (recorder.state === 'inactive') { resolve(); return }
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(timeout)
          stream.getVideoTracks().forEach((track) => track.stop())
          resolve()
        }
        const timeout = window.setTimeout(finish, 5000)
        recorder.addEventListener('stop', finish, { once: true })
        recorder.addEventListener('error', finish, { once: true })
        try { recorder.stop() } catch { finish() }
      })
      return stopping
    },
  }
}
