import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { deleteSceneFromList, renameSceneInList, reorderSceneInList } from '../sceneOps'
import type { LayerType, Scene, StudioLayer } from '../types/studio'

/** Logical coordinate space of the vertical canvas (9:16 portrait). */
export const VERTICAL_WIDTH = 1080
export const VERTICAL_HEIGHT = 1920
export const VERTICAL_RESOLUTIONS = ['720x1280', '1080x1920', '1440x2560', '2160x3840'] as const
export type VerticalResolution = (typeof VERTICAL_RESOLUTIONS)[number]

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

export const defaultVerticalScenes: Scene[] = [
  {
    id: 'vertical-main',
    name: 'Vertical main',
    background: '#090d12',
    layers: [
      {
        id: 'vertical-camera', name: 'Camera frame', type: 'camera', sourceId: 'camera-1',
        x: 60, y: 330, width: 960, height: 960,
        rotation: 0, opacity: 1, visible: true, locked: false, backgroundColor: '#111820',
      },
      {
        id: 'vertical-title', name: 'Headline', type: 'text',
        x: 60, y: 1360, width: 960, height: 300,
        rotation: 0, opacity: 1, visible: true, locked: false,
        text: 'GOING VERTICAL', subtext: 'SHORTS • REELS • TIKTOK',
        fontSize: 74, textColor: '#f4f5f2', align: 'left',
      },
      {
        id: 'vertical-brand', name: 'Broadcast bug', type: 'text',
        x: 60, y: 84, width: 620, height: 70,
        rotation: 0, opacity: 1, visible: true, locked: false,
        text: 'SYRUDAS / VERTICAL', subtext: undefined,
        fontSize: 30, textColor: '#efffa8', align: 'left',
      },
    ],
  },
]

function loadScenes(): Scene[] {
  try {
    const saved = localStorage.getItem('emit-vertical-scenes')
    if (saved) {
      const parsed = JSON.parse(saved)
      if (Array.isArray(parsed) && parsed.length) return parsed
    }
  } catch { /* Fall back to the default portrait collection. */ }
  return defaultVerticalScenes
}

/**
 * The Aitum-style vertical track: an independent portrait scene collection with
 * its own active scene, layer editing, and persistence. Shares media sources
 * with the main canvas through the layers' sourceId references.
 */
export function useVerticalStudio() {
  const [scenes, setScenes] = useState<Scene[]>(loadScenes)
  const [activeSceneId, setActiveSceneId] = useState(() => loadScenes()[0]?.id ?? 'vertical-main')
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null)
  const [resolution, setResolution] = useState<VerticalResolution>(() => {
    const saved = localStorage.getItem('emit-vertical-resolution')
    return (VERTICAL_RESOLUTIONS as readonly string[]).includes(saved ?? '') ? saved as VerticalResolution : '1080x1920'
  })
  const [enabled, setEnabledState] = useState(() => localStorage.getItem('emit-vertical-enabled') === 'true')

  const activeScene = scenes.find((scene) => scene.id === activeSceneId) ?? scenes[0]
  const selectedLayer = activeScene?.layers.find((layer) => layer.id === selectedLayerId) ?? null

  useEffect(() => {
    try { localStorage.setItem('emit-vertical-scenes', JSON.stringify(scenes)) } catch { /* Storage can be full for large image layers. */ }
  }, [scenes])
  useEffect(() => { localStorage.setItem('emit-vertical-resolution', resolution) }, [resolution])
  useEffect(() => { localStorage.setItem('emit-vertical-enabled', String(enabled)) }, [enabled])

  const setEnabled = useCallback((value: boolean) => {
    setEnabledState(value)
    if (!value) setSelectedLayerId(null)
  }, [])

  const updateLayer = useCallback((id: string, patch: Partial<StudioLayer>) => {
    setScenes((current) => current.map((scene) => scene.id === activeSceneId
      ? { ...scene, layers: scene.layers.map((layer) => layer.id === id ? { ...layer, ...patch } : layer) }
      : scene))
  }, [activeSceneId])

  const addLayer = useCallback((type: LayerType, extra: Partial<StudioLayer> = {}) => {
    const labels: Record<LayerType, string> = { camera: 'Camera', screen: 'Display', text: 'Text', image: 'Image', chat: 'Chat', timer: 'Countdown', shape: 'Shape', media: 'Media', alert: 'Live alerts', browser: 'Browser', game: 'Game capture' }
    const layer: StudioLayer = {
      id: uid(), name: `${labels[type]} ${activeScene.layers.filter((item) => item.type === type).length + 1}`, type,
      x: type === 'text' ? 90 : 190, y: type === 'text' ? 700 : 480,
      width: type === 'text' ? 700 : type === 'chat' ? 700 : type === 'browser' ? 900 : 700,
      height: type === 'text' ? 180 : type === 'chat' ? 520 : type === 'shape' ? 10 : type === 'browser' ? 1400 : 700,
      rotation: 0, opacity: 1, visible: true, locked: false,
      text: type === 'text' ? 'YOUR MESSAGE\nGOES HERE' : type === 'timer' ? '05:00' : undefined,
      subtext: type === 'text' ? 'DOUBLE-CLICK TEXT TO MAKE IT YOURS' : undefined,
      fontSize: type === 'timer' ? 130 : 64, textColor: '#f4f5f2', backgroundColor: type === 'shape' ? '#d9ff63' : '#111820',
      align: 'left', src: type === 'browser' ? 'https://example.com' : undefined, ...extra,
    }
    setScenes((current) => current.map((scene) => scene.id === activeSceneId ? { ...scene, layers: [...scene.layers, layer] } : scene))
    setSelectedLayerId(layer.id)
    return layer.id
  }, [activeScene, activeSceneId])

  const deleteLayer = useCallback((id: string) => {
    setScenes((current) => current.map((scene) => scene.id === activeSceneId ? { ...scene, layers: scene.layers.filter((layer) => layer.id !== id) } : scene))
    setSelectedLayerId(null)
  }, [activeSceneId])

  const reorderLayer = useCallback((id: string, direction: 1 | -1) => {
    setScenes((current) => current.map((scene) => {
      if (scene.id !== activeSceneId) return scene
      const index = scene.layers.findIndex((layer) => layer.id === id)
      const target = index + direction
      if (index < 0 || target < 0 || target >= scene.layers.length) return scene
      const layers = [...scene.layers]
      const [layer] = layers.splice(index, 1)
      layers.splice(target, 0, layer)
      return { ...scene, layers }
    }))
  }, [activeSceneId])

  const addScene = useCallback(() => {
    const scene: Scene = {
      id: uid(), name: `Vertical scene ${scenes.length + 1}`, background: '#111820', layers: [{
        id: uid(), name: 'Scene title', type: 'text', x: 190, y: 860, width: 700, height: 200,
        rotation: 0, opacity: 1, visible: true, locked: false, text: 'A NEW SCENE', subtext: 'ADD SOURCES AND MAKE IT YOURS',
        fontSize: 64, textColor: '#f4f5f2', align: 'center',
      }],
    }
    setScenes((current) => [...current, scene])
    setActiveSceneId(scene.id)
    setSelectedLayerId(scene.layers[0].id)
  }, [scenes.length])

  const duplicateScene = useCallback((id: string) => {
    const original = scenes.find((scene) => scene.id === id)
    if (!original) return
    const copy = { ...original, id: uid(), name: `${original.name} copy`, layers: original.layers.map((layer) => ({ ...layer, id: uid() })) }
    setScenes((current) => [...current, copy])
    setActiveSceneId(copy.id)
  }, [scenes])

  const renameScene = useCallback((id: string, name: string) => {
    setScenes((current) => renameSceneInList(current, id, name))
  }, [])

  const deleteScene = useCallback((id: string) => {
    const next = deleteSceneFromList(scenes, id)
    if (!next) {
      toast.error(scenes.length <= 1 ? 'Keep at least one scene' : 'Scene not found')
      return false
    }
    setScenes(next)
    if (activeSceneId === id) {
      setActiveSceneId(next[0].id)
      setSelectedLayerId(null)
    }
    return true
  }, [activeSceneId, scenes])

  const reorderScene = useCallback((id: string, direction: 1 | -1) => {
    setScenes((current) => reorderSceneInList(current, id, direction))
  }, [])

  /** Copy a layer from the main landscape canvas, remapped into portrait space. */
  const importLayer = useCallback((layer: StudioLayer) => {
    const scaleX = VERTICAL_WIDTH / 1920
    const scaleY = VERTICAL_HEIGHT / 1080
    const scale = Math.min(scaleX, scaleY)
    const imported: StudioLayer = {
      ...layer,
      id: uid(),
      name: `${layer.name} (vertical)`,
      x: Math.round(Math.max(0, Math.min(VERTICAL_WIDTH - 40, layer.x * scaleX))),
      y: Math.round(Math.max(0, Math.min(VERTICAL_HEIGHT - 40, layer.y * scaleY))),
      width: Math.round(Math.max(40, layer.width * scale)),
      height: Math.round(Math.max(40, layer.height * scale)),
      locked: false,
    }
    setScenes((current) => current.map((scene) => scene.id === activeSceneId ? { ...scene, layers: [...scene.layers, imported] } : scene))
    setSelectedLayerId(imported.id)
    toast.success(`${layer.name} remapped into the vertical scene`)
  }, [activeSceneId])

  const restoreScenes = useCallback((next: Scene[], nextActiveId?: string) => {
    if (!next.length) return
    setScenes(next)
    setActiveSceneId(next.some((scene) => scene.id === nextActiveId) ? nextActiveId! : next[0].id)
    setSelectedLayerId(null)
  }, [])

  /** Patch a layer by id across all vertical scenes — used by automation rules. */
  const patchLayerEverywhere = useCallback((layerId: string, patch: Partial<StudioLayer>) => {
    setScenes((current) => current.map((scene) => scene.layers.some((layer) => layer.id === layerId)
      ? { ...scene, layers: scene.layers.map((layer) => layer.id === layerId ? { ...layer, ...patch } : layer) }
      : scene))
  }, [])

  return {
    scenes, activeScene, activeSceneId, setActiveSceneId,
    selectedLayer, selectedLayerId, setSelectedLayerId,
    resolution, setResolution, enabled, setEnabled,
    logicalWidth: VERTICAL_WIDTH, logicalHeight: VERTICAL_HEIGHT,
    updateLayer, addLayer, deleteLayer, reorderLayer, patchLayerEverywhere,
    addScene, duplicateScene, renameScene, deleteScene, reorderScene, importLayer, restoreScenes,
  }
}
