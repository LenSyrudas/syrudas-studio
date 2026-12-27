import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Activity, AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, AudioLines, Camera,
  Check, ChevronDown, CircleHelp, Clapperboard, Copy, Download, Expand, Eye, EyeOff,
  FileVideo, FolderOpen, Gamepad2, Gauge, Globe2, GraduationCap, Grid2X2, Image, Keyboard, Layers3, Lock, MessageSquareText, Mic,
  MonitorUp, MousePointer2, Plus, Radio, Redo2, RefreshCw, Settings2,
  Shapes, Smartphone, Sparkles, Square, Timer, Trash2, Type, Undo2, Unlock, Video, Volume2, VolumeX, Webcam, Wifi, Workflow, X, Zap,
} from 'lucide-react'
import { Toaster, toast } from 'sonner'
import { StudioCanvas } from './components/StudioCanvas'
import { BrandMark } from './components/BrandMark'
import { StreamPreflight } from './components/StreamPreflight'
import { PlatformProfilePanel } from './components/PlatformProfilePanel'
import { RecoveryHistoryPanel } from './components/RecoveryHistoryPanel'
import { CaptureSourceDialog } from './components/CaptureSourceDialog'
import { AudioMixer } from './components/AudioMixer'
import { LayerEffects } from './components/LayerEffects'
import { ProductionDiagnostics } from './components/ProductionDiagnostics'
import { HotkeyDialog } from './components/HotkeyDialog'
import { hotkeyLabels } from './lib/hotkeyLabels'
import { RecordingPanel } from './components/RecordingPanel'
import { PlatformPanel } from './components/PlatformPanel'
import { ThemePacks } from './components/ThemePacks'
import { ProjectDialog } from './components/ProjectDialog'
import { SetupWizard } from './components/SetupWizard'
import { GuidedTour } from './components/GuidedTour'
import { useProjectManager } from './hooks/useProjectManager'
import { useProductionRecording } from './hooks/useProductionRecording'
import { usePlatforms } from './hooks/usePlatforms'
import { useBrowserSources } from './hooks/useBrowserSources'
import { useGameCapture } from './hooks/useGameCapture'
import { useAppAudio } from './hooks/useAppAudio'
import { useVirtualCamera } from './hooks/useVirtualCamera'
import { destinationHealthLabel, formatBitrate } from './destinationHealth'
import { labelFor, streamStateLabels } from './lib/statusLabels'
import { clampToPlatformProfile, getCompatibilityIssues, getPlatformProfile } from './platformProfiles'
import { effectiveEncoder, multitrackLadder, normalizeAudioOverride } from './encoderGroups'
import { applyPreset as applyOutputPreset, describePreset, snapshotPreset } from './outputPresets'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from './components/ui/dialog'
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from './components/ui/context-menu'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './components/ui/select'
import { Slider } from './components/ui/slider'
import { Switch } from './components/ui/switch'
import { useStudio } from './hooks/useStudio'
import { useNativeStreaming } from './hooks/useNativeStreaming'
import { useVerticalStudio, VERTICAL_RESOLUTIONS, type VerticalResolution } from './hooks/useVerticalStudio'
import { useVerticalStreaming, type VerticalEncoderConfig } from './hooks/useVerticalStreaming'
import { useRules } from './hooks/useRules'
import { RulesPanel } from './components/RulesPanel'
import type { RuleAction, RuleSnapshot } from './rules'
import type { Destination, EncoderSettings, LayerType, RenderStats } from './types/studio'
import './App.css'

const formatTime = (seconds: number) => [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
  .map((value) => String(value).padStart(2, '0')).join(':')
const formatSize = (bytes: number) => bytes > 1_000_000_000 ? `${(bytes / 1_000_000_000).toFixed(2)} GB` : `${(bytes / 1_000_000).toFixed(1)} MB`
const defaultHotkeys: Record<string, string> = {
  transition: 'Ctrl+Shift+Space', record: 'Ctrl+Shift+R', stream: 'Ctrl+Shift+L', mute: 'Ctrl+Shift+M',
  'scene-1': 'Ctrl+Shift+1', 'scene-2': 'Ctrl+Shift+2', 'scene-3': 'Ctrl+Shift+3', 'scene-4': 'Ctrl+Shift+4',
  'scene-5': 'Ctrl+Shift+5', 'scene-6': 'Ctrl+Shift+6', 'scene-7': 'Ctrl+Shift+7', 'scene-8': 'Ctrl+Shift+8', 'scene-9': 'Ctrl+Shift+9',
}

function IconButton({ label, children, onClick, active = false, disabled = false, className = '' }: {
  label: string; children: ReactNode; onClick: () => void; active?: boolean; disabled?: boolean; className?: string
}) {
  return <button type="button" className={`icon-button ${active ? 'active' : ''} ${className}`} aria-label={label} title={label} onClick={onClick} disabled={disabled}>{children}</button>
}

function PanelLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return <div className="panel-label"><span>{children}</span>{action}</div>
}

function NumberField({ label, value, onChange, min = -5000, max = 5000 }: { label: string; value: number; onChange: (value: number) => void; min?: number; max?: number }) {
  return <label className="number-field"><span>{label}</span><input type="number" value={Math.round(value)} min={min} max={max} onChange={(event) => onChange(Math.max(min, Math.min(max, Number(event.target.value))))} /></label>
}

function FieldRow({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field-row"><span>{label}</span><div>{children}</div></div>
}

function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const verticalCanvasRef = useRef<HTMLCanvasElement>(null)
  const previewCanvasRef = useRef<HTMLCanvasElement>(null)
  const renderStatsRef = useRef<RenderStats>({ fps: 0, renderedFrames: 0, lastFrameAt: 0 })
  const fileRef = useRef<HTMLInputElement>(null)
  const mediaFileRef = useRef<HTMLInputElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const baseStudio = useStudio()
  const browserSources = useBrowserSources(baseStudio.scenes)
  const gameCapture = useGameCapture(baseStudio.scenes)
  useAppAudio(baseStudio.sources, baseStudio.updateSource)
  const virtualCamera = useVirtualCamera(canvasRef)
  const platforms = usePlatforms()
  // The VOD/clean track only exists when at least one source is excluded from it.
  const vodActive = useMemo(() => baseStudio.sources.some((source) => source.mixVod === false && Boolean(source.stream?.getAudioTracks().length)), [baseStudio.sources])
  const productionRecording = useProductionRecording(canvasRef, baseStudio.encoder, baseStudio.getProgramAudioStream, baseStudio.getVodAudioStream, vodActive)
  const studio = useMemo(() => ({ ...baseStudio, ...productionRecording }), [baseStudio, productionRecording])
  const native = useNativeStreaming(canvasRef, studio.encoder, studio.getProgramAudioStream, studio.resolveAudioMix, studio.getVodAudioStream, vodActive)
  const vertical = useVerticalStudio()
  // The vertical canvas gets its own GPU encoder choice — independent of the
  // main horizontal encode (persisted like the other studio preferences).
  const [verticalEncoder, setVerticalEncoder] = useState<VerticalEncoderConfig>(() => {
    try { return { videoEncoder: 'auto', qualityPreset: 'balanced', ...JSON.parse(localStorage.getItem('emit-vertical-encoder') ?? '{}') } } catch { return { videoEncoder: 'auto', qualityPreset: 'balanced' } }
  })
  const verticalStream = useVerticalStreaming(verticalCanvasRef, vertical.resolution, studio.encoder.fps, studio.getVerticalAudioStream, verticalEncoder)
  const [canvasTrack, setCanvasTrack] = useState<'main' | 'vertical'>('main')
  const [rightTab, setRightTab] = useState<'design' | 'encoder' | 'recording' | 'platform' | 'outputs' | 'rules'>('design')
  const [leftTab, setLeftTab] = useState<'scenes' | 'sources'>('scenes')
  const [renamingSceneId, setRenamingSceneId] = useState<string | null>(null)
  const [sceneRenameValue, setSceneRenameValue] = useState('')
  const [renamingSourceId, setRenamingSourceId] = useState<string | null>(null)
  const [sourceRenameValue, setSourceRenameValue] = useState('')
  const [view, setView] = useState<'studio' | 'recordings'>('studio')
  const [showSafe, setShowSafe] = useState(false)
  const [transition, setTransition] = useState<'Cut' | 'Fade'>('Fade')
  const [transitioning, setTransitioning] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  // First-run quick setup: shown once until the user finishes or dismisses it.
  const [setupOpen, setSetupOpen] = useState(() => !localStorage.getItem('emit-quickstart-done'))
  const [tourOpen, setTourOpen] = useState(false)
  const [multiOpen, setMultiOpen] = useState(false)
  const [customOpen, setCustomOpen] = useState(false)
  const [customName, setCustomName] = useState('')
  const [customUrl, setCustomUrl] = useState('rtmp://')
  const [outputSettings, setOutputSettings] = useState<Destination | null>(null)
  const [presetChoice, setPresetChoice] = useState('')
  const [streamKey, setStreamKey] = useState('')
  const [streamKeys, setStreamKeys] = useState<Record<string, string>>({})
  const [projectName, setProjectName] = useState(() => localStorage.getItem('syrudas-project-name') ?? 'Community night')
  const [projectOpen, setProjectOpen] = useState(false)
  const [preset, setPreset] = useState('Quality')
  const [autoReconnect, setAutoReconnect] = useState(() => localStorage.getItem('emit-auto-reconnect') !== 'false')
  const [captureOpen, setCaptureOpen] = useState(false)
  const [captureTab, setCaptureTab] = useState<'screen' | 'window' | 'camera' | 'audio'>('screen')
  const [studioMode, setStudioMode] = useState(false)
  const [programSceneId, setProgramSceneId] = useState(studio.activeSceneId)
  const [transitionDuration, setTransitionDuration] = useState(300)
  const [renderFps, setRenderFps] = useState(0)
  const [hotkeysOpen, setHotkeysOpen] = useState(false)
  const [hotkeys, setHotkeys] = useState<Record<string, string>>(() => {
    try { return JSON.parse(localStorage.getItem('emit-hotkeys') ?? 'null') ?? defaultHotkeys } catch { return defaultHotkeys }
  })
  const openCapture = (tab: 'screen' | 'window' | 'camera' | 'audio') => { setCaptureTab(tab); setCaptureOpen(true) }

  useEffect(() => {
    localStorage.setItem('emit-auto-reconnect', String(autoReconnect))
  }, [autoReconnect])

  useEffect(() => {
    localStorage.setItem('emit-vertical-encoder', JSON.stringify(verticalEncoder))
  }, [verticalEncoder])

  const encoderSupport = typeof MediaRecorder !== 'undefined'
  const mainDestinations = useMemo(() => studio.enabledDestinations.filter((destination) => destination.canvas !== 'vertical'), [studio.enabledDestinations])
  const verticalDestinations = useMemo(() => studio.enabledDestinations.filter((destination) => destination.canvas === 'vertical' || destination.canvas === 'both'), [studio.enabledDestinations])
  const uploadRequired = mainDestinations.reduce((sum, destination) => {
    const effective = clampToPlatformProfile(effectiveEncoder(studio.encoder, destination.encoderOverride), destination).settings
    return sum + (destination.enhancedBroadcasting ? multitrackLadder(effective).reduce((total, track) => total + track.bitrate, 0) : effective.bitrate)
  }, 0) || studio.encoder.bitrate
  const microphone = studio.sources.find((source) => source.id === 'mic-1')
  const missingKeys = mainDestinations.filter((destination) => !streamKeys[destination.id]?.trim())
  const verticalMissingKeys = verticalDestinations.filter((destination) => !streamKeys[destination.id]?.trim())
  const compatibilityIssues = getCompatibilityIssues(studio.encoder, mainDestinations)
  const outputProfile = outputSettings ? getPlatformProfile(outputSettings) : undefined
  const healthyOutputs = native.nativeStatus.destinationHealth?.filter((health) => health.state === 'live').length ?? 0
  const programScene = studio.scenes.find((scene) => scene.id === programSceneId) ?? studio.activeScene
  const [verticalBitrate, setVerticalBitrate] = useState(8)

  useEffect(() => {
    const timer = window.setInterval(() => setRenderFps(renderStatsRef.current.fps), 1000)
    return () => window.clearInterval(timer)
  }, [])

  // Custom per-platform audio mixes apply live: editing an output's mix while
  // streaming re-tunes the running mixer bus for its encode session.
  const resolveAudioMix = baseStudio.resolveAudioMix
  useEffect(() => {
    if (!native.nativeLive) return
    for (const destination of mainDestinations) {
      const mix = normalizeAudioOverride(destination.audioOverride)
      if (mix) resolveAudioMix(mix, native.audioMixKeys[destination.id])
    }
  }, [mainDestinations, native.nativeLive, native.audioMixKeys, resolveAudioMix])

  const takeTransition = (id = studio.activeSceneId) => {
    if (id === programSceneId || transitioning) return
    const apply = () => { setProgramSceneId(id); studio.setActiveSceneId(id); studio.setSelectedLayerId(null) }
    if (transition === 'Cut') { apply(); return }
    setTransitioning(true)
    window.setTimeout(apply, transitionDuration / 2)
    window.setTimeout(() => setTransitioning(false), transitionDuration)
  }

  const switchScene = (id: string) => {
    if (transitioning) return
    if (studioMode) {
      if (id !== studio.activeSceneId) { studio.setActiveSceneId(id); studio.setSelectedLayerId(null) }
      return
    }
    takeTransition(id)
  }

  // Canvas track routing: main (16:9 landscape) vs the Aitum-style vertical track (9:16).
  const isVertical = canvasTrack === 'vertical'
  const trackScenes = isVertical ? vertical.scenes : studio.scenes
  const trackActiveScene = isVertical ? vertical.activeScene : studio.activeScene
  const trackActiveSceneId = isVertical ? vertical.activeSceneId : studio.activeSceneId
  const trackSelectedLayer = isVertical ? vertical.selectedLayer : studio.selectedLayer
  const trackSelectedLayerId = isVertical ? vertical.selectedLayerId : studio.selectedLayerId
  const trackSetSelectedLayerId = isVertical ? vertical.setSelectedLayerId : studio.setSelectedLayerId
  const trackUpdateLayer = (id: string, patch: Parameters<typeof studio.updateLayer>[1], transient = false) => {
    if (isVertical) vertical.updateLayer(id, patch)
    else studio.updateLayer(id, patch, transient)
  }
  const trackSwitchScene = (id: string) => { if (isVertical) vertical.setActiveSceneId(id); else switchScene(id) }
  const trackAddScene = isVertical ? vertical.addScene : studio.addScene
  const trackDuplicateScene = isVertical ? vertical.duplicateScene : studio.duplicateScene
  const trackRenameScene = isVertical ? vertical.renameScene : studio.renameScene
  const trackDeleteScene = isVertical ? vertical.deleteScene : studio.deleteScene
  const trackReorderScene = isVertical ? vertical.reorderScene : studio.reorderScene

  const commitSceneRename = () => {
    if (renamingSceneId && sceneRenameValue.trim()) trackRenameScene(renamingSceneId, sceneRenameValue)
    setRenamingSceneId(null)
  }
  const commitSourceRename = () => {
    if (renamingSourceId && sourceRenameValue.trim()) studio.updateSource(renamingSourceId, { name: sourceRenameValue.trim() })
    setRenamingSourceId(null)
  }
  const confirmDeleteScene = (id: string, name: string) => {
    const undoHint = isVertical ? 'This cannot be undone on the vertical track.' : 'You can undo with Ctrl+Z.'
    if (window.confirm(`Delete “${name}”? Its layers are removed too. ${undoHint}`)) trackDeleteScene(id)
  }
  const trackAddLayer = isVertical ? vertical.addLayer : studio.addLayer
  const trackDeleteLayer = isVertical ? vertical.deleteLayer : studio.deleteLayer
  const trackReorderLayer = isVertical ? vertical.reorderLayer : studio.reorderLayer

  // Right-click menu actions for the on-canvas context menu. The visible canvas
  // always belongs to the current track, so the track-scoped helpers apply.
  const canvasLayerAction = (action: 'delete' | 'duplicate' | 'move-up' | 'move-down' | 'toggle-lock' | 'toggle-visible', id: string) => {
    const layer = trackActiveScene.layers.find((item) => item.id === id)
    if (!layer) return
    if (action === 'delete') trackDeleteLayer(id)
    else if (action === 'duplicate') { if (isVertical) toast.info('Duplicate is available on the main canvas'); else { studio.copyLayer(id); studio.pasteLayer() } }
    else if (action === 'move-up') trackReorderLayer(id, 1)
    else if (action === 'move-down') trackReorderLayer(id, -1)
    else if (action === 'toggle-lock') trackUpdateLayer(id, { locked: !layer.locked })
    else if (action === 'toggle-visible') trackUpdateLayer(id, { visible: !layer.visible })
  }
  const canvasAddLayer = (type: 'text' | 'chat' | 'shape' | 'camera' | 'capture') => {
    if (type === 'camera') addTrackCameraLayer()
    else if (type === 'capture') addTrackCaptureLayer()
    else trackAddLayer(type)
  }

  const addTrackCameraLayer = () => {
    if (!isVertical) { openCapture('camera'); return }
    const camera = studio.sources.find((source) => source.type === 'camera' && source.status === 'connected')
    vertical.addLayer('camera', camera ? { sourceId: camera.id } : {})
    if (!camera) toast.info('Camera layer added — connect a camera in Sources to fill it')
  }
  const addTrackCaptureLayer = () => {
    if (!isVertical) { openCapture('screen'); return }
    const capture = studio.sources.find((source) => (source.type === 'screen' || source.type === 'window') && source.status === 'connected')
    vertical.addLayer('screen', capture ? { sourceId: capture.id } : {})
    if (!capture) toast.info('Capture layer added — connect a display or window in Sources to fill it')
  }
  const addTrackImage = (file: File) => {
    if (!isVertical) { studio.addImage(file); return }
    if (!file.type.startsWith('image/')) {
      toast.error('Choose a PNG, JPG, WebP, or SVG image')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      vertical.addLayer('image', { name: file.name, src: String(reader.result), x: 140, y: 560, width: 800, height: 800 })
      toast.success('Image added to the vertical scene')
    }
    reader.readAsDataURL(file)
  }

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement
      if (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable) return
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault()
        if (event.shiftKey) studio.redo()
        else studio.undo()
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'c' && trackSelectedLayer) {
        event.preventDefault(); studio.copyLayer(trackSelectedLayer.id)
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'v') {
        event.preventDefault(); if (isVertical) toast.info('Copy/paste is available on the main canvas'); else studio.pasteLayer()
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && trackSelectedLayer) {
        event.preventDefault()
        trackDeleteLayer(trackSelectedLayer.id)
      } else if (event.key === 'Escape') {
        trackSetSelectedLayerId(null)
      } else if (event.key === '?') {
        setHelpOpen(true)
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [studio, isVertical, trackSelectedLayer, trackDeleteLayer, trackSetSelectedLayerId])

  const addText = () => trackAddLayer('text')
  const applyPreset = (name: string) => {
    setPreset(name)
    const qualityPreset: EncoderSettings['qualityPreset'] = name === 'Quality' ? 'quality' : name === 'Balanced' ? 'balanced' : 'low-latency'
    const values = name === 'Quality' ? { bitrate: 18, fps: 60 as const, codec: 'AV1' as const } : name === 'Balanced' ? { bitrate: 12, fps: 60 as const, codec: 'VP9' as const } : { bitrate: 8, fps: 30 as const, codec: 'H.264' as const }
    studio.setEncoder((current) => ({ ...current, ...values, qualityPreset }))
  }

  const recordFromLibrary = () => {
    setView('studio')
    window.setTimeout(() => {
      if (studio.recording) toast.info('Recording is already in progress')
      else studio.startRecording()
    }, 180)
  }

  const applyEncodingProfile = (settings: EncoderSettings) => {
    studio.setEncoder((current) => ({ ...current, ...settings }))
    setPreset(settings.qualityPreset === 'quality' ? 'Quality' : settings.qualityPreset === 'balanced' ? 'Balanced' : 'Low latency')
    toast.success('Shared compatibility profile applied to the master encoder')
  }

  const goVerticalLive = async () => {
    if (!verticalDestinations.length) {
      toast.error('Enable at least one vertical destination in Outputs')
      return false
    }
    const missingUrls = verticalDestinations.filter((destination) => !/^rtmps?:\/\//i.test(destination.serverUrl))
    if (missingUrls.length) {
      toast.error(`Set the server URL for ${missingUrls.map((item) => item.name).join(', ')} — these platforms issue it per account or event`)
      setRightTab('outputs')
      return false
    }
    if (verticalMissingKeys.length) {
      toast.error(`Add stream keys for ${verticalMissingKeys.map((item) => item.name).join(', ')}`)
      return false
    }
    return verticalStream.startVertical(verticalDestinations, streamKeys, verticalBitrate, autoReconnect)
  }

  const goLive = async () => {
    if (!mainDestinations.length) {
      toast.error('Enable at least one destination')
      return false
    }
    const missingUrls = mainDestinations.filter((destination) => !/^rtmps?:\/\//i.test(destination.serverUrl))
    if (missingUrls.length) {
      toast.error(`Set the server URL for ${missingUrls.map((item) => item.name).join(', ')} — these platforms issue it per account or event`)
      setMultiOpen(false)
      setRightTab('outputs')
      return false
    }
    if (compatibilityIssues.length) {
      toast.error(compatibilityIssues[0])
      setMultiOpen(false)
      setRightTab('outputs')
      return false
    }
    if (missingKeys.length) {
      toast.error(`Add stream keys for ${missingKeys.map((item) => item.name).join(', ')}`)
      return false
    }
    const started = await native.startNative(mainDestinations, streamKeys, autoReconnect)
    if (!started) return false
    // Destinations set to "both canvases" go live horizontal and vertical at once.
    if (vertical.enabled && verticalDestinations.length && !verticalStream.verticalLive && !verticalStream.verticalBusy) {
      await goVerticalLive()
    }
    setMultiOpen(false)
    return true
  }

  const endNativeStream = async () => {
    const stopped = await native.stopNative()
    // Both-canvas destinations started the vertical track alongside — stop it together.
    if (verticalStream.verticalLive || verticalStream.verticalBusy) await verticalStream.stopVertical()
    if (stopped) setStreamKeys({})
    return stopped
  }

  // ---- Automation rules (Aitum Rules equivalent) ----
  const ruleSnapshotRef = useRef<() => RuleSnapshot>(() => ({ activeSceneId: '', verticalActiveSceneId: '', streaming: false, recording: false, sources: [] }))
  ruleSnapshotRef.current = () => ({
    activeSceneId: programSceneId,
    verticalActiveSceneId: vertical.activeSceneId,
    streaming: native.nativeLive || verticalStream.verticalLive,
    recording: studio.recording,
    sources: studio.sources.map((source) => ({ id: source.id, muted: source.muted })),
  })
  const ruleExecutorRef = useRef<(action: RuleAction) => Promise<void>>(async () => undefined)
  ruleExecutorRef.current = async (action) => {
    switch (action.type) {
      case 'scene.switch': {
        if (!action.sceneId) return
        if (action.canvas === 'vertical') {
          if (vertical.scenes.some((scene) => scene.id === action.sceneId)) vertical.setActiveSceneId(action.sceneId)
        } else if (studio.scenes.some((scene) => scene.id === action.sceneId)) {
          switchScene(action.sceneId)
        }
        return
      }
      case 'layer.show': case 'layer.hide': case 'layer.toggle': {
        if (!action.layerId) return
        const track = action.canvas === 'vertical' ? vertical : studio
        const layer = track.scenes.flatMap((scene) => scene.layers).find((item) => item.id === action.layerId)
        if (!layer) return
        const visible = action.type === 'layer.toggle' ? !layer.visible : action.type === 'layer.show'
        track.patchLayerEverywhere(action.layerId, { visible })
        return
      }
      case 'source.mute': if (action.sourceId) studio.updateSource(action.sourceId, { muted: true }); return
      case 'source.unmute': if (action.sourceId) studio.updateSource(action.sourceId, { muted: false }); return
      case 'source.volume': if (action.sourceId) studio.updateSource(action.sourceId, { volume: Math.max(0, Math.min(100, action.volume ?? 72)) }); return
      case 'record.start': if (!studio.recording) await studio.startRecording(); return
      case 'record.stop': if (studio.recording) await studio.stopRecording(); return
      case 'stream.start': if (!native.nativeLive && !native.nativeBusy) await goLive(); return
      case 'stream.stop': if (native.nativeLive) await endNativeStream(); return
      case 'notify': toast.info(action.message ?? 'Rule fired'); return
      case 'wait': return
    }
  }
  const rulesEngine = useRules(
    useCallback(() => ruleSnapshotRef.current(), []),
    useCallback((action: RuleAction) => ruleExecutorRef.current(action), []),
  )
  const projectExtras = useMemo(() => ({
    getExtras: () => ({ verticalScenes: vertical.scenes, verticalActiveSceneId: vertical.activeSceneId, rules: rulesEngine.rules }),
    restoreExtras: (snapshot: import('./project').ProjectSnapshot) => {
      if (snapshot.verticalScenes?.length) vertical.restoreScenes(snapshot.verticalScenes, snapshot.verticalActiveSceneId)
      if (snapshot.rules?.length) rulesEngine.setRules(snapshot.rules)
    },
  }), [vertical, rulesEngine])
  const project = useProjectManager(baseStudio, projectName, setProjectName, projectExtras)

  // Rule triggers: stream / record / scene / chat / destination transitions.
  const rulePrevRef = useRef({ streaming: native.nativeLive || verticalStream.verticalLive, recording: studio.recording, sceneId: programSceneId, verticalSceneId: vertical.activeSceneId, chatCount: platforms.messages.length })
  useEffect(() => {
    const previous = rulePrevRef.current
    const streaming = native.nativeLive || verticalStream.verticalLive
    const now = Date.now()
    const emit = window.syrudasNative?.sendRemoteEvent
    if (streaming !== previous.streaming) {
      rulesEngine.dispatch({ type: streaming ? 'stream.started' : 'stream.stopped', at: now })
      emit?.(streaming ? 'stream.started' : 'stream.stopped', {})
    }
    if (studio.recording !== previous.recording) {
      rulesEngine.dispatch({ type: studio.recording ? 'record.started' : 'record.stopped', at: now })
      emit?.(studio.recording ? 'record.started' : 'record.stopped', {})
    }
    if (programSceneId !== previous.sceneId) {
      rulesEngine.dispatch({ type: 'scene.changed', sceneId: programSceneId, at: now })
      emit?.('scene.changed', { sceneId: programSceneId, canvas: 'main' })
    }
    if (vertical.activeSceneId !== previous.verticalSceneId) {
      rulesEngine.dispatch({ type: 'scene.changed', sceneId: vertical.activeSceneId, at: now })
      emit?.('scene.changed', { sceneId: vertical.activeSceneId, canvas: 'vertical' })
    }
    if (platforms.messages.length > previous.chatCount) {
      for (const message of platforms.messages.slice(previous.chatCount)) rulesEngine.dispatch({ type: 'chat.keyword', messageText: message.text, at: now })
    }
    rulePrevRef.current = { streaming, recording: studio.recording, sceneId: programSceneId, verticalSceneId: vertical.activeSceneId, chatCount: platforms.messages.length }
  })
  const ruleHealthPrevRef = useRef<Record<string, string>>({})
  useEffect(() => {
    const health = [...(native.nativeStatus.destinationHealth ?? []), ...(verticalStream.verticalStatus.destinationHealth ?? [])]
    const now = Date.now()
    const emit = window.syrudasNative?.sendRemoteEvent
    for (const item of health) {
      const previous = ruleHealthPrevRef.current[item.id]
      if (previous === 'live' && (item.state === 'offline' || item.state === 'reconnecting')) {
        rulesEngine.dispatch({ type: 'destination.offline', at: now })
        emit?.('destination.offline', { destinationId: item.id, name: item.name })
      }
      if ((previous === 'offline' || previous === 'reconnecting') && item.state === 'live') {
        rulesEngine.dispatch({ type: 'destination.recovered', at: now })
        emit?.('destination.recovered', { destinationId: item.id, name: item.name })
      }
      ruleHealthPrevRef.current[item.id] = item.state
    }
  })

  const remoteCommandRef = useRef<(command: { action: string; payload: { sceneId?: string; canvas?: 'main' | 'vertical'; sourceId?: string; layerId?: string; visible?: boolean; volume?: number; mixMain?: boolean; mixVertical?: boolean; mixVod?: boolean } }, respond: (result: unknown) => void) => void>(() => undefined)
  remoteCommandRef.current = (command, respond) => {
    void (async () => {
      const { action, payload } = command
      const sceneList = () => ({
        ok: true,
        scenes: [
          ...studio.scenes.map((scene) => ({ id: scene.id, name: scene.name, active: scene.id === programSceneId, canvas: 'main' as const, layers: scene.layers.length })),
          ...vertical.scenes.map((scene) => ({ id: scene.id, name: scene.name, active: scene.id === vertical.activeSceneId, canvas: 'vertical' as const, layers: scene.layers.length })),
        ],
      })
      if (action === 'status.get') return { ok: true, name: projectName, recording: studio.recording, streaming: native.nativeLive, verticalStreaming: verticalStream.verticalLive, canvas: canvasTrack, scenes: sceneList().scenes }
      if (action === 'scene.list') return sceneList()
      if (action === 'stats.get') return {
        ok: true,
        main: { state: native.nativeStatus.state, fps: native.nativeStatus.fps, bitrate: native.nativeStatus.bitrate, speed: native.nativeStatus.speed, encoder: native.nativeStatus.encoderName, outputs: native.nativeStatus.destinationHealth ?? [] },
        vertical: { state: verticalStream.verticalStatus.state, fps: verticalStream.verticalStatus.fps, bitrate: verticalStream.verticalStatus.bitrate, outputs: verticalStream.verticalStatus.destinationHealth ?? [] },
        recording: { active: studio.recording, elapsedSeconds: studio.recordingElapsed },
        renderFps,
        rules: rulesEngine.rules.filter((rule) => rule.enabled).length,
      }
      if (action === 'scene.select') {
        const verticalTarget = payload.canvas === 'vertical'
        const track = verticalTarget ? vertical.scenes : studio.scenes
        if (!track.some((scene) => scene.id === payload.sceneId)) return { ok: false, error: 'Scene not found', code: 'scene_not_found' }
        if (verticalTarget) vertical.setActiveSceneId(payload.sceneId!)
        else switchScene(payload.sceneId!)
        // State-complete response: the caller gets the resulting scene list, no re-fetch needed.
        return { ok: true, selectedScene: payload.sceneId, canvas: verticalTarget ? 'vertical' : 'main', scenes: sceneList().scenes }
      }
      if (action === 'transition.take') { takeTransition(); return { ok: true, accepted: true } }
      if (action === 'record.start') { if (studio.recording) return { ok: false, error: 'Recording is already running', code: 'already_running' }; const ok = await studio.startRecording(); return { ok, accepted: ok, ...(ok ? {} : { error: 'Recording could not start', code: 'start_failed' }) } }
      if (action === 'record.stop') { if (!studio.recording) return { ok: false, error: 'Recording is not running', code: 'not_running' }; const ok = await studio.stopRecording(); return { ok, ...(ok ? {} : { error: 'Recording did not finalize cleanly', code: 'finalize_failed' }) } }
      if (action === 'stream.start') { if (native.nativeLive) return { ok: false, error: 'Stream is already running', code: 'already_running' }; const ok = await goLive(); return { ok, ...(ok ? {} : { error: 'The stream could not start', code: 'start_failed' }) } }
      if (action === 'stream.stop') { if (!native.nativeLive && !native.nativeBusy) return { ok: false, error: 'Streaming is not running', code: 'not_running' }; const ok = await endNativeStream(); return { ok, ...(ok ? {} : { error: 'The stream did not stop cleanly', code: 'stop_failed' }) } }
      if (action === 'audio.get') return { ok: true, sources: studio.sources.map((source) => ({ id: source.id, name: source.name, type: source.type, volume: source.volume, muted: source.muted, connected: source.status === 'connected', buses: [source.mixMain === false ? null : 'main', source.mixVertical === false ? null : 'vertical', source.mixVod === false ? null : 'vod'].filter(Boolean) })) }
      if (action === 'audio.mute') {
        const target = studio.sources.find((source) => source.id === (payload.sourceId || 'mic-1'))
        if (!target) return { ok: false, error: 'Source not found', code: 'source_not_found' }
        studio.updateSource(target.id, { muted: !target.muted })
        return { ok: true, sourceId: target.id, muted: !target.muted }
      }
      if (action === 'audio.volume') {
        const target = studio.sources.find((source) => source.id === payload.sourceId)
        if (!target) return { ok: false, error: 'Source not found', code: 'source_not_found' }
        if (typeof payload.volume !== 'number') return { ok: false, error: 'Provide a volume between 0 and 100', code: 'invalid_volume' }
        studio.updateSource(target.id, { volume: payload.volume })
        return { ok: true, sourceId: target.id, volume: payload.volume }
      }
      if (action === 'audio.buses') {
        const target = studio.sources.find((source) => source.id === payload.sourceId)
        if (!target) return { ok: false, error: 'Source not found', code: 'source_not_found' }
        if (typeof payload.mixMain !== 'boolean' && typeof payload.mixVertical !== 'boolean' && typeof payload.mixVod !== 'boolean') return { ok: false, error: 'Provide mixMain, mixVertical, and/or mixVod as booleans', code: 'missing_bus' }
        const mixMain = payload.mixMain ?? (target.mixMain !== false)
        const mixVertical = payload.mixVertical ?? (target.mixVertical !== false)
        const mixVod = payload.mixVod ?? (target.mixVod !== false)
        if (!mixMain && !mixVertical && !mixVod) return { ok: false, error: 'A source must feed at least one mix bus — use audio.mute to silence it everywhere', code: 'invalid_buses' }
        studio.updateSource(target.id, { mixMain, mixVertical, mixVod })
        return { ok: true, sourceId: target.id, mixMain, mixVertical, mixVod, buses: [mixMain ? 'main' : null, mixVertical ? 'vertical' : null, mixVod ? 'vod' : null].filter(Boolean) }
      }
      if (action === 'layer.visibility') {
        if (!payload.layerId) return { ok: false, error: 'Provide a layerId', code: 'missing_layer' }
        const verticalLayer = payload.canvas === 'vertical'
        const track = verticalLayer ? vertical.scenes : studio.scenes
        const layer = track.flatMap((scene) => scene.layers).find((item) => item.id === payload.layerId)
        if (!layer) return { ok: false, error: 'Layer not found', code: 'layer_not_found' }
        const visible = typeof payload.visible === 'boolean' ? payload.visible : !layer.visible
        ;(verticalLayer ? vertical.patchLayerEverywhere : studio.patchLayerEverywhere)(payload.layerId, { visible })
        return { ok: true, layerId: payload.layerId, visible }
      }
      return { ok: false, error: 'Unsupported command', code: 'unsupported_command' }
    })().then(respond).catch((error: unknown) => respond({ ok: false, error: error instanceof Error ? error.message : 'Studio command failed' }))
  }
  useEffect(() => window.syrudasNative?.onRemoteCommand((command, respond) => remoteCommandRef.current(command, respond)), [])
  useEffect(() => {
    if (!studio.scenes.some((scene) => scene.id === programSceneId)) setProgramSceneId(studio.activeSceneId)
  }, [programSceneId, studio.activeSceneId, studio.scenes])

  useEffect(() => {
    localStorage.setItem('emit-hotkeys', JSON.stringify(hotkeys))
    void window.syrudasNative?.updateHotkeys(hotkeys).then((result) => {
      if (!result.ok) toast.error(`Some shortcuts are already used by another application: ${result.failures?.map((action) => hotkeyLabels[action] ?? action).join(', ')}`)
    })
  }, [hotkeys])
  useEffect(() => {
    if (!window.syrudasNative) return
    return window.syrudasNative.onHotkey((action) => {
      if (action.startsWith('scene-')) {
        const scene = studio.scenes[Number(action.slice(6)) - 1]
        if (scene) switchScene(scene.id)
      } else if (action === 'transition') takeTransition()
      else if (action === 'record') { if (studio.recording) studio.stopRecording(); else studio.startRecording() }
      else if (action === 'mute') {
        // The hotkey targets "the" microphone: prefer the connected mic source
        // (device-picked mics are not always mic-1).
        const microphoneSource = studio.sources.find((source) => source.type === 'microphone' && source.status === 'connected') ?? studio.sources.find((source) => source.id === 'mic-1')
        if (microphoneSource) studio.updateSource(microphoneSource.id, { muted: !microphoneSource.muted })
      } else if (action === 'stream') {
        if (native.nativeLive) void endNativeStream()
        else setMultiOpen(true)
      }
    })
  })

  const saveCustomDestination = () => {
    if (!customName.trim() || !customUrl.startsWith('rtmp')) {
      toast.error('Enter a destination name and a valid RTMP or RTMPS URL')
      return
    }
    studio.addDestination(customName.trim(), customUrl)
    setCustomName('')
    setCustomUrl('rtmp://')
    setCustomOpen(false)
    toast.success('Custom output added')
  }

  const layerIcon = (type: LayerType) => {
    const icons = { camera: Camera, screen: MonitorUp, text: Type, image: Image, chat: MessageSquareText, timer: Timer, shape: Shapes, media: FileVideo, alert: Radio, browser: Globe2, game: Gamepad2 }
    const Icon = icons[type]
    return <Icon size={14} />
  }

  return (
    <div className="emit-app">
      <header className="topbar" data-tour="topbar">
        <div className="brand-block">
          <div className="brand-mark"><BrandMark /></div>
          <span className="wordmark">SYRUDAS</span>
          <span className="edition">STUDIO</span>
        </div>
        <div className="project-block">
          <span className="project-label">PROJECT</span>
          <input value={projectName} onChange={(event) => setProjectName(event.target.value)} aria-label="Project name" />
          <span className="saved-state"><Check size={12} /> Saved locally</span>
        </div>
        <nav className="main-nav" aria-label="Studio views" data-tour="main-nav">
          <button className={view === 'studio' ? 'active' : ''} onClick={() => setView('studio')}><Grid2X2 size={15} /> Studio</button>
          <button className={view === 'recordings' ? 'active' : ''} onClick={() => setView('recordings')}><FileVideo size={15} /> Recordings <span>{studio.recordings.length}</span></button>
        </nav>
        <div className="top-actions">
          <div className="history-actions">
            <IconButton label="Undo (Ctrl+Z)" onClick={studio.undo} disabled={!studio.canUndo}><Undo2 size={17} /></IconButton>
            <IconButton label="Redo (Ctrl+Shift+Z)" onClick={studio.redo} disabled={!studio.canRedo}><Redo2 size={17} /></IconButton>
          </div>
          <IconButton label="Project, extensions, and remote control" onClick={() => setProjectOpen(true)}><FolderOpen size={18} /></IconButton>
          <button className="setup-button" title="Quick setup — guided first-run wizard" onClick={() => setSetupOpen(true)}><Sparkles size={15} /> Quick setup</button>
          <IconButton label="Help and shortcuts" onClick={() => setHelpOpen(true)}><CircleHelp size={18} /></IconButton>
          <IconButton label="Guided tour — walk through the interface" onClick={() => setTourOpen(true)}><GraduationCap size={18} /></IconButton>
          <button className={`record-button ${studio.recording ? 'recording' : ''}`} disabled={studio.busy} onClick={studio.recording ? studio.stopRecording : studio.startRecording}>
            {studio.recording ? <Square size={13} fill="currentColor" /> : <span className="record-dot" />}
            {studio.recording ? formatTime(studio.recordingElapsed) : 'Record'}
          </button>
          {window.syrudasNative?.virtualCameraAvailable && (
            <button
              className={`vcam-button ${virtualCamera.state === 'live' ? 'vcam-live' : ''}`}
              title={virtualCamera.installed === false ? 'Install the virtual camera device (one-time, needs admin)' : 'Send the program output to apps as a webcam (Syrudas Virtual Camera)'}
              onClick={async () => {
                if (virtualCamera.state === 'live' || virtualCamera.state === 'starting') { await virtualCamera.stop(); return }
                if (virtualCamera.installed === false) { await virtualCamera.install(); return }
                await virtualCamera.start()
              }}
            >
              <Webcam size={15} /> {virtualCamera.state === 'live' ? 'VCam on' : virtualCamera.state === 'starting' ? 'Starting…' : virtualCamera.installed === false ? 'Install vcam' : 'Virtual cam'}
            </button>
          )}
          <button className={`multi-button ${native.nativeLive ? 'native-live' : ''}`} data-tour="multi-button" onClick={() => setMultiOpen(true)}><Radio size={16} /> {native.nativeLive ? 'LIVE' : native.nativeStatus.state === 'starting' ? 'Starting…' : native.nativeStatus.state === 'stopping' ? 'Stopping…' : 'Go Live'} <ChevronDown size={14} /></button>
        </div>
      </header>

      {view === 'recordings' ? (
        <main className="recordings-page">
          <div className="recordings-heading">
            <div><span className="eyebrow">LOCAL LIBRARY</span><h1>Your recordings</h1><p>Program output, encoded and ready to take anywhere.</p></div>
            <button className="primary-action" onClick={recordFromLibrary}><span className="record-dot" /> New recording</button>
          </div>
          {studio.recordings.length ? (
            <div className="recording-grid">
              {studio.recordings.map((item) => (
                <article className="recording-card" key={item.id}>
                  <div className="recording-preview"><Clapperboard size={36} /><span>{item.extension.toUpperCase()}</span><small>{formatTime(item.duration)}</small></div>
                  <div className="recording-info"><h2>{item.name}</h2><p>{formatSize(item.size)} · {new Date(item.createdAt).toLocaleDateString()}</p>
                    {item.url ? <a href={item.url} download={`${item.name}.${item.extension}`}><Download size={16} /> Download recording</a> : <button className="recording-open" onClick={() => void studio.revealRecording(item.path)}><Download size={16} /> Reveal in folder</button>}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="empty-recordings">
              <div className="empty-icon"><FileVideo size={34} /></div><h2>No recordings yet</h2>
              <p>Record your program canvas and your finished files will appear here, ready to download.</p>
              <button className="primary-action" onClick={recordFromLibrary}><Video size={16} /> Start your first recording</button>
            </div>
          )}
          <div className="library-note"><Lock size={14} /> {native.nativeAvailable ? 'Native recordings remain at your chosen file paths; this library tracks the current app session. Browser recordings must be downloaded to keep.' : 'Browser recordings stay in this session. Download anything you want to keep.'}</div>
        </main>
      ) : (
        <main className="studio-layout">
          <aside className="left-panel" data-tour="left-panel">
            <div className="left-tabs">
              <button className={leftTab === 'scenes' ? 'active' : ''} onClick={() => setLeftTab('scenes')}><Layers3 size={15} /> Scenes</button>
              <button className={leftTab === 'sources' ? 'active' : ''} onClick={() => setLeftTab('sources')}><AudioLines size={15} /> Sources</button>
            </div>
            {leftTab === 'scenes' ? (
              <>
                <section className="scenes-section">
                  <PanelLabel action={<IconButton label="Add scene" onClick={trackAddScene}><Plus size={15} /></IconButton>}>{isVertical ? 'SCENES · 9:16' : 'SCENES'}</PanelLabel>
                  <div className="scene-list">
                    {trackScenes.map((scene, index) => (
                      <div className={`scene-item ${scene.id === trackActiveSceneId ? 'active' : ''}`} key={scene.id}>
                        <button className="scene-select" onClick={() => trackSwitchScene(scene.id)} onDoubleClick={() => { setRenamingSceneId(scene.id); setSceneRenameValue(scene.name) }}>
                          <div className={`scene-thumbnail ${isVertical ? 'portrait' : ''}`} style={{ background: scene.backgroundImage ? `linear-gradient(130deg, rgba(8,13,17,.1), rgba(8,13,17,.7)), url(${scene.backgroundImage}) center/cover` : scene.background }}>
                            <span>{String(index + 1).padStart(2, '0')}</span>
                            <div className="thumb-lines"><i /><i /></div>
                            {!isVertical && scene.id === programSceneId && <b>PROGRAM</b>}
                            {isVertical && verticalStream.verticalLive && scene.id === vertical.activeSceneId && <b>LIVE</b>}
                          </div>
                          {renamingSceneId === scene.id ? (
                            <input
                              className="scene-rename" value={sceneRenameValue} autoFocus aria-label="Scene name"
                              onChange={(event) => setSceneRenameValue(event.target.value)}
                              onClick={(event) => event.stopPropagation()}
                              onDoubleClick={(event) => event.stopPropagation()}
                              onBlur={commitSceneRename}
                              onKeyDown={(event) => { if (event.key === 'Enter') commitSceneRename(); if (event.key === 'Escape') setRenamingSceneId(null) }}
                            />
                          ) : (
                            <span className="scene-name" title="Double-click to rename">{scene.name}</span>
                          )}
                        </button>
                        <div className="scene-actions">
                          <button aria-label={`Move ${scene.name} up`} title="Move up" disabled={index === 0} onClick={() => trackReorderScene(scene.id, -1)}><ArrowUp size={12} /></button>
                          <button aria-label={`Move ${scene.name} down`} title="Move down" disabled={index === trackScenes.length - 1} onClick={() => trackReorderScene(scene.id, 1)}><ArrowDown size={12} /></button>
                          <button aria-label={`Duplicate ${scene.name}`} title="Duplicate scene" onClick={() => trackDuplicateScene(scene.id)}><Copy size={12} /></button>
                          <button aria-label={`Delete ${scene.name}`} title="Delete scene" onClick={() => confirmDeleteScene(scene.id, scene.name)}><Trash2 size={12} /></button>
                        </div>
                      </div>
                    ))}
                  </div>
                  <button className="add-scene-button" onClick={trackAddScene}><Plus size={15} /> Add {isVertical ? 'vertical ' : ''}scene</button>
                </section>
                <section className="layers-section">
                  <PanelLabel action={<span className="count-badge">{trackActiveScene.layers.length}</span>}>IN THIS SCENE</PanelLabel>
                  <div className="layer-list">
                    {[...trackActiveScene.layers].reverse().map((layer) => (
                      <ContextMenu key={layer.id}>
                        <ContextMenuTrigger asChild>
                          <div className={`layer-row ${layer.id === trackSelectedLayerId ? 'active' : ''} ${!layer.visible ? 'muted' : ''}`} onContextMenu={() => trackSetSelectedLayerId(layer.id)}>
                            <button className="layer-select" onClick={() => trackSetSelectedLayerId(layer.id)}>{layerIcon(layer.type)}<span>{layer.name}</span></button>
                            <button aria-label={`${layer.visible ? 'Hide' : 'Show'} ${layer.name}`} onClick={() => trackUpdateLayer(layer.id, { visible: !layer.visible })}>{layer.visible ? <Eye size={13} /> : <EyeOff size={13} />}</button>
                          </div>
                        </ContextMenuTrigger>
                        <ContextMenuContent>
                          <ContextMenuItem onSelect={() => trackUpdateLayer(layer.id, { visible: !layer.visible })}>{layer.visible ? 'Hide layer' : 'Show layer'}</ContextMenuItem>
                          <ContextMenuItem onSelect={() => trackUpdateLayer(layer.id, { locked: !layer.locked })}>{layer.locked ? 'Unlock layer' : 'Lock layer'}</ContextMenuItem>
                          <ContextMenuSeparator />
                          <ContextMenuItem onSelect={() => trackReorderLayer(layer.id, 1)}>Move up</ContextMenuItem>
                          <ContextMenuItem onSelect={() => trackReorderLayer(layer.id, -1)}>Move down</ContextMenuItem>
                          {!isVertical && <ContextMenuItem onSelect={() => { studio.copyLayer(layer.id); studio.pasteLayer() }}>Duplicate</ContextMenuItem>}
                          <ContextMenuSeparator />
                          <ContextMenuItem variant="destructive" onSelect={() => trackDeleteLayer(layer.id)}>Delete layer</ContextMenuItem>
                        </ContextMenuContent>
                      </ContextMenu>
                    ))}
                  </div>
                  <div className="quick-add" data-tour="quick-add">
                    <button onClick={addTrackCameraLayer}><Camera size={16} /><span>Camera</span></button>
                    <button onClick={addTrackCaptureLayer}><MonitorUp size={16} /><span>Capture</span></button>
                    <button onClick={addText}><Type size={16} /><span>Text</span></button>
                    <button onClick={() => fileRef.current?.click()}><Image size={16} /><span>Image</span></button>
                  </div>
                </section>
              </>
            ) : (
              <section className="sources-section">
                <PanelLabel action={<IconButton label="Add media source" onClick={() => openCapture('screen')}><Plus size={15} /></IconButton>}>MEDIA DEVICES</PanelLabel>
                <p className="panel-intro">Select exact displays, windows, cameras, and inputs.</p>
                {studio.sources.map((source) => {
                  const kind = source.type === 'camera' ? 'camera' : source.type === 'microphone' || source.type === 'audio' || source.type === 'app-audio' ? 'audio' : source.type === 'window' ? 'window' : 'screen'
                  const isBuiltIn = ['camera-1', 'screen-1', 'mic-1'].includes(source.id)
                  const replaceSource = () => { if (source.type === 'media') mediaFileRef.current?.click(); else if (source.type === 'app-audio') openCapture('audio'); else openCapture(kind) }
                  return <div className="source-card" key={source.id}>
                    <div className="source-card-top">
                      <div className="source-icon">{source.type === 'camera' ? <Camera size={18} /> : source.type === 'media' ? <FileVideo size={18} /> : source.type === 'screen' || source.type === 'window' ? <MonitorUp size={18} /> : source.type === 'app-audio' ? <AudioLines size={18} /> : <Mic size={18} />}</div>
                      <div>
                        {renamingSourceId === source.id ? (
                          <input
                            className="source-rename" value={sourceRenameValue} autoFocus aria-label="Source name"
                            onChange={(event) => setSourceRenameValue(event.target.value)}
                            onBlur={commitSourceRename}
                            onKeyDown={(event) => { if (event.key === 'Enter') commitSourceRename(); if (event.key === 'Escape') setRenamingSourceId(null) }}
                          />
                        ) : (
                          <h3 onDoubleClick={() => { setRenamingSourceId(source.id); setSourceRenameValue(source.name) }} title="Double-click to rename">{source.name}</h3>
                        )}
                        <span className={source.status === 'connected' ? 'source-online' : ''}>{source.status === 'connected' ? 'Connected' : 'Available'}</span>
                      </div>
                    </div>
                    <p>{source.detail}</p>
                    {source.status === 'connected' ? (
                      <div className="source-actions">
                        {kind !== 'audio' && <button className="primary" onClick={() => studio.addSourceToScene(source.id)}>Add to scene <Plus size={13} /></button>}
                        <button onClick={replaceSource} title={source.type === 'media' ? 'Pick a different media file' : 'Connect a different device to this slot'}><RefreshCw size={13} /> Replace</button>
                        <button onClick={() => studio.removeSource(source.id)}><Trash2 size={13} /> {isBuiltIn ? 'Disconnect' : 'Remove'}</button>
                      </div>
                    ) : (
                      <button onClick={() => openCapture(kind)}>Connect source <Plus size={13} /></button>
                    )}
                  </div>
                })}
                <button className="add-scene-button" onClick={() => openCapture('screen')}><Plus size={15} /> Add capture device</button>
                <button className="add-scene-button" onClick={() => mediaFileRef.current?.click()}><FileVideo size={15} /> Add video or audio file</button>
                <div className="source-note"><Lock size={13} /><p>Capture runs locally. Nothing is uploaded by connecting a source.</p></div>
              </section>
            )}
          </aside>

          <section className="workspace">
            <div className="workspace-toolbar" data-tour="workspace-toolbar">
              <div className="canvas-track-switch" role="tablist" aria-label="Canvas track">
                <button className={!isVertical ? 'active' : ''} onClick={() => setCanvasTrack('main')}><MonitorUp size={14} /> 16:9</button>
                <button className={isVertical ? 'active' : ''} onClick={() => setCanvasTrack('vertical')}><Smartphone size={14} /> 9:16 {verticalStream.verticalLive && <span className="track-live-dot" />}</button>
              </div>
              <div className="program-title"><span className="program-dot" /> {isVertical ? 'VERTICAL' : 'PROGRAM'} <b>{isVertical ? vertical.activeScene.name : programScene.name}</b></div>
              <div className="canvas-tools">
                {!isVertical && <button className={studioMode ? 'active' : ''} onClick={() => { setStudioMode(!studioMode); if (studioMode) studio.setActiveSceneId(programSceneId) }}><Clapperboard size={14} /> Studio Mode</button>}
                <button className={showSafe ? 'active' : ''} onClick={() => setShowSafe(!showSafe)}><Grid2X2 size={14} /> Safe areas</button>
                <span>{isVertical ? vertical.resolution.replace('x', ' × ') : studio.encoder.resolution.replace('x', ' × ')}</span>
                <IconButton label="Fullscreen program" onClick={() => void stageRef.current?.requestFullscreen()}><Expand size={16} /></IconButton>
              </div>
            </div>
            {isVertical ? (
              <div className="stage" data-tour="stage">
                <div className="stage-ambient" />
                <div className="program-stage" ref={stageRef}><StudioCanvas
                  canvasRef={verticalCanvasRef} scene={vertical.activeScene} sources={studio.sources} encoder={studio.encoder}
                  logicalWidth={vertical.logicalWidth} logicalHeight={vertical.logicalHeight} outputResolution={vertical.resolution}
                  selectedLayerId={vertical.selectedLayerId} showSafe={showSafe} onSelect={vertical.setSelectedLayerId}
                  onUpdate={(id, patch) => vertical.updateLayer(id, patch)} onBeginChange={() => undefined} onEndChange={() => undefined}
                  onLayerAction={canvasLayerAction} onAddLayer={canvasAddLayer}
                  chatMessages={platforms.messages} alerts={platforms.displayedAlerts} browserFrames={browserSources.frames}
                  gameFrames={gameCapture.frames}
                /></div>
              </div>
            ) : (
            <div className={`stage ${studioMode ? 'studio-mode' : ''} ${transitioning ? 'is-transitioning' : ''}`} data-tour="stage">
              <div className="stage-ambient" />
              {studioMode && <div className="preview-stage"><div className="stage-pane-label">PREVIEW <b>{studio.activeScene.name}</b></div><StudioCanvas
                canvasRef={previewCanvasRef} scene={studio.activeScene} sources={studio.sources} encoder={studio.encoder}
                selectedLayerId={studio.selectedLayerId} showSafe={showSafe} onSelect={studio.setSelectedLayerId}
                onUpdate={studio.updateLayer} onBeginChange={studio.beginLayerChange} onEndChange={studio.endLayerChange}
                onLayerAction={canvasLayerAction} onAddLayer={canvasAddLayer}
                chatMessages={platforms.messages} alerts={platforms.displayedAlerts} browserFrames={browserSources.frames}
                gameFrames={gameCapture.frames}
              /></div>}
              <div className="program-stage" ref={stageRef}>{studioMode && <div className="stage-pane-label"><span className="program-dot" /> PROGRAM <b>{programScene.name}</b></div>}<StudioCanvas
                canvasRef={canvasRef} scene={studioMode ? programScene : studio.activeScene} sources={studio.sources} encoder={studio.encoder}
                selectedLayerId={studioMode ? null : studio.selectedLayerId} showSafe={showSafe} onSelect={studio.setSelectedLayerId}
                onUpdate={studio.updateLayer} onBeginChange={studio.beginLayerChange} onEndChange={studio.endLayerChange} statsRef={renderStatsRef}
                onLayerAction={canvasLayerAction} onAddLayer={canvasAddLayer}
                chatMessages={platforms.messages} alerts={platforms.displayedAlerts} browserFrames={browserSources.frames}
                gameFrames={gameCapture.frames}
              /></div>
            </div>
            )}
            <div className="transition-bar" data-tour="transition-bar">
              <div><MousePointer2 size={14} /><span>{isVertical ? 'Portrait 9:16 canvas · independent scenes and outputs' : studioMode ? 'Prepare preview, then transition to program' : 'Drag to move · edges to resize · Alt+edge to crop · right-click for options'}</span></div>
              <div className="transition-controls"><span>TRANSITION</span>
                {(['Cut', 'Fade'] as const).map((item) => <button key={item} className={transition === item ? 'active' : ''} onClick={() => setTransition(item)}>{item === 'Cut' ? <Zap size={13} /> : <Sparkles size={13} />}{item}</button>)}
                {transition === 'Fade' && <select className="transition-duration" aria-label="Transition duration" value={transitionDuration} onChange={(event) => setTransitionDuration(Number(event.target.value))}><option value={150}>150 ms</option><option value={300}>300 ms</option><option value={600}>600 ms</option><option value={1000}>1 second</option></select>}
                {studioMode && <button className="take-transition" disabled={transitioning || programSceneId === studio.activeSceneId} onClick={() => takeTransition()}><Clapperboard size={13} /> Transition</button>}
              </div>
            </div>
            <AudioMixer sources={studio.sources} levels={studio.audioLevels} outputDevices={studio.audioOutputDevices} outputDeviceId={studio.audioOutputId} onOutputDeviceChange={studio.chooseAudioOutput} onAdd={() => openCapture('audio')} onUpdate={studio.updateSource} onRemove={studio.removeSource} />
          </section>

          <aside className="right-panel">
            <div className="right-tabs" data-tour="right-tabs">
              <button className={rightTab === 'design' ? 'active' : ''} onClick={() => setRightTab('design')}><Shapes size={15} /> Design</button>
              <button className={rightTab === 'encoder' ? 'active' : ''} onClick={() => setRightTab('encoder')}><Gauge size={15} /> Video</button>
              <button className={rightTab === 'recording' ? 'active' : ''} onClick={() => setRightTab('recording')}><Video size={15} /> Record</button>
              <button className={rightTab === 'platform' ? 'active' : ''} onClick={() => setRightTab('platform')}><MessageSquareText size={15} /> Chat</button>
              <button className={rightTab === 'outputs' ? 'active' : ''} onClick={() => setRightTab('outputs')}><Radio size={15} /> Destinations</button>
              <button className={rightTab === 'rules' ? 'active' : ''} onClick={() => setRightTab('rules')}><Workflow size={15} /> Automation</button>
            </div>
            <div className="right-scroll">
              {rightTab === 'recording' && <RecordingPanel controller={productionRecording} nativeAvailable={native.nativeAvailable} encoders={native.nativeInfo?.encoders ?? []} />}
              {rightTab === 'platform' && <PlatformPanel controller={platforms} nativeAvailable={native.nativeAvailable} />}
              {rightTab === 'rules' && <RulesPanel rules={rulesEngine.rules} scenes={studio.scenes} verticalScenes={vertical.scenes} sources={studio.sources} onSave={rulesEngine.saveRule} onDelete={rulesEngine.deleteRule} onDuplicate={rulesEngine.duplicateRule} />}
              {rightTab === 'design' && (trackSelectedLayer ? (
                <>
                  <section className="property-section selection-heading">
                    <div className="selected-type">{layerIcon(trackSelectedLayer.type)}<input value={trackSelectedLayer.name} onChange={(event) => trackUpdateLayer(trackSelectedLayer.id, { name: event.target.value })} aria-label="Layer name" /></div>
                    <div className="property-actions">
                      <IconButton label={trackSelectedLayer.visible ? 'Hide layer' : 'Show layer'} onClick={() => trackUpdateLayer(trackSelectedLayer.id, { visible: !trackSelectedLayer.visible })}>{trackSelectedLayer.visible ? <Eye size={15} /> : <EyeOff size={15} />}</IconButton>
                      <IconButton label={trackSelectedLayer.locked ? 'Unlock layer' : 'Lock layer'} onClick={() => trackUpdateLayer(trackSelectedLayer.id, { locked: !trackSelectedLayer.locked })}>{trackSelectedLayer.locked ? <Lock size={15} /> : <Unlock size={15} />}</IconButton>
                      <IconButton label="Move layer up" onClick={() => trackReorderLayer(trackSelectedLayer.id, 1)}><ArrowUp size={15} /></IconButton>
                      <IconButton label="Move layer down" onClick={() => trackReorderLayer(trackSelectedLayer.id, -1)}><ArrowDown size={15} /></IconButton>
                      {!isVertical && <IconButton label="Duplicate layer with effects" onClick={() => { studio.copyLayer(trackSelectedLayer.id); studio.pasteLayer() }}><Copy size={15} /></IconButton>}
                      <IconButton label="Delete layer" onClick={() => trackDeleteLayer(trackSelectedLayer.id)}><Trash2 size={15} /></IconButton>
                    </div>
                  </section>
                  {(trackSelectedLayer.type === 'camera' || trackSelectedLayer.type === 'screen') && (() => {
                    const matchingSources = studio.sources.filter((source) => source.status === 'connected' && (trackSelectedLayer.type === 'camera' ? source.type === 'camera' : source.type === 'screen' || source.type === 'window'))
                    const layerSource = studio.sources.find((source) => source.id === trackSelectedLayer.sourceId)
                    return (
                      <section className="property-section">
                        <PanelLabel>SOURCE</PanelLabel>
                        <label className="select-field"><span>Device feeding this layer</span>
                          <Select value={layerSource?.status === 'connected' ? layerSource.id : 'none'} onValueChange={(value) => trackUpdateLayer(trackSelectedLayer.id, { sourceId: value === 'none' ? undefined : value })}>
                            <SelectTrigger><SelectValue /></SelectTrigger>
                            <SelectContent>
                              <SelectItem value="none">No source — placeholder</SelectItem>
                              {matchingSources.map((source) => <SelectItem key={source.id} value={source.id}>{source.name}</SelectItem>)}
                            </SelectContent>
                          </Select>
                        </label>
                        <button className="text-action" onClick={() => openCapture(trackSelectedLayer.type === 'camera' ? 'camera' : 'screen')}><Plus size={13} /> Connect a new {trackSelectedLayer.type === 'camera' ? 'camera' : 'display or window'}</button>
                        <small className="setting-note">Swap which device fills this layer without rebuilding the scene.</small>
                      </section>
                    )
                  })()}
                  {trackSelectedLayer.type === 'game' && (
                    <section className="property-section">
                      <PanelLabel>GAME TARGET</PanelLabel>
                      <div className="filter-toggle-row"><span>Hook any fullscreen game</span><Switch aria-label="Hook any fullscreen game" checked={trackSelectedLayer.gameAnyFullscreen === true} onCheckedChange={(checked) => trackUpdateLayer(trackSelectedLayer.id, { gameAnyFullscreen: checked || undefined })} /></div>
                      {!trackSelectedLayer.gameAnyFullscreen && <div className="platform-form">
                        <label>Window title — partial match<input value={trackSelectedLayer.gameTitle ?? ''} onChange={(event) => trackUpdateLayer(trackSelectedLayer.id, { gameTitle: event.target.value })} placeholder="e.g. Elden Ring" /></label>
                        <label>Executable — most reliable<input value={trackSelectedLayer.gameExe ?? ''} onChange={(event) => trackUpdateLayer(trackSelectedLayer.id, { gameExe: event.target.value })} placeholder="game.exe" /></label>
                      </div>}
                      <small className="setting-note">Works in exclusive fullscreen — the hook reads the frame straight from the game's graphics pipeline. If the game's window never shows up in the capture dialog, enter its .exe name here and leave the title blank. Games running as administrator need Syrudas started as administrator too; anti-cheat titles block hooks entirely — use display capture for those.</small>
                    </section>
                  )}
                  {(trackSelectedLayer.type === 'text' || trackSelectedLayer.type === 'timer') && (
                    <section className="property-section">
                      <PanelLabel>CONTENT</PanelLabel>
                      <textarea className="text-editor" value={trackSelectedLayer.text ?? ''} onChange={(event) => trackUpdateLayer(trackSelectedLayer.id, { text: event.target.value })} rows={3} aria-label="Overlay text" />
                      {trackSelectedLayer.type === 'text' && <input className="full-input" value={trackSelectedLayer.subtext ?? ''} onChange={(event) => trackUpdateLayer(trackSelectedLayer.id, { subtext: event.target.value })} placeholder="Supporting text" />}
                      <FieldRow label="Alignment"><div className="alignment-buttons">
                        {(['left', 'center', 'right'] as const).map((align) => <button key={align} className={trackSelectedLayer.align === align ? 'active' : ''} onClick={() => trackUpdateLayer(trackSelectedLayer.id, { align })} aria-label={`Align ${align}`}>{align === 'left' ? <AlignLeft size={15} /> : align === 'center' ? <AlignCenter size={15} /> : <AlignRight size={15} />}</button>)}
                      </div></FieldRow>
                      <FieldRow label={`Size ${trackSelectedLayer.fontSize}`}><Slider value={[trackSelectedLayer.fontSize ?? 72]} onValueChange={([value]) => trackUpdateLayer(trackSelectedLayer.id, { fontSize: value })} min={12} max={200} /></FieldRow>
                      <FieldRow label="Color"><label className="color-field"><input type="color" value={trackSelectedLayer.textColor ?? '#f4f5f2'} onChange={(event) => trackUpdateLayer(trackSelectedLayer.id, { textColor: event.target.value })} /><span>{trackSelectedLayer.textColor}</span></label></FieldRow>
                    </section>
                  )}
                  {trackSelectedLayer.type === 'browser' && <section className="property-section">
                    <PanelLabel>BROWSER OVERLAY</PanelLabel>
                    <div className="platform-form"><label>HTTP or HTTPS URL<input value={trackSelectedLayer.src ?? ''} onChange={(event) => trackUpdateLayer(trackSelectedLayer.id, { src: event.target.value })} placeholder="https://your-overlay.example/widget" /></label></div>
                    <p className="setting-note">Rendered in an isolated offscreen window and drawn into the recorded program canvas. Browser audio, popups, Node access, and permissions are disabled.</p>
                    {browserSources.errors[trackSelectedLayer.id] && <small className="connection-detail error">{browserSources.errors[trackSelectedLayer.id]}</small>}
                  </section>}
                  <section className="property-section">
                    <PanelLabel>POSITION & SIZE</PanelLabel>
                    <div className="number-grid">
                      <NumberField label="X" value={trackSelectedLayer.x} onChange={(value) => trackUpdateLayer(trackSelectedLayer.id, { x: value })} />
                      <NumberField label="Y" value={trackSelectedLayer.y} onChange={(value) => trackUpdateLayer(trackSelectedLayer.id, { y: value })} />
                      <NumberField label="W" value={trackSelectedLayer.width} min={40} onChange={(value) => trackUpdateLayer(trackSelectedLayer.id, { width: value })} />
                      <NumberField label="H" value={trackSelectedLayer.height} min={40} onChange={(value) => trackUpdateLayer(trackSelectedLayer.id, { height: value })} />
                    </div>
                    <FieldRow label="Rotation"><input className="small-input" type="number" value={trackSelectedLayer.rotation} onChange={(event) => trackUpdateLayer(trackSelectedLayer.id, { rotation: Number(event.target.value) })} /></FieldRow>
                    <FieldRow label={`Opacity ${Math.round(trackSelectedLayer.opacity * 100)}%`}><Slider value={[trackSelectedLayer.opacity * 100]} onValueChange={([value]) => trackUpdateLayer(trackSelectedLayer.id, { opacity: value / 100 })} max={100} /></FieldRow>
                    {['shape', 'chat', 'camera'].includes(trackSelectedLayer.type) && <FieldRow label="Fill"><label className="color-field"><input type="color" value={trackSelectedLayer.backgroundColor ?? '#111820'} onChange={(event) => trackUpdateLayer(trackSelectedLayer.id, { backgroundColor: event.target.value })} /><span>{trackSelectedLayer.backgroundColor}</span></label></FieldRow>}
                  </section>
                  {['camera', 'screen', 'image', 'media', 'browser'].includes(trackSelectedLayer.type) && <LayerEffects layer={trackSelectedLayer} onUpdate={(patch) => trackUpdateLayer(trackSelectedLayer.id, patch)} />}
                  <section className="property-section add-widgets">
                    <PanelLabel>ADD TO SCENE</PanelLabel>
                    <div><button onClick={() => trackAddLayer('chat')}><MessageSquareText size={16} /> Chat</button><button onClick={() => trackAddLayer('timer')}><Timer size={16} /> Countdown</button><button onClick={() => trackAddLayer('shape')}><Shapes size={16} /> Shape</button><button onClick={() => trackAddLayer('alert')}><Radio size={16} /> Alerts</button></div>
                  </section>
                </>
              ) : (
                <div className="no-selection"><MousePointer2 size={28} /><h3>Select a layer</h3><p>Choose an element on the canvas or add something new.</p><div><button onClick={addText}><Type size={16} /> Text</button><button onClick={() => trackAddLayer('chat')}><MessageSquareText size={16} /> Chat</button><button onClick={() => trackAddLayer('shape')}><Shapes size={16} /> Shape</button><button onClick={() => trackAddLayer('browser')}><Globe2 size={16} /> Browser</button></div></div>
              ))}
              {rightTab === 'design' && !trackSelectedLayer && !isVertical && <ThemePacks onApply={studio.applyTheme} />}

              {rightTab === 'encoder' && (
                <>
                  <section className="property-section">
                    <PanelLabel>ENCODING PRESET</PanelLabel>
                    <div className="preset-grid">{['Quality', 'Balanced', 'Low latency'].map((item) => <button key={item} className={preset === item ? 'active' : ''} onClick={() => applyPreset(item)}>{item === 'Quality' ? <Sparkles size={15} /> : item === 'Balanced' ? <Activity size={15} /> : <Zap size={15} />}<span>{item}</span>{preset === item && <Check size={12} />}</button>)}</div>
                  </section>
                  <section className="property-section">
                    <PanelLabel>VIDEO</PanelLabel>
                    <label className="select-field"><span>Resolution</span><Select value={studio.encoder.resolution} onValueChange={(value: EncoderSettings['resolution']) => studio.setEncoder((current) => ({ ...current, resolution: value }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="3840x2160">3840 × 2160 · 4K</SelectItem><SelectItem value="2560x1440">2560 × 1440 · QHD</SelectItem><SelectItem value="1920x1080">1920 × 1080 · Full HD</SelectItem><SelectItem value="1280x720">1280 × 720 · HD</SelectItem></SelectContent></Select></label>
                    <FieldRow label="Frame rate"><div className="segment-control">{([30, 60] as const).map((fps) => <button key={fps} className={studio.encoder.fps === fps ? 'active' : ''} onClick={() => studio.setEncoder((current) => ({ ...current, fps }))}>{fps} FPS</button>)}</div></FieldRow>
                    <FieldRow label="Recording format"><span className="encoder-selection-note">Chosen in the Record tab — native MKV, FLV, or MP4 in H.264/AAC; browser fallback records WebM</span></FieldRow>
                    <div className="range-heading"><span>Video bitrate</span><b>{studio.encoder.bitrate} <small>Mbps</small></b></div>
                    <Slider value={[studio.encoder.bitrate]} onValueChange={([value]) => studio.setEncoder((current) => ({ ...current, bitrate: value }))} min={4} max={80} step={1} />
                    <div className="range-labels"><span>4 Mbps</span><span>80 Mbps</span></div>
                  </section>
                  <section className="property-section">
                    <PanelLabel>AUDIO & PERFORMANCE</PanelLabel>
                    <label className="select-field"><span>Audio bitrate</span><Select value={String(studio.encoder.audioBitrate)} onValueChange={(value) => studio.setEncoder((current) => ({ ...current, audioBitrate: Number(value) }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="128">128 kbps</SelectItem><SelectItem value="160">160 kbps</SelectItem><SelectItem value="192">192 kbps</SelectItem><SelectItem value="256">256 kbps</SelectItem><SelectItem value="320">320 kbps · Studio</SelectItem></SelectContent></Select></label>
                    <label className="select-field"><span>Video encoder</span><Select value={studio.encoder.videoEncoder ?? 'auto'} disabled={native.nativeLive || native.nativeBusy} onValueChange={(videoEncoder: EncoderSettings['videoEncoder']) => studio.setEncoder((current) => ({ ...current, videoEncoder }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto{native.nativeInfo ? ` · ${native.nativeInfo.encoders.find((item) => item.id === native.nativeInfo?.recommended)?.name ?? 'no supported GPU found'}` : ' · detect GPU'}</SelectItem>{native.nativeInfo?.encoders.map((item) => <SelectItem key={item.id} value={item.id} disabled={!item.available}>{item.name}{item.available ? '' : ' · unavailable'}</SelectItem>)}</SelectContent></Select></label>
                    <small className="encoder-selection-note">Auto probes NVIDIA NVENC, AMD AMF, and Intel Quick Sync in that order and selects the first working hardware encoder.</small>
                    <FieldRow label="Rate control"><span className="encoder-selection-note">CBR · platform-compatible hardware output</span></FieldRow>
                    <label className="select-field"><span>Keyframe interval</span><Select value={String(studio.encoder.keyframeInterval)} disabled={native.nativeLive || native.nativeBusy} onValueChange={(value) => studio.setEncoder((current) => ({ ...current, keyframeInterval: Number(value) }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{[1, 2, 4].map((seconds) => <SelectItem key={seconds} value={String(seconds)}>{seconds} second{seconds === 1 ? '' : 's'}</SelectItem>)}</SelectContent></Select></label>
                    <small className="encoder-selection-note">Hardware encoding uses CBR. Local recording has independent settings and its own hardware session.</small>
                    <div className="encoder-status"><span className={native.nativeAvailable && native.nativeInfo && !native.nativeInfo.recommended ? 'status-bad' : 'status-ok'}>{native.nativeAvailable && native.nativeInfo && !native.nativeInfo.recommended ? <X size={13} /> : <Check size={13} />}</span><div><b>{!native.nativeAvailable ? (encoderSupport ? 'Browser capture ready' : 'Browser capture unavailable') : !native.nativeInfo ? 'Detecting hardware encoders' : native.nativeInfo.recommended ? `${native.nativeInfo.encoders.find((item) => item.id === native.nativeInfo?.recommended)?.name} ready` : 'Hardware encoder unavailable'}</b><small>{native.nativeAvailable && !native.nativeInfo?.recommended ? 'Enable an NVIDIA, AMD, or Intel GPU and update its driver' : studio.activeCodec === 'Ready' ? 'Actual encoding support is checked at start' : `Active: ${studio.activeCodec}`}</small></div></div>
                  </section>
                  <section className="property-section">
                    <PanelLabel>ADVANCED GPU</PanelLabel>
                    <label className="select-field"><span>NVENC preset</span><Select value={studio.encoder.nvencPreset ?? 'auto'} disabled={native.nativeLive || native.nativeBusy} onValueChange={(value) => studio.setEncoder((current) => ({ ...current, nvencPreset: value === 'auto' ? undefined : value as EncoderSettings['nvencPreset'] }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto · follows quality preset</SelectItem>{(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'] as const).map((value) => <SelectItem key={value} value={value}>{value.toUpperCase()} · {value === 'p1' ? 'fastest' : value === 'p7' ? 'best quality' : { p2: 'faster', p3: 'fast', p4: 'medium', p5: 'slow', p6: 'slower' }[value]}</SelectItem>)}</SelectContent></Select></label>
                    <label className="select-field"><span>Tuning</span><Select value={studio.encoder.tuning ?? 'auto'} disabled={native.nativeLive || native.nativeBusy} onValueChange={(value) => studio.setEncoder((current) => ({ ...current, tuning: value === 'auto' ? undefined : value as EncoderSettings['tuning'] }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto · follows quality preset</SelectItem><SelectItem value="hq">High quality</SelectItem><SelectItem value="ll">Low latency</SelectItem><SelectItem value="ull">Ultra low latency</SelectItem></SelectContent></Select></label>
                    <label className="select-field"><span>Multipass mode</span><Select value={studio.encoder.multipass ?? 'auto'} disabled={native.nativeLive || native.nativeBusy} onValueChange={(value) => studio.setEncoder((current) => ({ ...current, multipass: value === 'auto' ? undefined : value as EncoderSettings['multipass'] }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto · encoder default</SelectItem><SelectItem value="disabled">Disabled · single pass</SelectItem><SelectItem value="qres">Quarter resolution</SelectItem><SelectItem value="fullres">Full resolution · two-pass</SelectItem></SelectContent></Select></label>
                    <label className="select-field"><span>B-frames</span><Select value={studio.encoder.bFrames === undefined ? 'auto' : String(studio.encoder.bFrames)} disabled={native.nativeLive || native.nativeBusy} onValueChange={(value) => studio.setEncoder((current) => ({ ...current, bFrames: value === 'auto' ? undefined : Number(value) }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto · encoder default</SelectItem>{[0, 1, 2, 3, 4].map((value) => <SelectItem key={value} value={String(value)}>{value}{value === 0 ? ' · lowest latency' : ''}</SelectItem>)}</SelectContent></Select></label>
                    <label className="select-field"><span>Profile</span><Select value={studio.encoder.profile ?? 'auto'} disabled={native.nativeLive || native.nativeBusy} onValueChange={(value) => studio.setEncoder((current) => ({ ...current, profile: value === 'auto' ? undefined : value as EncoderSettings['profile'] }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto · high</SelectItem><SelectItem value="baseline">Baseline</SelectItem><SelectItem value="main">Main</SelectItem><SelectItem value="high">High</SelectItem></SelectContent></Select></label>
                    <small className="encoder-selection-note">NVENC preset, tuning, and multipass apply to NVIDIA only; B-frames and profile apply to NVIDIA, AMD, and Intel. Leave on Auto unless you know your GPU headroom.</small>
                  </section>
                  <section className="property-section encoder-summary"><div><span>MASTER OUTPUT</span><b>{studio.encoder.resolution.split('x')[1]}p{studio.encoder.fps}</b></div><div><span>MASTER BITRATE</span><b>{studio.encoder.bitrate} Mbps</b></div><button className={studio.recording ? 'stop' : ''} disabled={studio.busy} onClick={studio.recording ? studio.stopRecording : studio.startRecording}>{studio.recording ? <Square size={14} /> : <span className="record-dot" />}{studio.recording ? 'Stop recording' : 'Start local recording'}</button><p>{native.nativeAvailable ? `Native streaming · ${native.nativeStatus.encoderName ?? 'Auto · NVIDIA / AMD / Intel'} · CBR · ${native.nativeStatus.keyframeInterval ?? studio.encoder.keyframeInterval}s keyframes · H.264 High / AAC.` : 'Final codec and hardware path depend on browser/device support.'}</p></section>
                  <ProductionDiagnostics status={native.nativeStatus} renderFps={renderFps} targetFps={studio.encoder.fps} audioChannels={studio.sources.filter((source) => source.stream?.getAudioTracks().length).length} connectedSources={studio.sources.filter((source) => source.status === 'connected').length} />
                </>
              )}

              {rightTab === 'outputs' && (
                <>
                  <section className="property-section output-overview"><span>SIMULTANEOUS OUTPUTS</span><div><b>{studio.enabledDestinations.length}</b><small>destinations enabled · 16:9 + 9:16</small></div><p>One shared composition per canvas. A destination can also carry its own resolution, bitrate, and audio mix.</p></section>
                  <section className="property-section">
                    <PanelLabel action={<button className="text-action" onClick={() => setCustomOpen(true)}><Plus size={13} /> Custom</button>}>DESTINATIONS</PanelLabel>
                    <div className="destination-list">{studio.destinations.map((destination) => {
                      const isVerticalDestination = destination.canvas === 'vertical'
                      const isBothDestination = destination.canvas === 'both'
                      const health = isVerticalDestination
                        ? verticalStream.verticalStatus.destinationHealth?.find((item) => item.id === destination.id)
                        : native.nativeStatus.destinationHealth?.find((item) => item.id === destination.id) ?? (isBothDestination ? verticalStream.verticalStatus.destinationHealth?.find((item) => item.id === destination.id) : undefined)
                      const canReconnect = health && (health.state === 'reconnecting' || health.state === 'offline')
                      return (
                        <div className={`destination-row ${destination.enabled ? 'enabled' : ''}`} data-health={health?.state} key={destination.id}>
                          <span className="platform-mark" style={{ color: destination.color }}>{destination.name.slice(0, 1)}</span>
                          <div><b>{destination.name}</b> <span className={`canvas-badge ${isVerticalDestination ? 'vertical' : isBothDestination ? 'both' : ''}`}>{isVerticalDestination ? '9:16' : isBothDestination ? '16:9 + 9:16' : '16:9'}</span>{destination.enhancedBroadcasting && <span className="canvas-badge eb" title="Twitch Enhanced Broadcasting — publishes a quality ladder to viewers">EB</span>}{destination.audioOverride && <span className="canvas-badge mix" title="This destination has its own audio mix">MIX</span>}<small className={health ? `destination-health ${health.state}` : ''}>{health ? destinationHealthLabel(health) : streamKeys[destination.id] ? 'Key ready for this session' : destination.handle}</small></div>
                          {canReconnect && <IconButton label={`Reconnect ${destination.name} now`} onClick={() => void (isVerticalDestination ? verticalStream.reconnectVerticalDestination(destination.id) : native.reconnectDestination(destination.id))}><RefreshCw size={14} /></IconButton>}
                          <IconButton label={`Configure ${destination.name}`} onClick={() => { setOutputSettings(destination); setStreamKey(streamKeys[destination.id] ?? '') }}><Settings2 size={14} /></IconButton>
                          <Switch checked={destination.enabled} disabled={native.nativeLive || native.nativeBusy || verticalStream.verticalLive || verticalStream.verticalBusy} onCheckedChange={(enabled) => studio.setDestinations((current) => current.map((item) => item.id === destination.id ? { ...item, enabled } : item))} />
                        </div>
                      )
                    })}</div>
                  </section>
                  <section className="property-section">
                    <PanelLabel action={<button className="text-action" onClick={() => {
                      const name = window.prompt('Name this output preset', 'My streaming setup')
                      if (!name) return
                      const preset = snapshotPreset(name, studio.encoder, studio.destinations)
                      studio.setPresets((current) => [...current, preset])
                      setPresetChoice(preset.id)
                      toast.success(`Preset “${preset.name}” saved`)
                    }}><Plus size={13} /> Save current</button>}>OUTPUT PRESETS</PanelLabel>
                    {studio.presets.length ? (
                      <>
                        <div className="preset-picker">
                          <Select value={presetChoice} onValueChange={setPresetChoice}>
                            <SelectTrigger><SelectValue placeholder="Choose a preset" /></SelectTrigger>
                            <SelectContent>{studio.presets.map((preset) => <SelectItem key={preset.id} value={preset.id}>{preset.name}</SelectItem>)}</SelectContent>
                          </Select>
                          <button className="primary-action" disabled={!presetChoice || native.nativeLive || native.nativeBusy || verticalStream.verticalLive} onClick={() => {
                            const preset = studio.presets.find((item) => item.id === presetChoice)
                            if (!preset) return
                            const next = applyOutputPreset(preset, studio.destinations)
                            studio.setEncoder(next.encoder)
                            studio.setDestinations(next.destinations)
                            toast.success(`Applied “${preset.name}” — ${describePreset(preset)}`)
                          }}>Apply</button>
                          <IconButton label="Delete this preset" disabled={!presetChoice} onClick={() => {
                            studio.setPresets((current) => current.filter((item) => item.id !== presetChoice))
                            setPresetChoice('')
                            toast.success('Preset deleted')
                          }}><Trash2 size={14} /></IconButton>
                        </div>
                        <small className="setting-note">{(() => { const preset = studio.presets.find((item) => item.id === presetChoice); return preset ? describePreset(preset) : 'Presets store the encoder, per-platform canvas routing, custom encoders, and Enhanced Broadcasting — every user can keep their own full setup and switch in one click.' })()}</small>
                      </>
                    ) : (
                      <p className="setting-note">Save your encoder, canvas routing, and per-platform settings as a preset, then switch entire setups in one click. Presets ship inside project exports — stream keys never do.</p>
                    )}
                  </section>
                  <section className="property-section vertical-track-section">
                    <PanelLabel action={<Switch aria-label="Enable vertical track" checked={vertical.enabled} onCheckedChange={vertical.setEnabled} />}>VERTICAL TRACK · 9:16</PanelLabel>
                    {vertical.enabled ? (
                      <>
                        <p className="setting-note">An independent portrait canvas with its own scenes, encoder session, and destinations — stream Shorts, Reels, and TikTok alongside the main broadcast.</p>
                        <label className="select-field"><span>Vertical resolution</span><Select value={vertical.resolution} disabled={verticalStream.verticalLive || verticalStream.verticalBusy} onValueChange={(value) => vertical.setResolution(value as VerticalResolution)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{VERTICAL_RESOLUTIONS.map((value) => <SelectItem key={value} value={value}>{value.replace('x', ' × ')}</SelectItem>)}</SelectContent></Select></label>
                        <div className="range-heading"><span>Vertical bitrate</span><b>{verticalBitrate} <small>Mbps</small></b></div>
                        <Slider value={[verticalBitrate]} onValueChange={([value]) => setVerticalBitrate(value)} min={4} max={20} step={1} disabled={verticalStream.verticalLive || verticalStream.verticalBusy} />
                        <label className="select-field"><span>Vertical GPU encoder</span><Select value={verticalEncoder.videoEncoder} disabled={verticalStream.verticalLive || verticalStream.verticalBusy} onValueChange={(videoEncoder: EncoderSettings['videoEncoder']) => setVerticalEncoder((current) => ({ ...current, videoEncoder }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto{native.nativeInfo ? ` · ${native.nativeInfo.encoders.find((item) => item.id === native.nativeInfo?.recommended)?.name ?? 'no supported GPU found'}` : ' · detect GPU'}</SelectItem>{native.nativeInfo?.encoders.map((item) => <SelectItem key={item.id} value={item.id} disabled={!item.available}>{item.name}{item.available ? '' : ' · unavailable'}</SelectItem>)}</SelectContent></Select></label>
                        <label className="select-field"><span>Vertical quality preset</span><Select value={verticalEncoder.qualityPreset} disabled={verticalStream.verticalLive || verticalStream.verticalBusy} onValueChange={(qualityPreset: EncoderSettings['qualityPreset']) => setVerticalEncoder((current) => ({ ...current, qualityPreset }))}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="quality">Quality</SelectItem><SelectItem value="balanced">Balanced</SelectItem><SelectItem value="low-latency">Low latency</SelectItem></SelectContent></Select></label>
                        <div className="vertical-track-summary"><span>{verticalDestinations.length} vertical destination{verticalDestinations.length === 1 ? '' : 's'} enabled</span><span>{verticalStream.verticalStatus.state === 'live' ? `${verticalStream.verticalStatus.fps ?? studio.encoder.fps} FPS · ${formatBitrate(verticalStream.verticalStatus.bitrate) || `${verticalBitrate} Mbps`}` : verticalStream.verticalStatus.message ?? 'Idle'}</span></div>
                        <button className={`output-preflight ${verticalStream.verticalLive ? 'is-live' : ''}`} disabled={verticalStream.verticalBusy} onClick={() => { setCanvasTrack('vertical'); void (verticalStream.verticalLive ? verticalStream.stopVertical() : goVerticalLive()) }}>
                          <Smartphone size={15} /> {verticalStream.verticalLive ? 'Stop vertical stream' : verticalStream.verticalBusy ? 'Working…' : 'Go live vertical'}
                        </button>
                        {!native.nativeAvailable && <p className="setting-note">Vertical streaming requires the Windows app; the 9:16 canvas remains editable in the browser.</p>}
                      </>
                    ) : (
                      <p className="setting-note">Enable to edit and stream a dedicated 9:16 portrait canvas for TikTok, Shorts, and Reels.</p>
                    )}
                  </section>
                  <section className="property-section recovery-settings">
                    <div><div><b>Automatic reconnect</b><small>Each destination retries independently</small></div><Switch aria-label="Automatic reconnect" checked={autoReconnect} disabled={native.nativeLive || native.nativeBusy} onCheckedChange={setAutoReconnect} /></div>
                    <p>Backoff starts at 2 seconds and caps at 30 seconds. Healthy outputs stay live.</p>
                  </section>
                  <RecoveryHistoryPanel
                    key={native.activeRecoverySessionId ?? 'completed-recovery-history'}
                    sessions={native.recoverySessions}
                    activeSessionId={native.activeRecoverySessionId}
                    disabled={native.nativeLive || native.nativeBusy}
                    onClear={() => { if (native.clearRecoveryHistory()) toast.success('Recovery history cleared') }}
                  />
                  <PlatformProfilePanel destinations={mainDestinations} encoder={studio.encoder} disabled={native.nativeLive || native.nativeBusy} onApply={applyEncodingProfile} />
                  <section className="property-section bandwidth-card"><div><Wifi size={16} /><span>UPLOAD BUDGET</span></div><b>{uploadRequired} <small>Mbps</small></b><p>Recommended stable upload: <strong>{Math.ceil(uploadRequired * 1.4)} Mbps</strong></p><div className="bandwidth-track"><i style={{ width: `${Math.min(100, uploadRequired / 1.2)}%` }} /></div><span>40% headroom included for a reliable stream.</span></section>
                  {native.nativeLive ? <section className="property-section native-note is-live"><Radio size={19} /><div><h3>{healthyOutputs}/{mainDestinations.length} outputs healthy</h3><p>{native.nativeStatus.fps ?? studio.encoder.fps} FPS · {formatBitrate(native.nativeStatus.bitrate) || `${studio.encoder.bitrate} Mbps`} · {native.nativeStatus.speed ?? 1}× realtime</p></div></section> : <section className="property-section native-note"><MonitorUp size={19} /><div><h3>{native.nativeAvailable ? 'Native transport ready' : 'Native transport required'}</h3><p>{native.nativeAvailable ? 'One master encode · independent copy-only outputs · automatic per-destination recovery.' : 'This web studio records locally. Publishing to RTMP destinations requires the Windows app; no fake connection state is shown.'}</p></div></section>}
                  <button className="output-preflight" onClick={() => setMultiOpen(true)}><Radio size={15} /> {native.nativeLive ? 'View live stream' : 'Go live checklist'}</button>
                </>
              )}
            </div>
          </aside>
        </main>
      )}

      <footer className="statusbar"><div><span className={`status-live ${native.nativeLive ? 'is-live' : ''}`} /> {native.nativeAvailable ? `Native engine · ${labelFor(streamStateLabels, native.nativeStatus.state)}` : 'ENGINE READY'} <b>{native.nativeAvailable ? native.nativeInfo?.encoder : 'Local compositor'}</b>{native.nativeAvailable && native.nativeStatus.message && native.nativeStatus.state !== 'live' ? <small className="statusbar-detail" title={native.nativeStatus.message}>{native.nativeStatus.message}</small> : null}</div><div><span>{native.nativeStatus.streamCodec ?? 'H.264'} / AAC</span><span>{native.nativeStatus.fps ?? studio.encoder.fps} FPS</span><span>{native.nativeAvailable ? 'Hardware encoding' : encoderSupport ? 'Software encoding' : 'No encoder available'}</span></div><button onClick={() => setHelpOpen(true)}><Keyboard size={12} /> Shortcuts</button></footer>
      <input ref={fileRef} className="hidden-input" type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) addTrackImage(file); event.target.value = '' }} />
      <input ref={mediaFileRef} className="hidden-input" type="file" accept="video/*,audio/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) void studio.addMedia(file); event.target.value = '' }} />
      <Toaster theme="dark" position="bottom-center" toastOptions={{ style: { background: '#181d1b', border: '1px solid #343c36', color: '#f1f4ef' } }} />

      <SetupWizard open={setupOpen} onOpenChange={setSetupOpen} studio={studio} streamKeys={streamKeys} setStreamKeys={setStreamKeys} applyEncodingProfile={applyEncodingProfile} onStartTour={() => { setSetupOpen(false); setTourOpen(true) }} />
      {tourOpen && <GuidedTour onClose={() => { setTourOpen(false); localStorage.setItem('emit-tour-done', '1') }} />}

      <Dialog open={helpOpen} onOpenChange={setHelpOpen}>
        <DialogContent className="emit-dialog"><DialogHeader><DialogTitle><Keyboard size={20} /> Move faster in Syrudas</DialogTitle><DialogDescription>A few shortcuts for a smoother studio workflow.</DialogDescription></DialogHeader><div className="shortcut-list"><div><span>Undo last edit</span><kbd>Ctrl</kbd><kbd>Z</kbd></div><div><span>Redo last edit</span><kbd>Ctrl</kbd><kbd>Shift</kbd><kbd>Z</kbd></div><div><span>Delete selected layer</span><kbd>Delete</kbd></div><div><span>Clear selection</span><kbd>Esc</kbd></div><div><span>Open this guide</span><kbd>?</kbd></div></div><div className="dialog-note"><MousePointer2 size={16} /><p>Drag any layer on the canvas. Use its bottom-right handle to resize, or enter exact values in Design.</p></div><DialogFooter><button className="secondary-action" onClick={() => { setHelpOpen(false); setHotkeysOpen(true) }}><Keyboard size={14} /> Customize global hotkeys</button><button className="primary-action" onClick={() => setHelpOpen(false)}>Back to the studio</button></DialogFooter></DialogContent>
      </Dialog>

      <HotkeyDialog open={hotkeysOpen} hotkeys={hotkeys} defaults={defaultHotkeys} onOpenChange={setHotkeysOpen} onSave={setHotkeys} />

      <CaptureSourceDialog
        open={captureOpen} initialTab={captureTab} devices={studio.devices}
        onOpenChange={setCaptureOpen} onRefresh={() => studio.refreshDevices(true)}
        onConnectScreen={studio.connectScreen} onConnectCamera={studio.connectCamera} onConnectAudio={studio.connectMicrophone}
        onConnectGame={studio.connectGame}
        onConnectAppAudio={studio.connectAppAudio}
      />

      <StreamPreflight
        open={multiOpen} onOpenChange={setMultiOpen} encoder={studio.encoder}
        destinations={mainDestinations}
        compatibilityIssues={compatibilityIssues}
        streamKeys={streamKeys}
        onKeyChange={(id, value) => setStreamKeys((current) => ({ ...current, [id]: value }))}
        microphoneConnected={microphone?.status === 'connected'} encoderSupport={encoderSupport}
        nativeAvailable={native.nativeAvailable} nativeInfo={native.nativeInfo} nativeStatus={native.nativeStatus}
        nativeBusy={native.nativeBusy} nativeLive={native.nativeLive} localRecording={studio.recording}
        onManage={() => { setMultiOpen(false); setRightTab('outputs') }}
        onRecord={() => { setMultiOpen(false); studio.startRecording() }}
        onGoLive={async () => { await goLive() }} onStop={async () => { await endNativeStream() }}
      />

      <Dialog open={customOpen} onOpenChange={setCustomOpen}>
        <DialogContent className="emit-dialog"><DialogHeader><DialogTitle>Add a custom destination</DialogTitle><DialogDescription>Save an RTMP or RTMPS endpoint for the native transport handoff.</DialogDescription></DialogHeader><div className="modal-fields"><label>Destination name<input value={customName} onChange={(event) => setCustomName(event.target.value)} placeholder="My media server" autoFocus /></label><label>Server URL<input value={customUrl} onChange={(event) => setCustomUrl(event.target.value)} placeholder="rtmps://server.example.com/live" /></label></div><DialogFooter><button className="secondary-action" onClick={() => setCustomOpen(false)}>Cancel</button><button className="primary-action" onClick={saveCustomDestination}><Plus size={15} /> Add destination</button></DialogFooter></DialogContent>
      </Dialog>

      <ProjectDialog open={projectOpen} onOpenChange={setProjectOpen} controller={project} nativeAvailable={native.nativeAvailable} productionActive={studio.recording || native.nativeLive || native.nativeBusy} sceneCount={studio.scenes.length} layerCount={studio.scenes.reduce((total, scene) => total + scene.layers.length, 0)} activeLayerIds={studio.activeScene.layers.map((layer) => layer.id)} />

      <Dialog open={Boolean(outputSettings)} onOpenChange={(open) => { if (!open) { setOutputSettings(null); setStreamKey('') } }}>
        <DialogContent className="emit-dialog"><DialogHeader><DialogTitle><Settings2 size={19} /> {outputSettings?.name} output</DialogTitle><DialogDescription>Endpoints persist locally. Keys remain only in memory for this streaming session.</DialogDescription></DialogHeader><div className="modal-fields"><label>Canvas track<Select value={outputSettings?.canvas === 'vertical' ? 'vertical' : outputSettings?.canvas === 'both' ? 'both' : 'main'} onValueChange={(value) => setOutputSettings((current) => current ? { ...current, canvas: value === 'vertical' ? 'vertical' : value === 'both' ? 'both' : 'main' } : current)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="main">Main · 16:9 landscape</SelectItem><SelectItem value="vertical">Vertical · 9:16 portrait</SelectItem><SelectItem value="both">Both · horizontal + vertical at once</SelectItem></SelectContent></Select></label><label>Server URL<input value={outputSettings?.serverUrl ?? ''} onChange={(event) => setOutputSettings((current) => current ? { ...current, serverUrl: event.target.value } : current)} /></label><label>Stream key<input type="password" value={streamKey} onChange={(event) => setStreamKey(event.target.value)} placeholder="Session only — never saved to the project" autoComplete="off" /></label></div>{outputProfile && (
          <div className="output-encoding-profile">
            <span>ENCODING PROFILE</span>
            <b>{outputProfile.name}</b>
            <small>{outputProfile.summary} · {outputProfile.detail}</small>
          </div>
        )}<div className="output-encoder-override"><div className="filter-toggle-row"><span>Custom encoder for this output</span><Switch checked={Boolean(outputSettings?.encoderOverride)} onCheckedChange={(enabled) => setOutputSettings((current) => current ? { ...current, encoderOverride: enabled ? { bitrate: current.encoderOverride?.bitrate ?? studio.encoder.bitrate } : undefined } : current)} /></div>{outputSettings?.encoderOverride && <div className="modal-fields"><label>Resolution<Select value={outputSettings.encoderOverride.resolution ?? studio.encoder.resolution} onValueChange={(value) => setOutputSettings((current) => current ? { ...current, encoderOverride: { ...current.encoderOverride, resolution: value as NonNullable<Destination['encoderOverride']>['resolution'] } } : current)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent>{(outputSettings.canvas === 'vertical' ? ['2160x3840', '1440x2560', '1080x1920', '720x1280'] as const : ['3840x2160', '2560x1440', '1920x1080', '1280x720'] as const).map((option) => <SelectItem key={option} value={option}>{option.replace('x', '×')}</SelectItem>)}</SelectContent></Select></label><label>Frame rate<Select value={String(outputSettings.encoderOverride.fps ?? studio.encoder.fps)} onValueChange={(value) => setOutputSettings((current) => current ? { ...current, encoderOverride: { ...current.encoderOverride, fps: Number(value) as 30 | 60 } } : current)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="30">30 fps</SelectItem><SelectItem value="60">60 fps</SelectItem></SelectContent></Select></label><label>Video bitrate (Mbps)<input type="number" min={2} max={80} value={outputSettings.encoderOverride.bitrate ?? studio.encoder.bitrate} onChange={(event) => setOutputSettings((current) => current ? { ...current, encoderOverride: { ...current.encoderOverride, bitrate: Math.max(2, Math.min(80, Number(event.target.value) || studio.encoder.bitrate)) } } : current)} /></label><label>Audio bitrate (kbps)<input type="number" min={96} max={320} step={32} value={outputSettings.encoderOverride.audioBitrate ?? studio.encoder.audioBitrate} onChange={(event) => setOutputSettings((current) => current ? { ...current, encoderOverride: { ...current.encoderOverride, audioBitrate: Math.max(96, Math.min(320, Number(event.target.value) || studio.encoder.audioBitrate)) } } : current)} /></label><label>GPU encoder<Select value={outputSettings.encoderOverride.videoEncoder ?? 'auto'} onValueChange={(value) => setOutputSettings((current) => current ? { ...current, encoderOverride: { ...current.encoderOverride, videoEncoder: value as EncoderSettings['videoEncoder'] } } : current)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto{native.nativeInfo ? ` · ${native.nativeInfo.encoders.find((item) => item.id === native.nativeInfo?.recommended)?.name ?? 'no supported GPU found'}` : ' · detect GPU'}</SelectItem>{native.nativeInfo?.encoders.map((item) => <SelectItem key={item.id} value={item.id} disabled={!item.available}>{item.name}{item.available ? '' : ' · unavailable'}</SelectItem>)}</SelectContent></Select></label><label>Stream codec<Select value={outputSettings.encoderOverride.streamCodec ?? 'auto'} onValueChange={(value) => setOutputSettings((current) => current ? { ...current, encoderOverride: { ...current.encoderOverride, streamCodec: value as NonNullable<Destination['encoderOverride']>['streamCodec'] } } : current)}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="auto">Auto · platform default</SelectItem><SelectItem value="H.264">H.264 · everywhere</SelectItem><SelectItem value="HEVC" disabled={native.nativeInfo ? !native.nativeInfo.encoders.some((item) => item.available && item.hevc) : false}>HEVC · YouTube only{native.nativeInfo && !native.nativeInfo.encoders.some((item) => item.available && item.hevc) ? ' · GPU cannot encode HEVC' : ''}</SelectItem><SelectItem value="AV1" disabled={native.nativeInfo ? !native.nativeInfo.encoders.some((item) => item.available && item.av1) : false}>AV1 · YouTube only{native.nativeInfo && !native.nativeInfo.encoders.some((item) => item.available && item.av1) ? ' · GPU cannot encode AV1' : ''}</SelectItem></SelectContent></Select></label></div>}<small className="setting-note">Unset fields inherit the master encoder. Auto codec prefers AV1, then HEVC, on YouTube when the GPU supports them (lower bitrate at the same quality, HDR-capable) and H.264 everywhere else. GPU auto-detection probes NVIDIA, AMD, and Intel per session — destinations with identical settings share one encode session; each distinct set spawns its own hardware encode (up to 4 parallel).</small></div>{outputSettings && outputSettings.canvas !== 'vertical' && (
          <div className="output-encoder-override"><div className="filter-toggle-row"><span>Custom audio mix for this output</span><Switch checked={Boolean(outputSettings.audioOverride)} onCheckedChange={(enabled) => setOutputSettings((current) => current ? { ...current, audioOverride: enabled ? { volume: current.audioOverride?.volume ?? 100, mutedSources: current.audioOverride?.mutedSources ?? [] } : undefined } : current)} /></div>{outputSettings.audioOverride && (<>
            <div className="range-heading"><span>Platform volume</span><b>{outputSettings.audioOverride.volume ?? 100} <small>%</small></b></div>
            <Slider value={[outputSettings.audioOverride.volume ?? 100]} onValueChange={([value]) => setOutputSettings((current) => current?.audioOverride ? { ...current, audioOverride: { ...current.audioOverride, volume: value } } : current)} max={100} aria-label="Platform volume" />
            <div className="audio-source-toggles">{studio.sources.filter((source) => source.type === 'microphone' || source.type === 'audio' || source.stream?.getAudioTracks().length).map((source) => {
              const muted = outputSettings.audioOverride?.mutedSources?.includes(source.id) ?? false
              return <button key={source.id} type="button" className={muted ? 'muted' : ''} title={muted ? `${source.name} is silenced on this platform — click to hear it` : `${source.name} is heard on this platform — click to silence it`} onClick={() => setOutputSettings((current) => {
                if (!current?.audioOverride) return current
                const mutedSources = new Set(current.audioOverride.mutedSources ?? [])
                if (mutedSources.has(source.id)) mutedSources.delete(source.id)
                else mutedSources.add(source.id)
                return { ...current, audioOverride: { ...current.audioOverride, mutedSources: [...mutedSources] } }
              })}>{muted ? <VolumeX size={12} /> : <Volume2 size={12} />} {source.name}</button>
            })}</div>
            <small className="setting-note">Silence sources on this platform only — mute music on Twitch while YouTube keeps it, or give one platform a quieter mix. Outputs with a custom mix get their own encode session (max 4 parallel); changes apply live while streaming.</small>
          </>)}</div>
        )}{outputSettings && outputSettings.canvas === 'vertical' && <small className="setting-note">Vertical outputs share the 9:16 mix — route sources between the Main and 9:16 buses in the audio mixer.</small>}{outputSettings?.canvas === 'both' && <small className="setting-note">Goes live on both canvases at once — the horizontal encode uses the settings and audio mix above; the vertical encode uses the 9:16 track's own resolution, bitrate, and mix. Most platforms allow one active ingest per stream key, so both orientations to the same platform may need a second key issued by that platform.</small>}{outputSettings && outputSettings.canvas !== 'vertical' && (outputSettings.id === 'twitch' || /twitch\.tv/i.test(outputSettings.serverUrl)) && <div className="output-encoder-override"><div className="filter-toggle-row"><span>Twitch Enhanced Broadcasting</span><Switch checked={outputSettings.enhancedBroadcasting === true} onCheckedChange={(enhancedBroadcasting) => setOutputSettings((current) => current ? { ...current, enhancedBroadcasting: enhancedBroadcasting || undefined } : current)} /></div>{outputSettings.enhancedBroadcasting && <small className="setting-note">{native.nativeInfo?.multitrack ? `Ready — this session publishes ${multitrackLadder(effectiveEncoder(studio.encoder, outputSettings.encoderOverride)).map((track) => `${track.width}×${track.height}@${track.fps}`).join(' + ')} over one connection.` : 'Enhanced-RTMP multitrack needs FFmpeg 8.0 or newer, and the build currently in use is older. If you set the SYRUDAS_FFMPEG_PATH environment variable, point it at a current FFmpeg build, then restart Syrudas. Your Twitch account must also have Enhanced Broadcasting available.'} Viewers get quality options without waiting for Twitch transcoding.</small>}</div>}<div className="dialog-note"><Lock size={16} /><p>{streamKey ? 'Key ready for this session. No network request is made until Go live.' : 'No stream key entered. Syrudas never includes keys in local project storage.'}</p></div><DialogFooter><button className="secondary-action" onClick={() => { setOutputSettings(null); setStreamKey('') }}>Cancel</button><button className="primary-action" onClick={() => { if (outputSettings) { studio.setDestinations((current) => current.map((item) => item.id === outputSettings.id ? outputSettings : item)); setStreamKeys((current) => ({ ...current, [outputSettings.id]: streamKey })) } setOutputSettings(null); setStreamKey(''); toast.success('Output profile saved locally') }}>Save output profile</button></DialogFooter></DialogContent>
      </Dialog>
    </div>
  )
}

export default App
