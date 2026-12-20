import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import type { Scene } from '../types/studio'

export interface GameFrame { frame: VideoFrame; width: number; height: number; receivedAt: number }

/**
 * Runs one syrudas-gamecap helper per 'game' layer on any scene and keeps the
 * latest NV12 frame as a VideoFrame keyed by layer id. Capture starts and
 * stops automatically as layers are added, edited, or removed.
 */
export function useGameCapture(scenes: Scene[]) {
  const frames = useRef(new Map<string, GameFrame>())
  const desired = useRef(new Map<string, { title: string; exe: string; anyFullscreen: boolean }>())
  const [statuses, setStatuses] = useState<Record<string, string>>({})
  const signature = scenes.flatMap((scene) => scene.layers.filter((layer) => layer.type === 'game').map((layer) => `${layer.id}|${layer.gameTitle ?? ''}|${layer.gameExe ?? ''}|${layer.gameAnyFullscreen ? 1 : 0}`)).join('\n')

  useEffect(() => {
    const bridge = window.syrudasNative
    if (!bridge?.startGameCapture) return
    const next = new Map(scenes.flatMap((scene) => scene.layers.filter((layer) => layer.type === 'game').map((layer) => [layer.id, { title: layer.gameTitle ?? '', exe: layer.gameExe ?? '', anyFullscreen: layer.gameAnyFullscreen === true }])))
    for (const [id] of desired.current) {
      if (!next.has(id)) {
        void bridge.stopGameCapture(`game-${id}`)
        desired.current.delete(id)
        frames.current.get(id)?.frame.close()
        frames.current.delete(id)
        setStatuses((current) => { const rest = { ...current }; delete rest[id]; return rest })
      }
    }
    for (const [id, config] of next) {
      const existing = desired.current.get(id)
      if (existing && existing.title === config.title && existing.exe === config.exe && existing.anyFullscreen === config.anyFullscreen) continue
      if (existing) void bridge.stopGameCapture(`game-${id}`)
      desired.current.set(id, config)
      setStatuses((current) => ({ ...current, [id]: 'Hooking game…' }))
      void bridge.startGameCapture({ id: `game-${id}`, ...config }).then((result) => {
        if (!result.ok) setStatuses((current) => ({ ...current, [id]: result.error ?? 'Game capture could not start' }))
      }).catch((error: unknown) => setStatuses((current) => ({ ...current, [id]: error instanceof Error ? error.message : 'Game capture could not start' })))
    }
  }, [signature, scenes])

  useEffect(() => {
    const bridge = window.syrudasNative
    if (!bridge?.onGameFrame) return
    const frameCache = frames.current
    const desiredMap = desired.current
    const offFrame = bridge.onGameFrame((incoming) => {
      const id = incoming.id.replace(/^game-/, '')
      if (!desired.current.has(id)) return
      try {
        const frame = new VideoFrame(incoming.data, {
          format: 'NV12',
          codedWidth: incoming.width,
          codedHeight: incoming.height,
          timestamp: performance.now() * 1000,
        })
        frameCache.get(id)?.frame.close()
        frameCache.set(id, { frame, width: incoming.width, height: incoming.height, receivedAt: Date.now() })
      } catch { /* a frame that fails to decode is simply skipped */ }
    })
    const offStatus = bridge.onGameCaptureStatus((status) => {
      const id = status.id.replace(/^game-/, '')
      if (!desired.current.has(id)) return
      const target = desired.current.get(id)
      if (status.state === 'hooked') setStatuses((current) => ({ ...current, [id]: '' }))
      else if (status.state === 'waiting') {
        // Say what the capture is looking for: a bare "waiting" left users
        // guessing whether anything was wrong at all.
        const label = target?.anyFullscreen
          ? 'a game covering a display'
          : `"${target?.title || target?.exe || 'the game'}"`
        const detail = target?.exe
          ? `Looking for ${label} — open the game and it attaches itself`
          : `Looking for ${label} — open the game; if nothing happens within ~10 seconds, remove this source and re-add the game from Sources → Games (it then remembers the game's program name, which survives title changes)`
        setStatuses((current) => ({ ...current, [id]: detail }))
        toast.info(detail, { duration: 10000 })
      } else if (status.state === 'detached') {
        setStatuses((current) => ({ ...current, [id]: 'Game closed — waiting for the next fullscreen game' }))
      } else if (status.state === 'retrying') {
        // Anti-cheat titles: the capture retries once in compatibility mode
        // (Rocket League, Fortnite…). No user action needed.
        setStatuses((current) => ({ ...current, [id]: status.message ?? 'Retrying with anti-cheat compatibility…' }))
        toast.info(status.message ?? 'Retrying with anti-cheat compatibility…')
      } else if (status.state === 'error') {
        setStatuses((current) => ({ ...current, [id]: status.message ?? 'Game capture failed' }))
        toast.error(status.message ?? 'Game capture failed')
      } else if (status.state === 'stopped') {
        frameCache.get(id)?.frame.close()
        frameCache.delete(id)
      }
    })
    return () => {
      offFrame(); offStatus()
      for (const id of desiredMap.keys()) void bridge.stopGameCapture(`game-${id}`)
      for (const entry of frameCache.values()) entry.frame.close()
      frameCache.clear()
      desiredMap.clear()
    }
  }, [])

  return { frames, statuses }
}
