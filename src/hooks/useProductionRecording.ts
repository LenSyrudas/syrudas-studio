import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { toast } from 'sonner'
import type { EncoderSettings, Recording } from '../types/studio'
import type { NativeRecordingStatus, RecordingFormat, RecordingSettings } from '../types/native'
import { createProgramRecorder, type ProgramRecorder } from '../lib/programRecorder'
import { finishNativeCapture } from '../lib/nativeShutdown'
import { replayBytes, trimReplayBuffer, type ReplayChunk } from '../replayBuffer'
import { withHardwareEncoding } from '../hardwareEncoding'

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
const idleStatus: NativeRecordingStatus = { state: 'idle', bytes: 0, format: 'mkv' }

export function useProductionRecording(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  encoder: EncoderSettings,
  getProgramAudioStream: () => MediaStream | null,
  getVodAudioStream?: () => MediaStream | null,
  vodActive?: boolean,
) {
  const [settings, setSettings] = useState<RecordingSettings>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('emit-recording-settings') ?? 'null')
      if (saved) return withHardwareEncoding(saved)
    } catch { /* Use independent defaults when saved settings are invalid. */ }
    return withHardwareEncoding({ ...encoder, resolution: '1920x1080', bitrate: 24, codec: 'H.264', format: 'mkv' })
  })
  const [status, setStatus] = useState<NativeRecordingStatus>(idleStatus)
  const [recordingFolder, setRecordingFolder] = useState('')
  const [recordingElapsed, setRecordingElapsed] = useState(0)
  const [recordings, setRecordings] = useState<Recording[]>([])
  const [activeCodec, setActiveCodec] = useState('Ready')
  const [replayEnabled, setReplayEnabledState] = useState(false)
  const [replayDuration, setReplayDuration] = useState(30)
  const [replayBufferedSeconds, setReplayBufferedSeconds] = useState(0)
  const [replayBytesUsed, setReplayBytesUsed] = useState(0)
  const [replaySaving, setReplaySaving] = useState(false)
  const recorderRef = useRef<ProgramRecorder | null>(null)
  const vodRecorderRef = useRef<MediaRecorder | null>(null)
  const vodQueueRef = useRef<Promise<void>>(Promise.resolve())
  const recordingVodRef = useRef<MediaStream | null>(null)
  const replayRecorderRef = useRef<ProgramRecorder | null>(null)
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  const chunksRef = useRef<Blob[]>([])
  const replayChunksRef = useRef<ReplayChunk[]>([])
  const startRef = useRef(0)
  const replayStartRef = useRef(0)
  const replayDurationRef = useRef(replayDuration)
  const stoppingRef = useRef(false)
  const startingRef = useRef(false)
  const recording = status.state === 'starting' || status.state === 'live' || status.state === 'stopping'
  const busy = status.state === 'starting' || status.state === 'stopping'

  useEffect(() => { localStorage.setItem('emit-recording-settings', JSON.stringify(settings)) }, [settings])
  useEffect(() => { replayDurationRef.current = replayDuration }, [replayDuration])

  // One-click recording: the folder is a saved preference on the native side,
  // never a modal dialog in the way of the Record button (that dialog could
  // hide behind other windows and silently never resolve).
  useEffect(() => {
    if (!window.syrudasNative?.getRecordingFolder) return
    void window.syrudasNative.getRecordingFolder()
      .then((result) => { if (result.folder) setRecordingFolder(result.folder) })
      .catch(() => {})
  }, [])

  const chooseRecordingFolder = useCallback(async () => {
    if (!window.syrudasNative?.setRecordingFolder) return
    const result = await window.syrudasNative.setRecordingFolder()
    if (result.folder) setRecordingFolder(result.folder)
  }, [])

  const addFinishedRecording = useCallback((file: NativeRecordingStatus | import('../types/native').RecordingFile) => {
    if (!file.path || file.state === 'error') return
    const extension = file.format
    setRecordings((current) => [{
      id: uid(), name: file.path?.split(/[\\/]/).pop() ?? `Syrudas recording.${extension}`,
      path: file.path, size: file.bytes, duration: Math.max(1, Math.floor((Date.now() - startRef.current) / 1000)),
      createdAt: new Date().toISOString(), extension,
    }, ...current.filter((item) => item.path !== file.path)])
  }, [])

  useEffect(() => {
    if (!window.syrudasNative) return
    return window.syrudasNative.onRecordingStatus((next) => {
      setStatus(next)
      if (next.recording?.state === 'error' && next.recording.message) toast.error(next.recording.message, { duration: 8000 })
      if (next.recording?.finalized) addFinishedRecording(next.recording)
      if (next.state === 'live') setActiveCodec(next.encoderName ?? 'H.264 / AAC')
      if (next.state === 'error' && next.message) toast.error(next.message, { duration: 8000 })
    })
  }, [addFinishedRecording])

  useEffect(() => {
    if (!recording || status.state === 'stopped' || status.state === 'idle') return
    const timer = window.setInterval(() => setRecordingElapsed(Math.floor((Date.now() - startRef.current) / 1000)), 500)
    return () => window.clearInterval(timer)
  }, [recording, status.state])

  const stopRecording = useCallback(async () => {
    if (stoppingRef.current) return false
    stoppingRef.current = true
    try {
      setStatus((current) => ({ ...current, state: 'stopping', message: 'Finalizing recording' }))
      const type = recorderRef.current?.recorder.mimeType || 'video/webm'
      // Main video and VOD audio recorders stop in parallel — serializing them
      // used to add their flush latencies on top of native finalization.
      const recorderStopped = recorderRef.current?.stop() ?? Promise.resolve()
      recorderRef.current = null
      let vodStopped: Promise<void> | undefined
      if (vodRecorderRef.current && vodRecorderRef.current.state !== 'inactive') {
        vodStopped = new Promise<void>((resolve) => {
          const recorder = vodRecorderRef.current!
          const finish = () => resolve()
          const timeout = window.setTimeout(finish, 3000)
          recorder.addEventListener('stop', () => { clearTimeout(timeout); finish() }, { once: true })
          try { recorder.stop() } catch { clearTimeout(timeout); finish() }
        })
      }
      await Promise.all([recorderStopped, vodStopped])
      vodRecorderRef.current = null
      recordingVodRef.current = null
      if (window.syrudasNative) {
        // Absolute ceiling on the native stop: if finalization ever stalls,
        // the UI must recover — dead buttons forever was itself a bug.
        const TIMED_OUT = Symbol('recording-stop-timeout')
        const outcome = await Promise.race([
          finishNativeCapture(Promise.all([queueRef.current, vodQueueRef.current]), () => window.syrudasNative!.stopRecording()),
          new Promise<typeof TIMED_OUT>((resolve) => {
            const timer = window.setTimeout(() => resolve(TIMED_OUT), 35_000)
            void timer
          }),
        ])
        if (outcome === TIMED_OUT) {
          setStatus({ ...idleStatus, state: 'error', message: 'Stopping the recording took too long — the app is ready again. Check the recording folder before closing Syrudas.' })
          toast.error('Stopping the recording took too long — check the recording folder before closing Syrudas', { duration: 10000 })
          return false
        }
        const result = outcome
        if (result.recording) {
          setStatus({ ...result.recording, state: result.recording.state === 'connecting' ? 'starting' : result.recording.state, message: result.recording.state === 'error' ? result.error : result.recording.message })
          addFinishedRecording(result.recording)
        } else {
          setStatus(result.ok ? { ...idleStatus, state: 'stopped', message: 'Recording finalized' } : { ...idleStatus, state: 'error', message: result.error })
        }
        if (result.ok) toast.success('Recording finalized on disk')
        else toast.error(result.error)
        return result.ok
      }
      const blob = new Blob(chunksRef.current, { type })
      if (!blob.size) {
        setStatus({ ...idleStatus, state: 'error', message: 'The recording is empty' })
        toast.error('The recording is empty')
        return false
      }
      const url = URL.createObjectURL(blob)
      const extension = type.includes('mp4') ? 'mp4' : 'webm'
      setRecordings((current) => [{ id: uid(), name: `Syrudas recording ${new Date().toLocaleTimeString()}`, url, size: blob.size, duration: Math.max(1, Math.floor((Date.now() - startRef.current) / 1000)), createdAt: new Date().toISOString(), extension }, ...current])
      setStatus({ ...idleStatus, state: 'stopped', bytes: blob.size, format: extension === 'mp4' ? 'mp4' : 'mkv', message: 'Browser recording ready to download' })
      setActiveCodec('Ready')
      toast.success('Recording ready to download')
      return true
    } catch (error) {
      // Never let a teardown failure escape as an unhandled rejection — the
      // user must see it and the button must recover.
      const message = error instanceof Error ? error.message : 'The recording could not be stopped'
      setStatus({ ...idleStatus, state: 'error', message })
      toast.error(message)
      return false
    } finally {
      stoppingRef.current = false
    }
  }, [addFinishedRecording])

  const beginRecording = useCallback(async (): Promise<boolean> => {
    const canvas = canvasRef.current
    if (!canvas || recorderRef.current || stoppingRef.current) return false
    let token: string | undefined
    let format: RecordingFormat = settings.format
    if (window.syrudasNative) {
      const selected = await window.syrudasNative.chooseRecordingFile({ format, manual: false })
      if (!selected.ok || !selected.token) { if (!selected.canceled && selected.error) toast.error(selected.error); return false }
      token = selected.token
      format = selected.format ?? format
      setStatus({ state: 'starting', path: selected.path, format, bytes: 0 })
      // Local recording always stays H.264 — streamCodec is a streaming-only setting.
      const recordingSettings = { ...settings } as Omit<typeof settings, 'streamCodec'>
      delete (recordingSettings as typeof settings).streamCodec
      const started = await window.syrudasNative.startRecording({
        ...recordingSettings,
        format, recordingToken: token, autoReconnect: false,
        hasAudio: Boolean(getProgramAudioStream()?.getAudioTracks().length),
        // Second audio track: the clean VOD feed lands in the recording file.
        vodTrack: Boolean(vodActive && getVodAudioStream?.()?.getAudioTracks().length && getProgramAudioStream()?.getAudioTracks().length),
      })
      if (!started.ok) {
        setStatus({ ...idleStatus, state: 'error', message: started.error })
        toast.error(started.error)
        return false
      }
      recordingVodRef.current = vodActive && getVodAudioStream ? getVodAudioStream() : null
    } else if (typeof MediaRecorder === 'undefined') {
      toast.error('This browser does not support local recording')
      return false
    }
    try {
      chunksRef.current = []
      queueRef.current = Promise.resolve()
      startRef.current = Date.now()
      const program = createProgramRecorder(canvas, settings, getProgramAudioStream(), (blob) => {
        if (window.syrudasNative) {
          queueRef.current = queueRef.current.then(async () => {
            const result = await window.syrudasNative!.sendRecordingChunk(await blob.arrayBuffer())
            if (!result.ok) throw new Error(result.error)
          }).catch((error) => {
            setStatus((current) => ({ ...current, state: 'error', message: error instanceof Error ? error.message : 'Frame delivery failed' }))
            void recorderRef.current?.stop()
          })
        } else {
          chunksRef.current.push(blob)
        }
      }, (message) => {
        setStatus((current) => ({ ...current, state: 'error', message }))
        toast.error(message)
      })
      recorderRef.current = program
      program.recorder.start(500)
      // VOD track recorder: audio-only webm to the native session's pipe:3.
      const vodStream = window.syrudasNative ? recordingVodRef.current : null
      const vodTracks = vodStream?.getAudioTracks() ?? []
      if (vodTracks.length) {
        vodQueueRef.current = Promise.resolve()
        const vodMimeType = ['audio/webm;codecs=opus', 'audio/webm'].find((type) => MediaRecorder.isTypeSupported(type)) ?? ''
        const vodRecorder = new MediaRecorder(new MediaStream(vodTracks), {
          ...(vodMimeType ? { mimeType: vodMimeType } : {}),
          audioBitsPerSecond: settings.audioBitrate * 1000,
        })
        vodRecorder.ondataavailable = (event) => {
          if (!event.data.size || !window.syrudasNative) return
          vodQueueRef.current = vodQueueRef.current.then(async () => {
            const result = await window.syrudasNative!.sendRecordingVodChunk(await event.data.arrayBuffer())
            if (!result.ok) throw new Error(result.error)
          }).catch(() => vodRecorderRef.current?.stop())
        }
        vodRecorderRef.current = vodRecorder
        vodRecorder.start(500)
      }
      setRecordingElapsed(0)
      if (!window.syrudasNative) setStatus({ ...idleStatus, state: 'live', format: 'mkv', message: 'Browser recording in progress' })
      setActiveCodec(window.syrudasNative ? 'Hardware H.264' : 'WebM')
      toast.success(window.syrudasNative ? `Native ${format.toUpperCase()} recording started` : 'Browser recording started')
      return true
    } catch (error) {
      recorderRef.current = null
      vodRecorderRef.current = null
      recordingVodRef.current = null
      if (window.syrudasNative) await window.syrudasNative.stopRecording()
      setStatus({ ...idleStatus, state: 'error', message: error instanceof Error ? error.message : 'Recording could not start' })
      toast.error(error instanceof Error ? error.message : 'Recording could not start')
      return false
    }
  }, [canvasRef, getProgramAudioStream, getVodAudioStream, vodActive, settings])

  // startingRef guards the async window before recorderRef is set: a second
  // click here previously fired a second save dialog / native start, and the
  // failure overwrote the live recording's status — making it unstoppable.
  const startRecording = useCallback(async (): Promise<boolean> => {
    if (startingRef.current) {
      toast.info('Recording is already starting — give it a moment')
      return false
    }
    startingRef.current = true
    try {
      return await beginRecording()
    } catch (error) {
      // Never reject: the hotkey path calls this fire-and-forget.
      const message = error instanceof Error ? error.message : 'Recording could not start'
      setStatus({ ...idleStatus, state: 'error', message })
      toast.error(message)
      return false
    } finally {
      startingRef.current = false
    }
  }, [beginRecording])

  const stopReplayBuffer = useCallback(async () => {
    await replayRecorderRef.current?.stop()
    replayRecorderRef.current = null
    replayChunksRef.current = []
    setReplayBufferedSeconds(0)
    setReplayBytesUsed(0)
  }, [])

  const startReplayBuffer = useCallback(() => {
    const canvas = canvasRef.current
    if (!canvas || replayRecorderRef.current || typeof MediaRecorder === 'undefined') return false
    try {
      replayStartRef.current = Date.now()
      const program = createProgramRecorder(canvas, { ...encoder, bitrate: Math.min(encoder.bitrate, 16) }, getProgramAudioStream(), (blob) => {
        replayChunksRef.current = trimReplayBuffer([...replayChunksRef.current, { blob, timestamp: Date.now() }], Date.now(), replayDurationRef.current)
        setReplayBytesUsed(replayBytes(replayChunksRef.current))
      }, (message) => {
        // Clear the dead recorder so the toggle can restart the buffer —
        // leaving the ref set made the Instant Replay switch permanently stuck.
        toast.error(message)
        void replayRecorderRef.current?.stop()
        replayRecorderRef.current = null
        setReplayEnabledState(false)
      })
      replayRecorderRef.current = program
      program.recorder.start(1000)
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Replay buffer could not start')
      return false
    }
  }, [canvasRef, encoder, getProgramAudioStream])

  const setReplayEnabled = useCallback((enabled: boolean) => {
    setReplayEnabledState(enabled)
    if (!enabled) void stopReplayBuffer()
    else if (!startReplayBuffer()) setReplayEnabledState(false)
  }, [startReplayBuffer, stopReplayBuffer])

  useEffect(() => {
    if (!replayEnabled) return
    const timer = window.setInterval(() => {
      replayChunksRef.current = trimReplayBuffer(replayChunksRef.current, Date.now(), replayDurationRef.current)
      const first = replayChunksRef.current[0]?.timestamp ?? Date.now()
      setReplayBufferedSeconds(Math.min(replayDurationRef.current, Math.max(0, Math.round((Date.now() - Math.max(first, replayStartRef.current)) / 1000))))
      setReplayBytesUsed(replayBytes(replayChunksRef.current))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [replayEnabled])

  const saveReplay = useCallback(async () => {
    const recorder = replayRecorderRef.current
    if (!recorder || replaySaving) return
    if (!window.syrudasNative) {
      toast.error('Instant-replay export requires Syrudas for Windows')
      return
    }
    setReplaySaving(true)
    try {
      recorder.recorder.requestData()
      await new Promise((resolve) => window.setTimeout(resolve, 120))
      const chunks = trimReplayBuffer(replayChunksRef.current, Date.now(), replayDurationRef.current)
      if (!chunks.length) throw new Error('Wait for the replay buffer to capture some video')
      const blob = new Blob(chunks.map((chunk) => chunk.blob), { type: recorder.recorder.mimeType || 'video/webm' })
      const result = await window.syrudasNative.saveReplay(await blob.arrayBuffer(), replayDurationRef.current)
      if (!result.ok) { if (!result.canceled) throw new Error(result.error); return }
      toast.success(`Replay saved (${Math.round(blob.size / 1024 / 1024)} MB)`)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Replay could not be saved')
    } finally {
      setReplaySaving(false)
    }
  }, [replaySaving])

  const revealRecording = useCallback(async (filePath?: string) => {
    if (!window.syrudasNative) return
    const result = await window.syrudasNative.revealRecording(filePath)
    if (!result.ok) toast.error(result.error)
  }, [])

  useEffect(() => () => {
    void recorderRef.current?.stop()
    void replayRecorderRef.current?.stop()
    void window.syrudasNative?.stopRecording()
  }, [])

  return {
    settings, setSettings, status, recording, busy, recordingElapsed, recordings, activeCodec,
    startRecording, stopRecording, revealRecording,
    recordingFolder, chooseRecordingFolder,
    replayEnabled, replayDuration, setReplayDuration, setReplayEnabled, replayBufferedSeconds, replayBytesUsed, replaySaving, saveReplay,
  }
}
