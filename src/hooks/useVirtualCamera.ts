import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import { mirrorCanvas, type CanvasMirror } from '../lib/canvasMirror.ts'

export type VirtualCameraState = 'off' | 'starting' | 'live' | 'error'

/**
 * Pumps the program canvas into the Syrudas Virtual Camera device via the
 * syrudas-vcam helper. Frames go canvas.captureStream → VideoFrame → raw RGBA
 * (no conversion — copyTo() to NV12 is unsupported in Chromium) → IPC →
 * named pipe → libobs virtualcam_output.
 */
export function useVirtualCamera(canvasRef: RefObject<HTMLCanvasElement | null>) {
  const [state, setState] = useState<VirtualCameraState>('off')
  const [installed, setInstalled] = useState<boolean | null>(null)
  const pumping = useRef(false)
  const stopRequested = useRef(false)
  const mirrorRef = useRef<CanvasMirror | null>(null)

  useEffect(() => {
    const bridge = window.syrudasNative
    if (!bridge?.virtualCameraInstalled) return
    void bridge.virtualCameraInstalled().then((result) => setInstalled(result.installed === true)).catch(() => setInstalled(false))
    const off = bridge.onVirtualCameraStatus?.((status) => {
      if (status.state === 'live') setState('live')
      else if (status.state === 'error') {
        setState('error')
        toast.error(status.message ?? 'Virtual camera failed')
      } else if (status.state === 'stopped') {
        setState('off')
      }
    })
    return () => off?.()
  }, [])

  const install = useCallback(async () => {
    const bridge = window.syrudasNative
    if (!bridge?.installVirtualCamera) return false
    toast.info('Approve the Windows UAC prompt to install the virtual camera device')
    const result = await bridge.installVirtualCamera()
    if (result.ok) {
      setInstalled(true)
      toast.success('Virtual camera device installed')
      return true
    }
    toast.error(result.error ?? 'Virtual camera install failed')
    return false
  }, [])

  const pump = useCallback(async (canvas: HTMLCanvasElement) => {
    const track = canvas.captureStream(30).getVideoTracks()[0]
    if (!track) throw new Error('Canvas capture unavailable')
    // Not yet in TypeScript's DOM lib.
    const ProcessorCtor = (globalThis as { MediaStreamTrackProcessor?: new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> } }).MediaStreamTrackProcessor
    if (!ProcessorCtor) throw new Error('MediaStreamTrackProcessor unavailable')
    const processor = new ProcessorCtor({ track })
    const reader = processor.readable.getReader()
    const buf = new ArrayBuffer(canvas.width * canvas.height * 4)
    const supported = new Set(['RGBA', 'BGRA', 'BGRX', 'RGBX'])
    let failures = 0
    let toasted = false
    try {
      while (!stopRequested.current) {
        const { value: frame, done } = await reader.read()
        if (done || !frame) break
        try {
          const format = frame.format ?? ''
          if (!supported.has(format)) throw new Error(`unsupported frame format: ${format || 'unknown'}`)
          await frame.copyTo(buf)
          if (!stopRequested.current) {
            window.syrudasNative?.sendVirtualCameraFrame({ width: canvas.width, height: canvas.height, format, timestamp: frame.timestamp, data: buf.slice(0) })
          }
        } catch (err) {
          // A frame that fails to copy is skipped, but never silently — the
          // NV12-only failure mode was invisible for a whole session.
          failures++
          if (!toasted && failures >= 10) {
            toasted = true
            toast.error(`Virtual camera frames are not reaching the device: ${err instanceof Error ? err.message : String(err)}`)
          }
        }
        frame.close()
      }
    } finally {
      reader.releaseLock()
      track.stop()
    }
  }, [])

  const start = useCallback(async () => {
    const bridge = window.syrudasNative
    const canvas = canvasRef.current
    if (!bridge?.startVirtualCamera || !canvas) {
      toast.error('Virtual camera needs the Syrudas Windows app')
      return false
    }
    if (pumping.current) return true
    setState('starting')
    // Fixed 720p30 feed — universally accepted by Meet/Teams/Discord/Zoom.
    // Rendered from a resized mirror: never resize the shared program canvas
    // here, it may be feeding a live stream or recording at another size.
    const mirror = mirrorCanvas(canvas, 1280, 720)
    mirrorRef.current = mirror
    const result = await bridge.startVirtualCamera({ width: mirror.canvas.width, height: mirror.canvas.height, fps: 30 })
    if (!result.ok) {
      mirror.stop()
      mirrorRef.current = null
      setState('error')
      toast.error(result.error ?? 'Virtual camera could not start')
      return false
    }
    stopRequested.current = false
    pumping.current = true
    void pump(mirror.canvas).finally(() => { mirror.stop(); mirrorRef.current = null; pumping.current = false })
    return true
  }, [canvasRef, pump])

  const stop = useCallback(async () => {
    stopRequested.current = true
    mirrorRef.current?.stop()
    mirrorRef.current = null
    await window.syrudasNative?.stopVirtualCamera()
    setState('off')
  }, [])

  // The pump loop must not outlive the hook.
  useEffect(() => () => {
    stopRequested.current = true
    mirrorRef.current?.stop()
    mirrorRef.current = null
    void window.syrudasNative?.stopVirtualCamera()
  }, [])

  return { state, installed, install, start, stop }
}
