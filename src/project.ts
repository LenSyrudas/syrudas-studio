import { defaultDestinations, defaultEncoder } from './data.ts'
import { normalizeHardwareEncoder } from './hardwareEncoding.ts'
import { validateRules, type StudioRule } from './rules.ts'
import type { Destination, DestinationAudioOverride, DestinationEncoderOverride, EncoderSettings, MediaSource, OutputPreset, Scene, StudioLayer } from './types/studio'

const LANDSCAPE_RESOLUTIONS = ['3840x2160', '2560x1440', '1920x1080', '1280x720']
const PORTRAIT_RESOLUTIONS = ['2160x3840', '1440x2560', '1080x1920', '720x1280']
const ALL_RESOLUTIONS = [...LANDSCAPE_RESOLUTIONS, ...PORTRAIT_RESOLUTIONS]

const validateOverride = (raw: unknown): DestinationEncoderOverride | undefined => {
  const overrideRaw = (raw ?? {}) as Record<string, unknown>
  const override: DestinationEncoderOverride = {}
  if (typeof overrideRaw.bitrate === 'number') override.bitrate = finite(overrideRaw.bitrate, 8, 2, 80)
  if (typeof overrideRaw.audioBitrate === 'number') override.audioBitrate = finite(overrideRaw.audioBitrate, 160, 96, 320)
  if (typeof overrideRaw.resolution === 'string' && ALL_RESOLUTIONS.includes(overrideRaw.resolution)) override.resolution = overrideRaw.resolution as DestinationEncoderOverride['resolution']
  if (overrideRaw.fps === 30 || overrideRaw.fps === 60) override.fps = overrideRaw.fps
  if (typeof overrideRaw.videoEncoder === 'string') override.videoEncoder = normalizeHardwareEncoder(overrideRaw.videoEncoder)
  return Object.keys(override).length ? override : undefined
}

const validateAudioOverride = (raw: unknown): DestinationAudioOverride | undefined => {
  const overrideRaw = (raw ?? {}) as Record<string, unknown>
  const override: DestinationAudioOverride = {}
  if (typeof overrideRaw.volume === 'number') override.volume = finite(overrideRaw.volume, 100, 0, 100)
  if (Array.isArray(overrideRaw.mutedSources)) override.mutedSources = overrideRaw.mutedSources.slice(0, 32).map((id) => text(id, '', 120)).filter(Boolean)
  return Object.keys(override).length ? override : undefined
}

/** Advanced GPU encode fields — optional; invalid values are dropped rather than blocking the load. */
const validateAdvancedEncoder = (raw: Record<string, unknown>): Partial<EncoderSettings> => ({
  ...(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7'].includes(String(raw.nvencPreset)) ? { nvencPreset: raw.nvencPreset as EncoderSettings['nvencPreset'] } : {}),
  ...(['hq', 'll', 'ull'].includes(String(raw.tuning)) ? { tuning: raw.tuning as EncoderSettings['tuning'] } : {}),
  ...(['disabled', 'qres', 'fullres'].includes(String(raw.multipass)) ? { multipass: raw.multipass as EncoderSettings['multipass'] } : {}),
  ...(Number.isInteger(Number(raw.bFrames)) && Number(raw.bFrames) >= 0 && Number(raw.bFrames) <= 4 ? { bFrames: Number(raw.bFrames) } : {}),
  ...(['baseline', 'main', 'high'].includes(String(raw.profile)) ? { profile: raw.profile as EncoderSettings['profile'] } : {}),
})

const validatePresets = (raw: unknown): OutputPreset[] => {  if (!Array.isArray(raw)) return []
  return raw.slice(0, 12).flatMap((entry, index): OutputPreset[] => {
    if (!entry || typeof entry !== 'object') return []
    const preset = entry as Record<string, unknown>
    const rawEncoder = (preset.encoder ?? {}) as Record<string, unknown>
    const encoder: EncoderSettings = {
      resolution: LANDSCAPE_RESOLUTIONS.includes(String(rawEncoder.resolution)) ? rawEncoder.resolution as EncoderSettings['resolution'] : defaultEncoder.resolution,
      fps: rawEncoder.fps === 60 ? 60 : 30, codec: 'H.264',
      bitrate: finite(rawEncoder.bitrate, 12, 4, 80), audioBitrate: finite(rawEncoder.audioBitrate, 192, 96, 320), keyframeInterval: finite(rawEncoder.keyframeInterval, 2, 1, 4),
      rateControl: 'CBR',
      videoEncoder: normalizeHardwareEncoder(rawEncoder.videoEncoder),
      qualityPreset: ['quality', 'balanced', 'low-latency'].includes(String(rawEncoder.qualityPreset)) ? rawEncoder.qualityPreset as EncoderSettings['qualityPreset'] : 'balanced',
      ...validateAdvancedEncoder(rawEncoder),
    }
    const destinations = Array.isArray(preset.destinations) ? preset.destinations.slice(0, 16).flatMap((rawDestination): OutputPreset['destinations'] => {
      const item = (rawDestination ?? {}) as Record<string, unknown>
      const id = text(item.id, '', 80)
      const serverUrl = text(item.serverUrl, '', 2048)
      if (!id || (serverUrl && !/^rtmps?:\/\//i.test(serverUrl))) return []
      const encoderOverride = validateOverride(item.encoderOverride)
      const audioOverride = validateAudioOverride(item.audioOverride)
      return [{ id, enabled: item.enabled === true, canvas: item.canvas === 'vertical' ? 'vertical' as const : item.canvas === 'both' ? 'both' as const : 'main' as const, serverUrl, ...(encoderOverride ? { encoderOverride } : {}), ...(audioOverride ? { audioOverride } : {}), ...(item.enhancedBroadcasting === true ? { enhancedBroadcasting: true as const } : {}) }]
    }) : []
    return [{ id: text(preset.id, `preset-${index + 1}`, 80).replace(/[^a-zA-Z0-9_-]/g, '-') || `preset-${index + 1}`, name: text(preset.name, `Preset ${index + 1}`, 80), encoder, destinations }]
  })
}

export interface ProjectSnapshot {
  format: 'syrudas-project'
  version: 1
  name: string
  savedAt: string
  scenes: Scene[]
  activeSceneId: string
  encoder: EncoderSettings
  destinations: Destination[]
  audio: Array<Pick<MediaSource, 'id' | 'volume' | 'muted' | 'monitor' | 'mixMain' | 'mixVertical' | 'mixVod' | 'filters'>>
  verticalScenes?: Scene[]
  verticalActiveSceneId?: string
  rules?: StudioRule[]
  presets?: OutputPreset[]
}

export interface ProjectInput {
  name: string
  scenes: Scene[]
  activeSceneId: string
  encoder: EncoderSettings
  destinations: Destination[]
  sources: MediaSource[]
  verticalScenes?: Scene[]
  verticalActiveSceneId?: string
  rules?: StudioRule[]
  presets?: OutputPreset[]
}

const text = (value: unknown, fallback = '', max = 500) => typeof value === 'string' ? value.slice(0, max) : fallback
const finite = (value: unknown, fallback: number, min: number, max: number) => typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback
const color = (value: unknown, fallback: string) => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback
const sourceUrl = (value: unknown, type: string) => {
  const src = text(value, '', 40_000_000)
  if (src.length > 32_000_000) return undefined
  if (type === 'browser') return /^https?:\/\//i.test(src) ? src.slice(0, 2048) : undefined
  if (/^(data:image\/(png|jpeg|webp|gif);base64,|data:(video|audio)\/[a-z0-9.+-]+;base64,)/i.test(src)) return src
  if (/^(\.\/)?[a-z0-9_./-]+\.(png|jpe?g|webp|gif)$/i.test(src)) return src
  return undefined
}

const validateSceneList = (rawScenes: unknown, label: string): { scenes: Scene[]; sceneIds: Set<string> } => {
  if (!Array.isArray(rawScenes) || !rawScenes.length || rawScenes.length > 64) throw new Error(`A project needs between 1 and 64 ${label} scenes`)
  const sceneIds = new Set<string>()
  const scenes = rawScenes.map((rawScene, sceneIndex): Scene => {
    if (!rawScene || typeof rawScene !== 'object') throw new Error(`${label} scene ${sceneIndex + 1} is invalid`)
    const scene = rawScene as Record<string, unknown>
    const id = text(scene.id, `scene-${sceneIndex + 1}`, 100).replace(/[^a-zA-Z0-9_-]/g, '-') || `scene-${sceneIndex + 1}`
    if (sceneIds.has(id)) throw new Error('Scene IDs must be unique')
    sceneIds.add(id)
    if (!Array.isArray(scene.layers) || scene.layers.length > 100) throw new Error(`${label} scene ${sceneIndex + 1} has too many layers`)
    const layerIds = new Set<string>()
    const layers = scene.layers.map((rawLayer, index): StudioLayer => {
      if (!rawLayer || typeof rawLayer !== 'object') throw new Error(`Layer ${index + 1} in ${label} scene ${sceneIndex + 1} is invalid`)
      const layer = rawLayer as Record<string, unknown>
      const allowed = ['camera', 'screen', 'text', 'image', 'chat', 'timer', 'shape', 'media', 'alert', 'browser', 'game']
      if (!allowed.includes(String(layer.type))) throw new Error(`Layer ${index + 1} has an unsupported type`)
      const id = text(layer.id, `layer-${index}`, 120).replace(/[^a-zA-Z0-9_-]/g, '-')
      if (!id || layerIds.has(id)) throw new Error('Layer IDs must be unique within a scene')
      layerIds.add(id)
      const type = layer.type as StudioLayer['type']
      return {
        id, type, name: text(layer.name, `Layer ${index + 1}`, 120),
        x: finite(layer.x, 0, -5000, 5000), y: finite(layer.y, 0, -5000, 5000),
        width: finite(layer.width, 640, 40, 7680), height: finite(layer.height, 360, 8, 4320),
        rotation: finite(layer.rotation, 0, -360, 360), opacity: finite(layer.opacity, 1, 0, 1),
        visible: layer.visible !== false, locked: layer.locked === true,
        sourceId: text(layer.sourceId, '', 120) || undefined, src: sourceUrl(layer.src, type),
        text: text(layer.text, '', 4000) || undefined, subtext: text(layer.subtext, '', 1000) || undefined,
        fontSize: finite(layer.fontSize, 72, 12, 300), textColor: color(layer.textColor, '#f4f5f2'), backgroundColor: color(layer.backgroundColor, '#111820'),
        align: ['left', 'center', 'right'].includes(String(layer.align)) ? layer.align as StudioLayer['align'] : 'left',
        fit: ['cover', 'contain', 'fill'].includes(String(layer.fit)) ? layer.fit as StudioLayer['fit'] : 'cover',
        cropTop: finite(layer.cropTop, 0, 0, 45), cropRight: finite(layer.cropRight, 0, 0, 45), cropBottom: finite(layer.cropBottom, 0, 0, 45), cropLeft: finite(layer.cropLeft, 0, 0, 45),
        brightness: finite(layer.brightness, 100, 0, 200), contrast: finite(layer.contrast, 100, 0, 200), saturation: finite(layer.saturation, 100, 0, 200), hue: finite(layer.hue, 0, -180, 180), blur: finite(layer.blur, 0, 0, 30),
        chromaKey: layer.chromaKey === true, chromaColor: color(layer.chromaColor, '#00ff00'), chromaSimilarity: finite(layer.chromaSimilarity, 35, 0, 100), loop: layer.loop !== false,
        // Game capture targeting survives export/import (OBS game_capture
        // imports map into exactly these fields).
        gameTitle: text(layer.gameTitle, '', 120) || undefined,
        gameExe: text(layer.gameExe, '', 120) || undefined,
        gameAnyFullscreen: layer.gameAnyFullscreen === true ? true : undefined,
      }
    })
    return { id, name: text(scene.name, `Scene ${sceneIndex + 1}`, 120), background: color(scene.background, '#111820'), backgroundImage: sourceUrl(scene.backgroundImage, 'image'), layers }
  })
  return { scenes, sceneIds }
}

export function validateProject(raw: unknown): ProjectSnapshot {
  if (!raw || typeof raw !== 'object') throw new Error('This file is not a Syrudas project')
  const value = raw as Record<string, unknown>
  if (value.format !== 'syrudas-project' || value.version !== 1) throw new Error('Unsupported project format or version')
  const { scenes, sceneIds } = validateSceneList(value.scenes, 'main')
  const vertical = value.verticalScenes !== undefined ? validateSceneList(value.verticalScenes, 'vertical') : null
  const rawEncoder = (value.encoder ?? {}) as Record<string, unknown>
  const encoder: EncoderSettings = {
    resolution: ['3840x2160', '2560x1440', '1920x1080', '1280x720'].includes(String(rawEncoder.resolution)) ? rawEncoder.resolution as EncoderSettings['resolution'] : defaultEncoder.resolution,
    fps: rawEncoder.fps === 60 ? 60 : 30, codec: ['AV1', 'VP9', 'H.264'].includes(String(rawEncoder.codec)) ? rawEncoder.codec as EncoderSettings['codec'] : 'H.264',
    bitrate: finite(rawEncoder.bitrate, 12, 4, 80), audioBitrate: finite(rawEncoder.audioBitrate, 192, 96, 320), keyframeInterval: finite(rawEncoder.keyframeInterval, 2, 1, 4),
    rateControl: 'CBR',
    videoEncoder: normalizeHardwareEncoder(rawEncoder.videoEncoder),
    qualityPreset: ['quality', 'balanced', 'low-latency'].includes(String(rawEncoder.qualityPreset)) ? rawEncoder.qualityPreset as EncoderSettings['qualityPreset'] : 'balanced',
    ...validateAdvancedEncoder(rawEncoder),
  }
  const destinations = Array.isArray(value.destinations) ? value.destinations.slice(0, 16).map((raw, index) => {
    const item = (raw ?? {}) as Record<string, unknown>
    const serverUrl = text(item.serverUrl, '', 2048)
    // Empty is allowed: some platforms (LinkedIn, X, Rumble…) issue a
    // per-account or per-event ingest URL that the user pastes in later.
    if (serverUrl && !/^rtmps?:\/\//i.test(serverUrl)) throw new Error(`Destination ${index + 1} has an invalid RTMP URL`)
    const encoderOverride = validateOverride(item.encoderOverride)
    const audioOverride = validateAudioOverride(item.audioOverride)
    return { id: text(item.id, `destination-${index}`, 80), name: text(item.name, `Destination ${index + 1}`, 80), handle: text(item.handle, 'Custom RTMP', 80), color: color(item.color, '#d9ff63'), enabled: item.enabled === true, serverUrl, canvas: item.canvas === 'vertical' ? 'vertical' as const : item.canvas === 'both' ? 'both' as const : 'main' as const, ...(encoderOverride ? { encoderOverride } : {}), ...(audioOverride ? { audioOverride } : {}), ...(item.enhancedBroadcasting === true ? { enhancedBroadcasting: true as const } : {}) }
  }) : defaultDestinations
  const audio = Array.isArray(value.audio) ? value.audio.slice(0, 32).map((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>
    const filters = (item.filters ?? {}) as Record<string, unknown>
    return { id: text(item.id, '', 100), volume: finite(item.volume, 72, 0, 100), muted: item.muted === true, monitor: item.monitor === true, mixMain: item.mixMain !== false, mixVertical: item.mixVertical !== false, mixVod: item.mixVod !== false, filters: {
      noiseSuppression: filters.noiseSuppression !== false, echoCancellation: filters.echoCancellation !== false, autoGainControl: filters.autoGainControl !== false,
      gateEnabled: filters.gateEnabled === true, gateThreshold: finite(filters.gateThreshold, -45, -80, 0), compressorEnabled: filters.compressorEnabled !== false,
      compressorThreshold: finite(filters.compressorThreshold, -18, -60, 0), compressorRatio: finite(filters.compressorRatio, 3, 1, 20), eqLow: finite(filters.eqLow, 0, -12, 12), eqMid: finite(filters.eqMid, 0, -12, 12), eqHigh: finite(filters.eqHigh, 0, -12, 12), limiterEnabled: filters.limiterEnabled !== false,
    } }
  }) : []
  const rules = validateRules(value.rules, scenes, vertical?.scenes ?? [])
  const presets = validatePresets(value.presets)
  return {
    format: 'syrudas-project', version: 1, name: text(value.name, 'Untitled production', 120), savedAt: text(value.savedAt, new Date().toISOString(), 40),
    scenes, activeSceneId: sceneIds.has(String(value.activeSceneId)) ? String(value.activeSceneId) : scenes[0].id, encoder, destinations, audio,
    ...(vertical ? { verticalScenes: vertical.scenes, verticalActiveSceneId: vertical.sceneIds.has(String(value.verticalActiveSceneId)) ? String(value.verticalActiveSceneId) : vertical.scenes[0].id } : {}),
    ...(rules.length ? { rules } : {}),
    ...(presets.length ? { presets } : {}),
  }
}

export function createProject(input: ProjectInput): ProjectSnapshot {
  return validateProject({
    format: 'syrudas-project', version: 1, name: input.name, savedAt: new Date().toISOString(),
    scenes: input.scenes, activeSceneId: input.activeSceneId, encoder: input.encoder, destinations: input.destinations,
    audio: input.sources.filter((source) => source.type === 'microphone' || source.type === 'audio' || source.type === 'app-audio').map(({ id, volume, muted, monitor, mixMain, mixVertical, mixVod, filters }) => ({ id, volume, muted, monitor, mixMain, mixVertical, mixVod, filters })),
    ...(input.verticalScenes?.length ? { verticalScenes: input.verticalScenes, verticalActiveSceneId: input.verticalActiveSceneId } : {}),
    ...(input.rules?.length ? { rules: input.rules } : {}),
    ...(input.presets?.length ? { presets: input.presets } : {}),
  })
}
