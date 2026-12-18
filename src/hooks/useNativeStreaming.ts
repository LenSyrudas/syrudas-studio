import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import type { Destination, EncoderSettings } from '../types/studio'
import type { NativeDestination, NativeInfo, NativeStatus } from '../types/native'
import { aggregateSessionStatuses, describeGroup, groupDestinationsByEncoder, MAX_ENCODER_GROUPS, type AudioMixConfig } from '../encoderGroups'
import { finishNativeCapture } from '../lib/nativeShutdown'
import { useRecoveryHistory } from './useRecoveryHistory'

interface SessionRuntime {
  recorder: MediaRecorder | null
  /** Second audio-only recorder feeding the session's VOD/clean track (pipe:3). */
  vodRecorder: MediaRecorder | null
  queue: Promise<void>
  vodQueue: Promise<void>
}

/** Graceful MediaRecorder stop with a 5s deadline. Does NOT stop the shared capture tracks — the stream is shared across encode sessions. */
const stopRecorder = (recorder: MediaRecorder) => new Promise<void>((resolve) => {
  let settled = false
  const finish = () => {
    if (settled) return
    settled = true
    clearTimeout(timeout)
    resolve()
  }
  const timeout = window.setTimeout(finish, 5000)
  recorder.addEventListener('stop', finish, { once: true })
  recorder.addEventListener('error', finish, { once: true })
  try { recorder.stop() } catch { finish() }
})

export function useNativeStreaming(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  encoder: EncoderSettings,
  getProgramAudioStream: () => MediaStream | null,
  resolveAudioMix?: (mix: AudioMixConfig, key?: string) => MediaStream | null,
  getVodAudioStream?: () => MediaStream | null,
  vodActive?: boolean,
) {
  const [nativeInfo, setNativeInfo] = useState<NativeInfo | null>(null)
  // Per-session statuses from the native encoder pool; aggregated for the UI.
  const [statusBySession, setStatusBySession] = useState<Record<string, NativeStatus>>({})
  const statusRef = useRef(statusBySession)
  useEffect(() => { statusRef.current = statusBySession }, [statusBySession])
  const { sessions, activeId, beginSession, recordHealth, endSession, clearHistory } = useRecoveryHistory()
  const runtimesRef = useRef(new Map<string, SessionRuntime>())
  const startingRef = useRef(false)
  // destinationId -> running mixer-bus key, so live mix edits retune the bus
  // the encode session is actually listening to (see resolveAudioMix).
  const mixKeysRef = useRef<Record<string, string>>({})
  const streamRef = useRef<MediaStream | null>(null)
  const previousErrorRef = useRef('')
  const previousHealthRef = useRef<Record<string, string>>({})

  const nativeStatus = aggregateSessionStatuses(statusBySession)

  const patchSessionStatus = useCallback((session: string, patch: Partial<NativeStatus> & { state: NativeStatus['state'] }) => {
    setStatusBySession((current) => ({ ...current, [session]: { ...current[session], ...patch } }))
  }, [])

  useEffect(() => {
    if (!window.syrudasNative) return
    void window.syrudasNative.getInfo().then(setNativeInfo).catch(() => setNativeInfo(null))
    return window.syrudasNative.onStatus((status) => {
      const session = status.session ?? 'main'
      setStatusBySession((current) => ({ ...current, [session]: status }))
      recordHealth(status.destinationHealth)
      for (const health of status.destinationHealth ?? []) {
        const previous = previousHealthRef.current[health.id]
        if (previous === 'live' && health.state === 'reconnecting') toast.warning(`${health.name} disconnected. Reconnecting…`)
        if (previous === 'live' && health.state === 'offline') toast.error(`${health.name} disconnected. Automatic reconnect is disabled.`)
        if ((previous === 'reconnecting' || previous === 'offline') && health.state === 'live') toast.success(`${health.name} reconnected`)
        previousHealthRef.current[health.id] = health.state
      }
      if (status.state === 'stopped' || status.state === 'idle') {
        const othersActive = Object.entries(statusRef.current).some(([id, other]) => id !== session && (other.state === 'live' || other.state === 'starting'))
        if (!othersActive) {
          previousHealthRef.current = {}
          if (status.state === 'stopped') endSession()
        }
      }
      if (status.state === 'error' && status.message && status.message !== previousErrorRef.current) {
        previousErrorRef.current = status.message
        endSession()
        toast.error(status.message, { duration: 8000 })
      }
      if (status.state !== 'error') previousErrorRef.current = ''
    })
  }, [endSession, recordHealth])

  const stopNative = useCallback(async () => {
    if (!window.syrudasNative) return false
    const runtimes = [...runtimesRef.current.entries()]
    const sessionIds = runtimes.map(([id]) => id)
    setStatusBySession((current) => Object.fromEntries(Object.entries(current).map(([id, status]) => [id, { ...status, state: 'stopping' as const, message: 'Finishing the native stream' }])))
    for (const [, runtime] of runtimes) {
      if (runtime.recorder && runtime.recorder.state !== 'inactive') await stopRecorder(runtime.recorder)
      if (runtime.vodRecorder && runtime.vodRecorder.state !== 'inactive') await stopRecorder(runtime.vodRecorder)
    }
    const combinedQueue = Promise.all(runtimes.map(([, runtime]) => runtime.queue).concat(runtimes.map(([, runtime]) => runtime.vodQueue)))
    const result = await finishNativeCapture(combinedQueue, async () => {
      const results = await Promise.all(sessionIds.map((id) => window.syrudasNative!.stop(id)))
      const failed = results.find((entry) => !entry.ok)
      return failed ?? { ok: true }
    }).catch((error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : 'The stream could not be stopped cleanly' }))
    runtimesRef.current.clear()
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
    previousHealthRef.current = {}
    endSession()
    if (!result.ok) {
      patchSessionStatus(sessionIds[0] ?? 'main', { state: 'error', message: result.error })
      return false
    }
    // Sessions the native side never knew (or replaced across runs) get no
    // stop event — mark everything stopped or one stale 'stopping' entry would
    // wedge the UI in a busy state forever.
    setStatusBySession((current) => Object.fromEntries(
      Object.entries(current).map(([id, status]) => [id, { ...status, state: 'stopped' as const, message: 'The native stream stopped' }]),
    ))
    mixKeysRef.current = {}
    return true
  }, [endSession, patchSessionStatus])

  const launchNative = useCallback(async (destinations: Destination[], keys: Record<string, string>, autoReconnect: boolean) => {
    const canvas = canvasRef.current
    if (!window.syrudasNative || !canvas) {
      toast.error('Open Syrudas for Windows to use native multistreaming')
      return false
    }
    if (runtimesRef.current.size) {
      toast.info('The native stream is already running')
      return false
    }
    // 'auto' stream codec follows each platform's preference order, but a codec
    // is only chosen when the GPU encoder running the session probed capable.
    const encoderId = encoder.videoEncoder === 'auto' || !encoder.videoEncoder ? nativeInfo?.recommended : encoder.videoEncoder
    const selectedCapability = nativeInfo?.encoders.find((item) => item.id === encoderId)
    const codecCapabilities = { hevc: Boolean(selectedCapability?.hevc), av1: Boolean(selectedCapability?.av1) }
    const groups = groupDestinationsByEncoder(destinations, encoder, codecCapabilities)
    if (!groups.length) {
      toast.error('Enable at least one destination')
      return false
    }
    if (groups.length > MAX_ENCODER_GROUPS) {
      toast.error(`These destinations need ${groups.length} different encodes — at most ${MAX_ENCODER_GROUPS} parallel sessions are supported. Match encoder settings on more destinations.`)
      return false
    }

    const nativeDestinations: NativeDestination[] = destinations.map((destination) => ({
      id: destination.id,
      name: destination.name,
      serverUrl: destination.serverUrl,
      streamKey: keys[destination.id] ?? '',
    }))
    beginSession(nativeDestinations)
    previousHealthRef.current = {}
    // Stale entries from a previous run poison the aggregation (an old 'error'
    // outweighs the new 'live' state and hides the Stop control) — new run,
    // clean slate.
    setStatusBySession({})
    mixKeysRef.current = {}

    // Roll back partially started sessions on any failure.
    const rollback = async (message: string) => {
      const startedIds = [...runtimesRef.current.keys()]
      for (const id of startedIds) {
        const runtime = runtimesRef.current.get(id)
        if (runtime?.recorder && runtime.recorder.state !== 'inactive') await stopRecorder(runtime.recorder)
        if (runtime?.vodRecorder && runtime.vodRecorder.state !== 'inactive') await stopRecorder(runtime.vodRecorder)
        runtimesRef.current.delete(id)
      }
      await Promise.all(startedIds.map((id) => window.syrudasNative!.stop(id)))
      streamRef.current?.getTracks().forEach((track) => track.stop())
      streamRef.current = null
      endSession()
      patchSessionStatus(groups[0].id, { state: 'error', message })
      toast.error(message)
      return false
    }

    // One shared canvas capture at the master resolution; each session's FFmpeg
    // scales and rate-shapes to its own target, so per-platform encodes do not
    // need separate canvases. Audio differs per group: custom-mix destinations
    // get their own mixer bus, everyone else shares the program mix. Mixer-owned
    // audio tracks are never stopped — only the canvas video track is.
    try {
      const [width, height] = encoder.resolution.split('x').map(Number)
      canvas.width = width
      canvas.height = height
      const canvasStream = canvas.captureStream(encoder.fps)
      streamRef.current = canvasStream
      const videoTracks = canvasStream.getVideoTracks()
      const programAudio = getProgramAudioStream()
      const mimeType = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((type) => MediaRecorder.isTypeSupported(type)) ?? ''
      const vodMimeType = ['audio/webm;codecs=opus', 'audio/webm'].find((type) => MediaRecorder.isTypeSupported(type)) ?? ''

      for (const group of groups) {
        patchSessionStatus(group.id, { state: 'starting', message: `Negotiating ${describeGroup(group)}` })
        // Bus identity comes from the group's destinations, not the config
        // hash: a config-derived id minted a whole new AudioNode bus per edit
        // (leaking nodes) and left the running encode on the stale bus (so
        // live mix edits were never heard). Stable keys make setCustomMix
        // retune the bus the encoder is actually listening to.
        const mixKey = `grp-${group.destinations.map((destination) => destination.id).sort().join('-')}`
        const groupAudio = group.audioMix && resolveAudioMix ? resolveAudioMix(group.audioMix, mixKey) : programAudio
        if (group.audioMix) {
          const keys = { ...mixKeysRef.current }
          for (const destination of group.destinations) keys[destination.id] = mixKey
          mixKeysRef.current = keys
        }
        const audioTracks = groupAudio?.getAudioTracks() ?? []
        const groupStream = new MediaStream([...videoTracks, ...audioTracks])
        // Second audio track: the clean VOD feed, published to Twitch as an
        // Enhanced-RTMP multitrack stream. Enhanced Broadcasting sessions cannot
        // carry it; recordings get it through the same session flag.
        const vodTracks = vodActive && getVodAudioStream && !group.multitrack ? getVodAudioStream()?.getAudioTracks() ?? [] : []
        const sessionVod = vodTracks.length > 0 && audioTracks.length > 0
        const started = await window.syrudasNative.start({
          resolution: group.settings.resolution,
          fps: group.settings.fps,
          bitrate: group.settings.bitrate,
          audioBitrate: group.settings.audioBitrate,
          hasAudio: audioTracks.length > 0,
          autoReconnect,
          videoEncoder: group.settings.videoEncoder ?? 'auto',
          qualityPreset: group.settings.qualityPreset ?? 'quality',
          rateControl: group.settings.rateControl,
          keyframeInterval: group.settings.keyframeInterval,
          streamCodec: group.settings.streamCodec === 'HEVC' ? 'hevc' : group.settings.streamCodec === 'AV1' ? 'av1' : 'h264',
          nvencPreset: group.settings.nvencPreset,
          tuning: group.settings.tuning,
          multipass: group.settings.multipass,
          bFrames: group.settings.bFrames,
          profile: group.settings.profile,
          session: group.id,
          vodTrack: sessionVod,
          ...(group.multitrack ? { multitrack: { tracks: group.multitrack } } : {}),
          destinations: group.destinations.map((destination) => ({
            id: destination.id,
            name: destination.name,
            serverUrl: destination.serverUrl,
            streamKey: keys[destination.id] ?? '',
            vodTrack: sessionVod && /twitch\.tv/i.test(destination.serverUrl),
          })),
        })
        if (!started.ok) return rollback(started.error ?? 'The native encoder could not start')

        try {
          const recorder = new MediaRecorder(groupStream, {
            ...(mimeType ? { mimeType } : {}),
            videoBitsPerSecond: Math.min(100_000_000, Math.max(24_000_000, group.settings.bitrate * 1_500_000)),
            audioBitsPerSecond: group.settings.audioBitrate * 1000,
          })
          const runtime: SessionRuntime = { recorder, vodRecorder: null, queue: Promise.resolve(), vodQueue: Promise.resolve() }
          recorder.ondataavailable = (event) => {
            if (!event.data.size || !window.syrudasNative) return
            runtime.queue = runtime.queue.then(async () => {
              const buffer = await event.data.arrayBuffer()
              const result = await window.syrudasNative!.sendChunk(buffer, group.id)
              if (!result.ok) throw new Error(result.error)
            }).catch((error: unknown) => {
              patchSessionStatus(group.id, { state: 'error', message: error instanceof Error ? error.message : 'Frame delivery failed' })
              if (runtime.recorder?.state === 'recording') runtime.recorder.stop()
              // Close the native session too — a stopped recorder feeding a live
              // encoder leaves an unstoppable zombie stream.
              void window.syrudasNative?.stop(group.id)
            })
          }
          recorder.onerror = () => {
            patchSessionStatus(group.id, { state: 'error', message: 'The browser capture encoder stopped unexpectedly' })
            void window.syrudasNative?.stop(group.id)
          }
          if (sessionVod) {
            const vodRecorder = new MediaRecorder(new MediaStream(vodTracks), {
              ...(vodMimeType ? { mimeType: vodMimeType } : {}),
              audioBitsPerSecond: group.settings.audioBitrate * 1000,
            })
            vodRecorder.ondataavailable = (event) => {
              if (!event.data.size || !window.syrudasNative) return
              runtime.vodQueue = runtime.vodQueue.then(async () => {
                const buffer = await event.data.arrayBuffer()
                const result = await window.syrudasNative!.sendVodChunk(buffer, group.id)
                if (!result.ok) throw new Error(result.error)
              }).catch((error: unknown) => {
                patchSessionStatus(group.id, { state: 'error', message: error instanceof Error ? error.message : 'VOD audio delivery failed' })
                if (runtime.vodRecorder?.state === 'recording') runtime.vodRecorder.stop()
              })
            }
            runtime.vodRecorder = vodRecorder
          }
          runtimesRef.current.set(group.id, runtime)
          recorder.start(500)
          runtime.vodRecorder?.start(500)
        } catch (error) {
          await window.syrudasNative.stop(group.id)
          return rollback(error instanceof Error ? error.message : 'Native capture could not start')
        }
      }
      toast.success(groups.length === 1
        ? `Native encoder started for ${destinations.length} destination${destinations.length === 1 ? '' : 's'}`
        : `${groups.length} encode sessions live: ${groups.map(describeGroup).join('  ·  ')}`)
      return true
    } catch (error) {
      return rollback(error instanceof Error ? error.message : 'Native capture could not start')
    }
  }, [beginSession, canvasRef, encoder, endSession, getProgramAudioStream, resolveAudioMix, patchSessionStatus, nativeInfo, getVodAudioStream, vodActive])

  // startingRef flips synchronously at entry: runtimes register only after the
  // native start() awaits, and without this guard a second Go Live in that
  // window rolled back — tearing down the stream that had already come up.
  const startNative = useCallback(async (destinations: Destination[], keys: Record<string, string>, autoReconnect: boolean) => {
    if (startingRef.current || runtimesRef.current.size) {
      toast.info('The native stream is already running')
      return false
    }
    startingRef.current = true
    try {
      return await launchNative(destinations, keys, autoReconnect)
    } catch (error) {
      // Never reject: start/stop are invoked fire-and-forget from the UI.
      const message = error instanceof Error ? error.message : 'The native stream could not start'
      toast.error(message)
      return false
    } finally {
      startingRef.current = false
    }
  }, [launchNative])

  const reconnectDestination = useCallback(async (id: string) => {
    if (!window.syrudasNative) return false
    const owner = Object.entries(statusRef.current).find(([, status]) => status.destinationHealth?.some((health) => health.id === id))
    const result = await window.syrudasNative.reconnectDestination(id, owner?.[0])
    if (!result.ok) {
      toast.error(result.error)
      return false
    }
    toast.info('Reconnecting destination now')
    return true
  }, [])

  useEffect(() => () => {
    for (const [id, runtime] of runtimesRef.current) {
      if (runtime.recorder && runtime.recorder.state !== 'inactive') runtime.recorder.stop()
      if (runtime.vodRecorder && runtime.vodRecorder.state !== 'inactive') runtime.vodRecorder.stop()
      void window.syrudasNative?.stop(id)
    }
    runtimesRef.current.clear()
    streamRef.current?.getTracks().forEach((track) => track.stop())
    streamRef.current = null
  }, [])

  return {
    nativeAvailable: Boolean(window.syrudasNative),
    nativeInfo,
    nativeStatus,
    statusBySession,
    audioMixKeys: mixKeysRef.current,
    nativeLive: nativeStatus.state === 'live',
    nativeBusy: nativeStatus.state === 'starting' || nativeStatus.state === 'stopping',
    recoverySessions: sessions,
    activeRecoverySessionId: activeId,
    clearRecoveryHistory: clearHistory,
    startNative,
    stopNative,
    reconnectDestination,
  }
}
