import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import type { Destination, EncoderSettings } from '../types/studio'
import type { NativeDestination, NativeStatus } from '../types/native'
import { finishNativeCapture } from '../lib/nativeShutdown'
import { getPlatformProfile } from '../platformProfiles'
import type { VerticalResolution } from './useVerticalStudio'

const initialStatus: NativeStatus = { state: 'idle', message: 'Vertical encoder available' }

/** Independent encoder settings for the vertical canvas. */
export interface VerticalEncoderConfig {
  videoEncoder: EncoderSettings['videoEncoder']
  qualityPreset: EncoderSettings['qualityPreset']
}

/**
 * Independent hardware encode of the portrait canvas — the Aitum Vertical
 * counterpart to the main multistream. Uses its own FFmpeg session in the
 * native process (syrudas:vertical-*) so the main program output is untouched.
 */
export function useVerticalStreaming(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  resolution: VerticalResolution,
  fps: 30 | 60,
  getProgramAudioStream: () => MediaStream | null,
  encoderConfig: VerticalEncoderConfig = { videoEncoder: 'auto', qualityPreset: 'balanced' },
) {
  const [status, setStatus] = useState<NativeStatus>(initialStatus)
  const recorderRef = useRef<MediaRecorder | null>(null)
  const startingRef = useRef(false)
  const streamRef = useRef<MediaStream | null>(null)
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  const previousHealthRef = useRef<Record<string, string>>({})

  useEffect(() => {
    if (!window.syrudasNative) return
    return window.syrudasNative.onVerticalStatus((next) => {
      setStatus(next)
      for (const health of next.destinationHealth ?? []) {
        const previous = previousHealthRef.current[health.id]
        if (previous === 'live' && health.state === 'reconnecting') toast.warning(`Vertical: ${health.name} disconnected. Reconnecting…`)
        if (previous === 'live' && health.state === 'offline') toast.error(`Vertical: ${health.name} went offline`)
        if ((previous === 'reconnecting' || previous === 'offline') && health.state === 'live') toast.success(`Vertical: ${health.name} reconnected`)
        previousHealthRef.current[health.id] = health.state
      }
      if (next.state === 'stopped' || next.state === 'idle') previousHealthRef.current = {}
      if (next.state === 'error' && next.message) toast.error(`Vertical: ${next.message}`, { duration: 8000 })
    })
  }, [])

  const stopVertical = useCallback(async () => {
    if (!window.syrudasNative) return false
    setStatus({ state: 'stopping', message: 'Finishing the vertical stream' })
    const recorder = recorderRef.current
    recorderRef.current = null
    if (recorder && recorder.state !== 'inactive') {
      await new Promise<void>((resolve) => {
        let settled = false
        const finish = () => {
          if (settled) return
          settled = true
          clearTimeout(timeout)
          recorder.stream.getVideoTracks().forEach((track) => track.stop())
          resolve()
        }
        const timeout = window.setTimeout(finish, 5000)
        recorder.addEventListener('stop', finish, { once: true })
        recorder.addEventListener('error', finish, { once: true })
        try { recorder.stop() } catch { finish() }
      })
    }
    const result = await finishNativeCapture(queueRef.current, () => window.syrudasNative!.stopVertical())
      .catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : 'The vertical stream could not be stopped cleanly' }))
    streamRef.current?.getVideoTracks().forEach((track) => track.stop())
    streamRef.current = null
    previousHealthRef.current = {}
    if (!result.ok) {
      setStatus({ state: 'error', message: result.error })
      return false
    }
    setStatus({ state: 'stopped', message: 'Vertical stream ended' })
    return true
  }, [])

  const launchVertical = useCallback(async (destinations: Destination[], keys: Record<string, string>, bitrate: number, autoReconnect: boolean) => {
    const canvas = canvasRef.current
    if (!window.syrudasNative || !canvas) {
      toast.error('Open Syrudas for Windows to stream the vertical canvas')
      return false
    }
    if (recorderRef.current) {
      toast.info('The vertical stream is already running')
      return false
    }
    const nativeDestinations: NativeDestination[] = destinations.map((destination) => ({
      id: destination.id,
      name: destination.name,
      serverUrl: destination.serverUrl,
      streamKey: keys[destination.id] ?? '',
    }))
    // One shared vertical session feeds every vertical destination, so clamp to
    // the strictest enabled platform's limits (portrait resolution is kept —
    // vertical platforms accept 9:16; only rate/fps/audio need conforming).
    const profiles = destinations.map((destination) => getPlatformProfile(destination)).filter((profile) => profile !== undefined)
    const targetBitrate = profiles.length ? Math.min(bitrate, ...profiles.map((profile) => profile.settings.bitrate)) : bitrate
    const targetFps = (profiles.length ? Math.min(fps, ...profiles.map((profile) => profile.settings.fps)) : fps) as 30 | 60
    const targetAudio = profiles.length ? Math.min(160, ...profiles.map((profile) => profile.settings.audioBitrate)) : 160
    if (targetBitrate !== bitrate || targetFps !== fps) {
      const names = profiles.map((profile) => profile.name.split(' · ')[0]).join(' + ')
      toast.info(`Vertical auto-adjusted for ${names}: ${targetBitrate} Mbps · ${targetFps} fps`)
    }
    setStatus({ state: 'starting', message: 'Negotiating with the vertical encoder' })
    const started = await window.syrudasNative.startVertical({
      resolution,
      fps: targetFps,
      bitrate: targetBitrate,
      audioBitrate: targetAudio,
      hasAudio: Boolean(getProgramAudioStream()?.getAudioTracks().length),
      autoReconnect,
      videoEncoder: encoderConfig.videoEncoder,
      qualityPreset: encoderConfig.qualityPreset,
      rateControl: 'CBR',
      keyframeInterval: 2,
      destinations: nativeDestinations,
    })
    if (!started.ok) {
      setStatus({ state: 'error', message: started.error })
      toast.error(started.error)
      return false
    }
    try {
      const [width, height] = resolution.split('x').map(Number)
      canvas.width = width
      canvas.height = height
      const stream = canvas.captureStream(targetFps)
      const audioStream = getProgramAudioStream()
      audioStream?.getAudioTracks().forEach((track) => stream.addTrack(track))
      const mimeCandidates = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
      const mimeType = mimeCandidates.find((type) => MediaRecorder.isTypeSupported(type)) ?? ''
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? { mimeType } : {}),
        videoBitsPerSecond: Math.min(60_000_000, Math.max(12_000_000, targetBitrate * 1_500_000)),
        audioBitsPerSecond: targetAudio * 1000,
      })
      streamRef.current = stream
      recorderRef.current = recorder
      queueRef.current = Promise.resolve()
      recorder.ondataavailable = (event) => {
        if (!event.data.size || !window.syrudasNative) return
        queueRef.current = queueRef.current.then(async () => {
          const buffer = await event.data.arrayBuffer()
          const result = await window.syrudasNative!.sendVerticalChunk(buffer)
          if (!result.ok) throw new Error(result.error)
        }).catch((error) => {
          setStatus({ state: 'error', message: error instanceof Error ? error.message : 'Vertical frame delivery failed' })
          if (recorderRef.current?.state === 'recording') recorderRef.current.stop()
        })
      }
      recorder.onerror = () => {
        setStatus({ state: 'error', message: 'The vertical capture encoder stopped unexpectedly' })
        void window.syrudasNative?.stopVertical()
      }
      recorder.start(500)
      toast.success(`Vertical encoder live for ${destinations.length} destination${destinations.length === 1 ? '' : 's'}`)
      return true
    } catch (error) {
      await window.syrudasNative.stopVertical()
      setStatus({ state: 'error', message: error instanceof Error ? error.message : 'Vertical capture could not start' })
      toast.error(error instanceof Error ? error.message : 'Vertical capture could not start')
      return false
    }
  }, [canvasRef, encoderConfig, fps, getProgramAudioStream, resolution])

  // startingRef is set synchronously at entry — recorderRef registers only
  // after the native start() awaits, and a second click in that window would
  // spawn a duplicate native start and corrupt the session status.
  const startVertical = useCallback(async (destinations: Destination[], keys: Record<string, string>, bitrate: number, autoReconnect: boolean) => {
    if (startingRef.current || recorderRef.current) {
      toast.info('The vertical stream is already running')
      return false
    }
    startingRef.current = true
    try {
      return await launchVertical(destinations, keys, bitrate, autoReconnect)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The vertical stream could not start'
      setStatus({ state: 'error', message })
      toast.error(message)
      return false
    } finally {
      startingRef.current = false
    }
  }, [launchVertical])

  const reconnectVerticalDestination = useCallback(async (id: string) => {
    if (!window.syrudasNative) return false
    const result = await window.syrudasNative.reconnectVerticalDestination(id)
    if (!result.ok) {
      toast.error(result.error)
      return false
    }
    toast.info('Reconnecting vertical destination now')
    return true
  }, [])

  useEffect(() => () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') recorderRef.current.stop()
    streamRef.current?.getVideoTracks().forEach((track) => track.stop())
    void window.syrudasNative?.stopVertical()
  }, [])

  return {
    verticalStatus: status,
    verticalLive: status.state === 'live',
    verticalBusy: status.state === 'starting' || status.state === 'stopping',
    startVertical,
    stopVertical,
    reconnectVerticalDestination,
  }
}
