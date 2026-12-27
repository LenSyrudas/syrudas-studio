import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { toast } from 'sonner'
import { defaultDestinations, defaultEncoder, defaultScenes } from '../data'
import { withHardwareEncoding } from '../hardwareEncoding'
import { AudioMixerEngine, defaultAudioFilters } from '../audioMixer'
import { ensureAppAudioStream } from '../appAudioBridge'
import { deleteSceneFromList, renameSceneInList, reorderSceneInList } from '../sceneOps'
import type { CaptureDevice, Destination, EncoderSettings, LayerType, MediaSource, MediaSourceType, OutputPreset, Scene, StudioLayer } from '../types/studio'

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

function loadSaved<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem(key)
    return value ? JSON.parse(value) : fallback
  } catch {
    return fallback
  }
}

function makeSource(id: string, name: string, type: MediaSourceType, detail: string): MediaSource {
  return {
    id, name, type, detail, status: 'disconnected', volume: type === 'microphone' || type === 'audio' ? 72 : 100,
    muted: false, monitor: false, mixMain: true, mixVertical: true, mixVod: true, filters: { ...defaultAudioFilters },
  }
}

/** Saved destination lists predate newer platform presets — append any built-in the user does not have yet (disabled, never overriding their edits). */
function mergeDefaultDestinations(saved: Destination[]): Destination[] {
  const known = new Set(saved.map((destination) => destination.id))
  return [...saved, ...defaultDestinations.filter((destination) => !known.has(destination.id)).map((destination) => ({ ...destination, enabled: false }))]
}

export function useStudio() {
  const [scenes, setScenes] = useState<Scene[]>(() => loadSaved('emit-scenes', defaultScenes))
  const [activeSceneId, setActiveSceneId] = useState(scenes[0]?.id ?? 'main')
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>('title')
  const [encoder, setEncoder] = useState<EncoderSettings>(() => withHardwareEncoding(loadSaved('emit-encoder', defaultEncoder)))
  const [destinations, setDestinations] = useState<Destination[]>(() => mergeDefaultDestinations(loadSaved('emit-destinations', defaultDestinations)))
  const [presets, setPresets] = useState<OutputPreset[]>(() => loadSaved('emit-output-presets', []))
  const [sources, setSources] = useState<MediaSource[]>([
    makeSource('camera-1', 'Camera 01', 'camera', 'No device connected'),
    makeSource('screen-1', 'Display capture', 'screen', 'No display connected'),
    makeSource('mic-1', 'Microphone', 'microphone', 'No input connected'),
  ])
  const [devices, setDevices] = useState<CaptureDevice[]>([])
  const [audioOutputDevices, setAudioOutputDevices] = useState<{ id: string; name: string }[]>([])
  const [past, setPast] = useState<Scene[][]>([])
  const [future, setFuture] = useState<Scene[][]>([])
  const [audioLevels, setAudioLevels] = useState<Record<string, number>>({})
  const [micVolume, setMicVolumeState] = useState(72)
  const [mixer] = useState(() => new AudioMixerEngine())
  const transientOrigin = useRef<Scene[] | null>(null)
  const layerClipboard = useRef<StudioLayer | null>(null)
  const sourcesRef = useRef(sources)
  useEffect(() => { sourcesRef.current = sources }, [sources])
  useEffect(() => { mixer.onLevels(setAudioLevels) }, [mixer])

  const activeScene = scenes.find((scene) => scene.id === activeSceneId) ?? scenes[0]
  const selectedLayer = activeScene?.layers.find((layer) => layer.id === selectedLayerId) ?? null
  const enabledDestinations = useMemo(() => destinations.filter((destination) => destination.enabled), [destinations])
  const micLevel = audioLevels['mic-1'] ?? 0

  useEffect(() => {
    try { localStorage.setItem('emit-scenes', JSON.stringify(scenes)) } catch { /* Storage can be full for large image layers. */ }
  }, [scenes])
  useEffect(() => { localStorage.setItem('emit-encoder', JSON.stringify(encoder)) }, [encoder])
  useEffect(() => { localStorage.setItem('emit-destinations', JSON.stringify(destinations)) }, [destinations])
  useEffect(() => { localStorage.setItem('emit-output-presets', JSON.stringify(presets)) }, [presets])
  useEffect(() => { void mixer.sync(sources) }, [mixer, sources])

  useEffect(() => () => {
    sourcesRef.current.forEach((source) => source.stream?.getTracks().forEach((track) => track.stop()))
    void mixer.dispose()
  }, [mixer])

  const refreshDevices = useCallback(async (includeDesktop = true) => {
    try {
      const mediaDevices = await navigator.mediaDevices.enumerateDevices()
      const standard: CaptureDevice[] = mediaDevices.flatMap((device, index) => {
        if (device.kind !== 'videoinput' && device.kind !== 'audioinput') return []
        return [{
          id: device.deviceId,
          name: device.label || `${device.kind === 'videoinput' ? 'Camera' : 'Audio input'} ${index + 1}`,
          kind: device.kind === 'videoinput' ? 'camera' as const : 'audio' as const,
        }]
      })
      const desktop = includeDesktop && window.syrudasNative ? await window.syrudasNative.getCaptureSources() : []
      setDevices([...desktop, ...standard])
      // Playback outputs for the monitor switch (speakers/headphones).
      setAudioOutputDevices(mediaDevices.filter((device) => device.kind === 'audiooutput').map((device, index) => ({
        id: device.deviceId || `default-${index}`,
        name: device.label || `Audio output ${index + 1}`,
      })))
      return [...desktop, ...standard]
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not enumerate capture devices')
      return []
    }
  }, [])

  // Preferred hardware output for the monitor switches in the mixer. The
  // stream/record buses are unaffected by this — it's local listening only.
  const [audioOutputId, setAudioOutputIdState] = useState(() => localStorage.getItem('emit-audio-output') ?? '')
  const chooseAudioOutput = useCallback(async (deviceId: string) => {
    setAudioOutputIdState(deviceId)
    try { localStorage.setItem('emit-audio-output', deviceId) } catch { /* storage is optional */ }
    try {
      await mixer.setMonitorSink(deviceId)
    } catch (error) {
      toast.warning(error instanceof Error ? error.message : 'Could not set that monitor output')
    }
  }, [mixer])
  useEffect(() => {
    if (!audioOutputId) return
    void mixer.setMonitorSink(audioOutputId).catch(() => {})
  }, [mixer, audioOutputId])

  useEffect(() => {
    const initial = window.setTimeout(() => void refreshDevices(false), 0)
    const handleChange = () => void refreshDevices(false)
    navigator.mediaDevices.addEventListener('devicechange', handleChange)
    return () => { window.clearTimeout(initial); navigator.mediaDevices.removeEventListener('devicechange', handleChange) }
  }, [refreshDevices])

  // Scenes mutate through applyScenes only: it keeps scenesRef in sync
  // synchronously so two commits in one tick compose, while setScenes itself
  // stays pure — history is recorded outside React's updater, because
  // StrictMode double-invokes updaters and would push duplicate undo entries.
  const scenesRef = useRef(scenes)
  const applyScenes = useCallback((next: Scene[] | ((current: Scene[]) => Scene[])) => {
    const resolved = typeof next === 'function' ? next(scenesRef.current) : next
    scenesRef.current = resolved
    setScenes(resolved)
  }, [])

  const commitScenes = useCallback((next: Scene[] | ((current: Scene[]) => Scene[])) => {
    const before = scenesRef.current
    setPast((items) => [...items.slice(-39), before])
    setFuture([])
    applyScenes(typeof next === 'function' ? next(before) : next)
  }, [applyScenes])

  const undo = useCallback(() => {
    if (!past.length) return
    const previous = past[past.length - 1]
    setFuture((items) => [scenes, ...items])
    applyScenes(previous)
    setPast((items) => items.slice(0, -1))
  }, [past, scenes, applyScenes])

  const redo = useCallback(() => {
    if (!future.length) return
    const next = future[0]
    setPast((items) => [...items, scenes])
    applyScenes(next)
    setFuture((items) => items.slice(1))
  }, [future, scenes, applyScenes])

  const updateLayer = useCallback((id: string, patch: Partial<StudioLayer>, transient = false) => {
    const update = (current: Scene[]) => current.map((scene) => scene.id === activeSceneId
      ? { ...scene, layers: scene.layers.map((layer) => layer.id === id ? { ...layer, ...patch } : layer) }
      : scene)
    if (transient) applyScenes(update)
    else commitScenes(update)
  }, [activeSceneId, applyScenes, commitScenes])

  const beginLayerChange = useCallback(() => { transientOrigin.current = scenes }, [scenes])
  const endLayerChange = useCallback(() => {
    if (transientOrigin.current) {
      setPast((items) => [...items.slice(-39), transientOrigin.current!])
      setFuture([])
      transientOrigin.current = null
    }
  }, [])

  const addLayer = useCallback((type: LayerType, extra: Partial<StudioLayer> = {}) => {
    const labels: Record<LayerType, string> = { camera: 'Camera', screen: 'Display', text: 'Text', image: 'Image', chat: 'Chat', timer: 'Countdown', shape: 'Shape', media: 'Media', alert: 'Live alerts', browser: 'Browser', game: 'Game capture' }
    const layer: StudioLayer = {
      id: uid(), name: `${labels[type]} ${activeScene.layers.filter((item) => item.type === type).length + 1}`, type,
      x: type === 'text' ? 180 : 610, y: type === 'text' ? 390 : 260,
      width: type === 'text' ? 900 : type === 'chat' ? 360 : type === 'browser' ? 1280 : 520,
      height: type === 'text' ? 180 : type === 'chat' ? 470 : type === 'shape' ? 12 : type === 'browser' ? 720 : 320,
      rotation: 0, opacity: 1, visible: true, locked: false,
      text: type === 'text' ? 'YOUR MESSAGE\nGOES HERE' : type === 'timer' ? '05:00' : undefined,
      subtext: type === 'text' ? 'DOUBLE-CLICK TEXT TO MAKE IT YOURS' : undefined,
      fontSize: type === 'timer' ? 160 : 72, textColor: '#f4f5f2', backgroundColor: type === 'shape' ? '#d9ff63' : '#111820',
      align: 'left', src: type === 'browser' ? 'https://example.com' : undefined, ...extra,
    }
    commitScenes((current) => current.map((scene) => scene.id === activeSceneId ? { ...scene, layers: [...scene.layers, layer] } : scene))
    setSelectedLayerId(layer.id)
    return layer.id
  }, [activeScene, activeSceneId, commitScenes])

  const deleteLayer = useCallback((id: string) => {
    commitScenes((current) => current.map((scene) => scene.id === activeSceneId ? { ...scene, layers: scene.layers.filter((layer) => layer.id !== id) } : scene))
    setSelectedLayerId(null)
  }, [activeSceneId, commitScenes])

  const reorderLayer = useCallback((id: string, direction: 1 | -1) => {
    commitScenes((current) => current.map((scene) => {
      if (scene.id !== activeSceneId) return scene
      const index = scene.layers.findIndex((layer) => layer.id === id)
      const target = index + direction
      if (index < 0 || target < 0 || target >= scene.layers.length) return scene
      const layers = [...scene.layers]
      const [layer] = layers.splice(index, 1)
      layers.splice(target, 0, layer)
      return { ...scene, layers }
    }))
  }, [activeSceneId, commitScenes])

  const copyLayer = useCallback((id: string) => {
    const layer = activeScene.layers.find((item) => item.id === id)
    if (layer) { layerClipboard.current = { ...layer }; toast.success('Layer and effects copied') }
  }, [activeScene.layers])

  const pasteLayer = useCallback(() => {
    const original = layerClipboard.current
    if (!original) return
    const layer = { ...original, id: uid(), name: `${original.name} copy`, x: original.x + 32, y: original.y + 32, locked: false }
    commitScenes((current) => current.map((scene) => scene.id === activeSceneId ? { ...scene, layers: [...scene.layers, layer] } : scene))
    setSelectedLayerId(layer.id)
  }, [activeSceneId, commitScenes])

  const addScene = useCallback(() => {
    const scene: Scene = {
      id: uid(), name: `Scene ${scenes.length + 1}`, background: '#111820', layers: [{
        id: uid(), name: 'Scene title', type: 'text', x: 410, y: 410, width: 1100, height: 220,
        rotation: 0, opacity: 1, visible: true, locked: false, text: 'A NEW SCENE', subtext: 'ADD SOURCES AND MAKE IT YOURS',
        fontSize: 82, textColor: '#f4f5f2', align: 'center',
      }],
    }
    commitScenes((current) => [...current, scene])
    setActiveSceneId(scene.id)
    setSelectedLayerId(scene.layers[0].id)
  }, [commitScenes, scenes.length])

  const duplicateScene = useCallback((id: string) => {
    const original = scenes.find((scene) => scene.id === id)
    if (!original) return
    const copy = { ...original, id: uid(), name: `${original.name} copy`, layers: original.layers.map((layer) => ({ ...layer, id: uid() })) }
    commitScenes((current) => [...current, copy])
    setActiveSceneId(copy.id)
  }, [commitScenes, scenes])

  const renameScene = useCallback((id: string, name: string) => {
    commitScenes((current) => renameSceneInList(current, id, name))
  }, [commitScenes])

  const deleteScene = useCallback((id: string) => {
    const next = deleteSceneFromList(scenes, id)
    if (!next) {
      toast.error(scenes.length <= 1 ? 'Keep at least one scene' : 'Scene not found')
      return false
    }
    commitScenes(next)
    if (activeSceneId === id) {
      setActiveSceneId(next[0].id)
      setSelectedLayerId(null)
    }
    return true
  }, [activeSceneId, commitScenes, scenes])

  const reorderScene = useCallback((id: string, direction: 1 | -1) => {
    commitScenes((current) => reorderSceneInList(current, id, direction))
  }, [commitScenes])

  const attachVideoSource = useCallback((source: MediaSource, kind: 'camera' | 'screen' | 'media') => {
    setSources((current) => current.some((item) => item.id === source.id)
      ? current.map((item) => item.id === source.id ? { ...item, ...source } : item)
      : [...current, source])
    // Reconnecting a device reuses its source id — rebind the layer already
    // showing it instead of stacking a duplicate layer on the scene.
    const bound = activeScene.layers.find((item) => item.sourceId === source.id)
    const layer = bound ?? activeScene.layers.find((item) => item.type === kind && !sourcesRef.current.some((sourceItem) => sourceItem.id === item.sourceId && sourceItem.status === 'connected'))
    const layerId = layer?.id ?? addLayer(kind, { sourceId: source.id, ...(kind === 'screen' ? { x: 120, y: 100, width: 1320, height: 780 } : {}) })
    if (layer && layer.sourceId !== source.id) updateLayer(layer.id, { sourceId: source.id })
    setSelectedLayerId(layerId)
  }, [activeScene, addLayer, updateLayer])

  const connectCamera = useCallback(async (deviceId?: string): Promise<boolean> => {
    try {
      // One source per physical device: reconnecting the same camera replaces
      // its stream in place. The old code minted camera-<uid> per call and
      // looked the previous stream up under the brand-new id — which can't
      // exist yet — so every reconnect leaked a live getUserMedia source.
      const existing = sourcesRef.current.find((source) => source.type === 'camera' && (deviceId ? source.deviceId === deviceId : source.id === 'camera-1'))
      const id = existing?.id ?? (deviceId ? `camera-${uid()}` : 'camera-1')
      sourcesRef.current.find((source) => source.id === id)?.stream?.getTracks().forEach((track) => track.stop())
      const stream = await navigator.mediaDevices.getUserMedia({ video: { deviceId: deviceId ? { exact: deviceId } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60, max: 60 } }, audio: false })
      const track = stream.getVideoTracks()[0]
      attachVideoSource({ ...makeSource(id, track?.label || 'Camera', 'camera', `${track?.label || 'Camera'} • ${track?.getSettings().width ?? 1920}×${track?.getSettings().height ?? 1080}`), stream, deviceId, status: 'connected' }, 'camera')
      track?.addEventListener('ended', () => {
        setSources((current) => current.map((source) => source.id === id ? { ...source, status: 'disconnected', stream: undefined, detail: 'Camera disconnected' } : source))
        toast.error('Camera disconnected. Reconnect the device to restore this source.')
      })
      toast.success('Camera connected to this scene')
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Camera permission was not granted')
      return false
    }
  }, [attachVideoSource])

  const connectScreen = useCallback(async (captureId?: string, name?: string, kind: 'screen' | 'window' = 'screen'): Promise<boolean> => {
    try {
      if (window.syrudasNative && captureId) await window.syrudasNative.selectCaptureSource(captureId)
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 } }, audio: kind === 'screen' })
      // Same device picked again replaces its source instead of duplicating it.
      const existing = captureId ? sourcesRef.current.find((source) => source.captureId === captureId && source.type === kind) : undefined
      const id = existing?.id ?? (captureId ? `${kind}-${uid()}` : 'screen-1')
      existing?.stream?.getVideoTracks().forEach((track) => track.stop())
      const track = stream.getVideoTracks()[0]
      const sourceName = name || track?.label || (kind === 'window' ? 'Window capture' : 'Display capture')
      attachVideoSource({ ...makeSource(id, sourceName, kind, `${sourceName} • ${track?.getSettings().width ?? 'live'}×${track?.getSettings().height ?? ''}`), stream, captureId, status: 'connected' }, 'screen')
      track?.addEventListener('ended', () => setSources((current) => current.map((source) => source.id === id ? { ...source, status: 'disconnected', stream: undefined, detail: 'Capture ended' } : source)))
      toast.success(`${kind === 'window' ? 'Window' : 'Display'} capture added`)
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Screen capture was not started')
      return false
    }
  }, [attachVideoSource])

  const connectGame = useCallback(async (title?: string, anyFullscreen = false, exe?: string) => {
    if (!window.syrudasNative?.startGameCapture) {
      toast.error('Game capture needs the Syrudas Windows app')
      return false
    }
    // The exe travels with the layer: games rename their window between
    // windowed, borderless, and fullscreen modes, and targeting by exe keeps
    // the capture attached through those changes.
    addLayer('game', {
      name: anyFullscreen ? 'Game capture (fullscreen)' : `Game: ${title}`,
      gameTitle: title, gameAnyFullscreen: anyFullscreen, gameExe: exe || undefined,
      x: 120, y: 100, width: 1320, height: 780, fit: 'contain',
    })
    toast.success(anyFullscreen ? 'Game capture will hook the next game that covers a display' : `Game capture hooking "${title}"`)
    return true
  }, [addLayer])

  const connectMicrophone = useCallback(async (deviceId?: string): Promise<boolean> => {
    try {
      // One source per physical device (see connectCamera): reconnecting
      // replaces the stream in place rather than leaking a new one.
      const existing = sourcesRef.current.find((source) => source.type === 'microphone' && (deviceId ? source.deviceId === deviceId : source.id === 'mic-1'))
      const id = existing?.id ?? (deviceId ? `mic-${uid()}` : 'mic-1')
      sourcesRef.current.find((source) => source.id === id)?.stream?.getTracks().forEach((track) => track.stop())
      const filters = existing?.filters ?? defaultAudioFilters
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: deviceId ? { exact: deviceId } : undefined, echoCancellation: filters.echoCancellation, noiseSuppression: filters.noiseSuppression, autoGainControl: filters.autoGainControl, channelCount: 2 } })
      const track = stream.getAudioTracks()[0]
      const name = track?.label || 'Microphone'
      const source: MediaSource = { ...makeSource(id, name, 'microphone', `${name} • processed mix`), stream, deviceId, status: 'connected', volume: existing?.volume ?? 72, filters }
      setSources((current) => current.some((item) => item.id === id) ? current.map((item) => item.id === id ? source : item) : [...current, source])
      track?.addEventListener('ended', () => {
        setSources((current) => current.map((source) => source.id === id ? { ...source, status: 'disconnected', stream: undefined, detail: 'Microphone disconnected' } : source))
        toast.error('Microphone disconnected. Reconnect the device to restore audio.')
      })
      toast.success('Audio input added to the mixer')
      return true
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Microphone permission was not granted')
      return false
    }
  }, [])

  const connectAppAudio = useCallback((session: { pid: number; name: string; exe: string }) => {
    if (!window.syrudasNative?.startAppAudio) {
      toast.error('Per-app audio needs the Syrudas Windows app')
      return
    }
    const existing = sourcesRef.current.find((source) => source.type === 'app-audio' && source.appPid === session.pid && source.status === 'connected')
    if (existing) {
      toast.info(`${existing.name} is already in the mixer`)
      return
    }
    const id = `appaudio-${uid()}`
    const name = session.name || session.exe || `Process ${session.pid}`
    // The stream exists immediately (silent until PCM arrives); the
    // useAppAudio hook spawns the native capture for it.
    const stream = ensureAppAudioStream(id)
    const source: MediaSource = {
      ...makeSource(id, name, 'app-audio', `${session.exe || 'app'} • per-app capture`),
      stream, captureId: String(session.pid), appPid: session.pid, appExe: session.exe,
      status: 'connected', volume: 100,
    }
    setSources((current) => [...current.filter((item) => item.id !== id), source])
    toast.success(`${name} audio added to the mixer`)
  }, [])

  const updateSource = useCallback((id: string, patch: Partial<MediaSource>) => {
    setSources((current) => current.map((source) => {
      if (source.id !== id) return source
      const next = { ...source, ...patch, filters: { ...source.filters, ...patch.filters } }
      if (patch.filters && source.stream) {
        void source.stream.getAudioTracks()[0]?.applyConstraints({
          noiseSuppression: next.filters.noiseSuppression,
          echoCancellation: next.filters.echoCancellation,
          autoGainControl: next.filters.autoGainControl,
        }).catch(() => toast.error('This device cannot change processing while live'))
      }
      return next
    }))
  }, [])

  const setMicVolume = useCallback((volume: number) => {
    setMicVolumeState(volume)
    updateSource('mic-1', { volume })
  }, [updateSource])

  const disconnectSource = useCallback((id: string) => {
    setSources((current) => current.map((source) => {
      if (source.id !== id) return source
      source.stream?.getTracks().forEach((track) => track.stop())
      return { ...source, stream: undefined, status: 'disconnected', detail: 'Disconnected' }
    }))
  }, [])

  const removeSource = useCallback((id: string) => {
    if (['camera-1', 'screen-1', 'mic-1'].includes(id)) {
      disconnectSource(id)
      return
    }
    const source = sourcesRef.current.find((item) => item.id === id)
    source?.stream?.getTracks().forEach((track) => track.stop())
    if (source?.objectUrl) URL.revokeObjectURL(source.objectUrl)
    setSources((current) => current.filter((item) => item.id !== id))
  }, [disconnectSource])

  const addSourceToScene = useCallback((id: string) => {
    const source = sourcesRef.current.find((item) => item.id === id && item.status === 'connected')
    if (!source || (source.type !== 'camera' && source.type !== 'screen' && source.type !== 'window' && source.type !== 'media')) return
    attachVideoSource(source, source.type === 'camera' ? 'camera' : source.type === 'media' ? 'media' : 'screen')
    toast.success(`${source.name} added to this scene`)
  }, [attachVideoSource])

  const createMediaSource = useCallback(async (file: File, requestedId?: string): Promise<MediaSource> => {
    if (!file.type.startsWith('video/') && !file.type.startsWith('audio/')) throw new Error('Choose a browser-supported video or audio file')
    const objectUrl = URL.createObjectURL(file)
    const video = document.createElement('video')
    video.src = objectUrl
    video.loop = true
    video.muted = true
    video.playsInline = true
    try {
      await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve()
        video.onerror = () => reject(new Error('This media file could not be decoded'))
        window.setTimeout(() => reject(new Error('Media decoding timed out')), 20_000)
      })
      await video.play()
      const stream = (video as HTMLVideoElement & { captureStream: () => MediaStream }).captureStream()
      return { ...makeSource(requestedId ?? `media-${uid()}`, file.name, 'media', `${file.name} • looping • ${Math.round(video.duration)}s`), stream, objectUrl, status: 'connected', volume: 100 }
    } catch (error) {
      video.pause()
      URL.revokeObjectURL(objectUrl)
      throw error
    }
  }, [])

  const addMedia = useCallback(async (file: File) => {
    try {
      const source = await createMediaSource(file)
      attachVideoSource(source, 'media')
      toast.success('Media file added with independent audio controls')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Media playback could not start')
    }
  }, [attachVideoSource, createMediaSource])

  const restoreProject = useCallback(async (project: import('../project').ProjectSnapshot) => {
    for (const source of sourcesRef.current) {
      source.stream?.getTracks().forEach((track) => track.stop())
      if (source.objectUrl) URL.revokeObjectURL(source.objectUrl)
    }
    const defaults = [makeSource('camera-1', 'Camera 01', 'camera', 'No device connected'), makeSource('screen-1', 'Display capture', 'screen', 'No display connected'), makeSource('mic-1', 'Microphone', 'microphone', 'No input connected')]
    setSources(defaults.map((source) => {
      const saved = project.audio.find((item) => item.id === source.id)
      return saved ? { ...source, volume: saved.volume, muted: saved.muted, monitor: saved.monitor, mixMain: saved.mixMain, mixVertical: saved.mixVertical, mixVod: saved.mixVod, filters: saved.filters } : source
    }))
    commitScenes(project.scenes)
    setActiveSceneId(project.activeSceneId)
    setSelectedLayerId(null)
    setEncoder(project.encoder)
    setDestinations(project.destinations)
    if (project.presets) setPresets(project.presets)
    setPast([]); setFuture([])
    const mediaLayers = project.scenes.flatMap((scene) => scene.layers).filter((layer, index, all) => layer.type === 'media' && layer.src && layer.sourceId && all.findIndex((item) => item.sourceId === layer.sourceId) === index)
    await Promise.all(mediaLayers.map(async (layer) => {
      try {
        const response = await fetch(layer.src!)
        const blob = await response.blob()
        const source = await createMediaSource(new File([blob], layer.name, { type: blob.type }), layer.sourceId)
        setSources((current) => [...current.filter((item) => item.id !== source.id), source])
      } catch {
        setSources((current) => [...current.filter((item) => item.id !== layer.sourceId), { ...makeSource(layer.sourceId!, layer.name, 'media', 'Embedded media could not be decoded; choose this file again') }])
        toast.error(`${layer.name}: embedded media could not be decoded`)
      }
    }))
    for (const layer of project.scenes.flatMap((scene) => scene.layers).filter((layer) => (layer.type === 'camera' || layer.type === 'screen') && layer.sourceId)) {
      setSources((current) => current.some((source) => source.id === layer.sourceId) ? current : [...current, { ...makeSource(layer.sourceId!, layer.name, layer.type === 'camera' ? 'camera' : 'screen', 'Reconnect this source before going live') }])
    }
  }, [commitScenes, createMediaSource])

  /** Patch a layer by id in every main-canvas scene — used by automation rules; bypasses undo history. */
  const patchLayerEverywhere = useCallback((layerId: string, patch: Partial<StudioLayer>) => {
    applyScenes((current) => current.map((scene) => scene.layers.some((layer) => layer.id === layerId)
      ? { ...scene, layers: scene.layers.map((layer) => layer.id === layerId ? { ...layer, ...patch } : layer) }
      : scene))
  }, [applyScenes])

  const addExtensionLayers = useCallback((extensionId: string, layers: StudioLayer[]) => {
    commitScenes((current) => current.map((scene) => scene.id === activeSceneId ? { ...scene, layers: [...scene.layers.filter((layer) => !layer.id.startsWith(`extension-${extensionId}-`)), ...layers] } : scene))
  }, [activeSceneId, commitScenes])

  const removeExtensionLayers = useCallback((extensionId: string) => {
    commitScenes((current) => current.map((scene) => ({ ...scene, layers: scene.layers.filter((layer) => !layer.id.startsWith(`extension-${extensionId}-`)) })))
    setSelectedLayerId(null)
  }, [commitScenes])

  const getProgramAudioStream = useCallback(() => mixer.getProgramStream(), [mixer])
  const getVerticalAudioStream = useCallback(() => mixer.getVerticalStream(), [mixer])
  const getVodAudioStream = useCallback(() => mixer.getVodStream(), [mixer])

  /** Create or live-update a custom per-platform mix bus and return its stream. */
  const resolveAudioMix = useCallback((mix: { volume: number; mutedSources: string[] }, key?: string) => {
    const id = `mix-${key ?? `${mix.volume}-${[...mix.mutedSources].sort().join('.')}`}`
    mixer.setCustomMix(id, mix)
    return mixer.getCustomMixStream(id)
  }, [mixer])

  const addImage = useCallback((file: File) => {
    if (!file.type.startsWith('image/')) {
      toast.error('Choose a PNG, JPG, WebP, or SVG image')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      addLayer('image', { name: file.name, src: String(reader.result), x: 560, y: 230, width: 800, height: 600 })
      toast.success('Image added to the scene')
    }
    reader.readAsDataURL(file)
  }, [addLayer])

  const addDestination = useCallback((name: string, serverUrl: string) => {
    setDestinations((current) => [...current, { id: uid(), name, handle: 'Custom RTMP', color: '#d9ff63', enabled: true, serverUrl }])
  }, [])

  /** Install a theme pack: replace the scene collection in one undoable step. */
  const applyTheme = useCallback((pack: { name: string; scenes: Scene[] }) => {
    const scenes = pack.scenes.map((scene) => ({ ...scene, layers: scene.layers.map((layer) => ({ ...layer })) }))
    commitScenes(scenes)
    setActiveSceneId(scenes[0]?.id ?? 'main')
    setSelectedLayerId(null)
    toast.success(`${pack.name} applied — press undo to revert`, { duration: 5000 })
  }, [commitScenes])

  return {
    scenes, activeScene, activeSceneId, setActiveSceneId, selectedLayer, selectedLayerId, setSelectedLayerId,
    sources, devices, refreshDevices, encoder, setEncoder, destinations, setDestinations, enabledDestinations, addDestination, presets, setPresets,
    updateLayer, beginLayerChange, endLayerChange, addLayer, deleteLayer, reorderLayer, copyLayer, pasteLayer,
    addScene, duplicateScene, renameScene, deleteScene, reorderScene, connectCamera, connectScreen, connectGame, connectAppAudio, connectMicrophone, updateSource, disconnectSource, removeSource, addSourceToScene, addImage, addMedia,
    getProgramAudioStream, getVerticalAudioStream, getVodAudioStream, resolveAudioMix, restoreProject, addExtensionLayers, removeExtensionLayers, patchLayerEverywhere, applyTheme,
    audioOutputId, audioOutputDevices, chooseAudioOutput,
    micLevel, audioLevels, micVolume, setMicVolume, undo, redo, canUndo: past.length > 0, canRedo: future.length > 0,
  }
}
