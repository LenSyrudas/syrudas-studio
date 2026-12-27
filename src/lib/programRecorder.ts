import type { EncoderSettings } from '../types/studio'
import { mirrorCanvas, type CanvasMirror } from './canvasMirror.ts'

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
  // Capture a resized mirror instead of mutating the shared program canvas —
  // it may already be feeding a live stream at a different resolution.
  const mirror: CanvasMirror = width === canvas.width && height === canvas.height
    ? { canvas, stop: () => {} }
    : mirrorCanvas(canvas, width, height)
  const stream = mirror.canvas.captureStream(settings.fps)
  audioStream?.getAudioTracks().forEach((track) => stream.addTrack(track))
  // Recording/replay intermediates use VP8 first: it is substantially cheaper
  // on the CPU than VP9, which otherwise competes with the running game for
  // cores (visible as frame hitching). The native output still goes through
  // the GPU encoder, so final quality is unaffected. Streaming keeps its own
  // encoder path untouched.
  const mimeType = ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
    .find((type) => MediaRecorder.isTypeSupported(type)) ?? ''
  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    // Intermediate bitrate follows the recording settings (previous floor of
    // 24 Mbps was pure extra VP9 CPU for little visible gain before NVENC).
    videoBitsPerSecond: Math.min(60_000_000, Math.max(12_000_000, settings.bitrate * 1_000_000)),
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
          mirror.stop()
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
