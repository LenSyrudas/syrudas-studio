import type { ProjectSnapshot } from './project'
import type { StudioLayer } from './types/studio'

interface ObsItem { id?: number; name?: string; visible?: boolean; pos?: { x?: number; y?: number }; scale?: { x?: number; y?: number }; bounds?: { x?: number; y?: number }; bounds_type?: string; bounds_align?: number; align?: number; rot?: number; crop?: { left?: number; right?: number; top?: number; bottom?: number } }
interface ObsSource { name?: string; id?: string; settings?: Record<string, unknown>; versioned_id?: string }
export interface ObsAsset { name: string; mime: string; data: string }
export interface ObsImportResult { project: ProjectSnapshot; report: string[] }
const finite = (value: unknown, fallback = 0) => typeof value === 'number' && Number.isFinite(value) ? value : fallback
const obsColor = (value: unknown) => { const color = Number(value) >>> 0; return `#${[color & 255, (color >>> 8) & 255, (color >>> 16) & 255].map((part) => part.toString(16).padStart(2, '0')).join('')}` }
const cleanId = (value: unknown) => `obs-${String(value ?? Math.random().toString(36).slice(2)).replace(/[^a-zA-Z0-9_-]/g, '-')}`.slice(0, 120)

export function importObsProject(raw: unknown, assets: Record<string, ObsAsset>): ObsImportResult {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as Record<string, unknown>).sources)) throw new Error('This is not an OBS scene-collection JSON file')
  const root = raw as { sources?: ObsSource[]; current_scene?: string; current_program_scene?: string; name?: string }
  const sources = new Map((root.sources ?? []).map((source) => [source.name ?? '', source]))
  const report: string[] = []
  const sourceMap = new Map<ObsSource, StudioLayer['type']>()
  const typeMap: Record<string, StudioLayer['type']> = {
    text_ft2_source: 'text', text_gdiplus: 'text', text_gdiplus_v2: 'text', text_gdiplus_v3: 'text',
    image_source: 'image', browser_source: 'browser', ffmpeg_source: 'media', vlc_source: 'media',
    dshow_input: 'camera', monitor_capture: 'screen', display_capture: 'screen',
    window_capture: 'screen', game_capture: 'game', xcomposite_input: 'screen',
  }
  for (const source of sources.values()) {
    if (['scene', 'group'].includes(source.id ?? '')) continue
    const mapped = typeMap[source.id ?? '']
    if (mapped) sourceMap.set(source, mapped)
    else report.push(`${source.name || 'Unnamed source'} (${source.id || 'unknown'}): no compatible layer; re-create it manually.`)
  }
  const scenes = (root.sources ?? []).filter((source) => ['scene', 'group'].includes(source.id ?? '') && Array.isArray(source.settings?.items)).slice(0, 64).map((scene, sceneIndex) => {
    const items = (scene.settings?.items ?? []) as ObsItem[]
    const layers = items.slice(0, 100).map((item, index): StudioLayer | null => {
      const source = sources.get(item.name ?? '')
      if (!source) { report.push(`${scene.name}: ${item.name || `item ${index + 1}`} is missing from the OBS source table.`); return null }
      const type = sourceMap.get(source)
      if (!type) return null
      const settings = source.settings ?? {}
      const baseWidth = finite(settings.cx, finite(settings.width, type === 'text' ? 900 : type === 'browser' ? 1280 : 640))
      const baseHeight = finite(settings.cy, finite(settings.height, type === 'text' ? 180 : type === 'browser' ? 720 : 360))
      const hasBounds = item.bounds_type && item.bounds_type !== 'OBS_BOUNDS_NONE'
      const width = Math.max(40, hasBounds ? finite(item.bounds?.x, baseWidth) : baseWidth * finite(item.scale?.x, 1))
      const height = Math.max(type === 'text' ? 40 : 40, hasBounds ? finite(item.bounds?.y, baseHeight) : baseHeight * finite(item.scale?.y, 1))
      const align = finite(item.align)
      let x = finite(item.pos?.x, 80) - (align & 2 ? width : align & 1 ? width / 2 : 0)
      let y = finite(item.pos?.y, 80) - (align & 8 ? height : align & 4 ? height / 2 : 0)
      x = Math.max(-5000, Math.min(5000, x)); y = Math.max(-5000, Math.min(5000, y))
      const file = typeof settings.file === 'string' ? settings.file : typeof settings.local_file === 'string' ? settings.local_file : ''
      const asset = assets[file]
      const sourceId = `obs-source-${cleanId(source.name)}`
      if (type === 'media' && !asset) report.push(`${source.name}: media file could not be embedded; choose the file again in Syrudas.`)
      if (type === 'image' && !asset) report.push(`${source.name}: image file could not be embedded; choose the file again in Syrudas.`)
      if (type === 'camera' || type === 'screen') report.push(`${source.name}: transform preserved; select the matching device or capture in Syrudas before going live.`)
      if (source.id === 'vlc_source') report.push(`${source.name}: VLC playlists require a single media file in Syrudas.`)
      const font = settings.font && typeof settings.font === 'object' ? settings.font as Record<string, unknown> : {}
      // OBS game_capture keeps the target in settings.window ("title:class:exe")
      // and a capture mode; map it onto the native game-capture layer.
      const windowRef = typeof settings.window === 'string' ? settings.window : ''
      const gameExe = source.id === 'game_capture' ? (windowRef.split(':').pop() ?? '').trim() : ''
      const gameTitle = source.id === 'game_capture' ? (windowRef.split(':')[0] ?? '').trim() : ''
      if (source.id === 'game_capture') report.push(`${source.name}: mapped to Syrudas game capture${gameExe ? ` (${gameExe})` : ''}; it hooks the process the next time the game runs.`)
      return {
        id: cleanId(item.id ?? `${sceneIndex}-${index}`), name: String(source.name || item.name || `Layer ${index + 1}`).slice(0, 120), type,
        x, y, width, height, rotation: finite(item.rot), opacity: 1, visible: item.visible !== false, locked: false,
        sourceId: ['camera', 'screen', 'media'].includes(type) ? sourceId : undefined,
        gameTitle: source.id === 'game_capture' && gameTitle ? gameTitle : undefined,
        gameExe: gameExe || undefined,
        gameAnyFullscreen: source.id === 'game_capture' && settings.mode === 'any_fullscreen' ? true : undefined, src: type === 'browser' ? String(settings.url ?? '').slice(0, 2048) : asset?.data,
        text: type === 'text' ? String(settings.text ?? source.name ?? '').slice(0, 4000) : undefined,
        fontSize: type === 'text' ? finite(font.size, 72) : 72, textColor: obsColor(settings.color), backgroundColor: '#111820', align: 'left',
        cropLeft: Math.min(45, finite(item.crop?.left) / Math.max(1, baseWidth) * 100), cropRight: Math.min(45, finite(item.crop?.right) / Math.max(1, baseWidth) * 100),
        cropTop: Math.min(45, finite(item.crop?.top) / Math.max(1, baseHeight) * 100), cropBottom: Math.min(45, finite(item.crop?.bottom) / Math.max(1, baseHeight) * 100), fit: hasBounds ? 'fill' : 'cover', loop: settings.looping !== false,
      }
    }).filter((layer): layer is StudioLayer => Boolean(layer)).reverse()
    return { id: cleanId(scene.name || `scene-${sceneIndex}`), name: String(scene.name || `Scene ${sceneIndex + 1}`).slice(0, 120), background: '#111820', layers }
  })
  if (!scenes.length) throw new Error('No OBS scenes with source items were found')
  const active = scenes.find((scene) => scene.name === root.current_program_scene || scene.name === root.current_scene) ?? scenes[0]
  return { project: { format: 'syrudas-project', version: 1, name: root.name || 'Imported OBS collection', savedAt: new Date().toISOString(), scenes, activeSceneId: active.id, encoder: { resolution: '1920x1080', fps: 60, codec: 'H.264', bitrate: 12, audioBitrate: 320, keyframeInterval: 2, rateControl: 'CBR', videoEncoder: 'auto', qualityPreset: 'quality' }, destinations: [], audio: [] }, report }
}
