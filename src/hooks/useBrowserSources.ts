import { useEffect, useRef, useState } from 'react'
import type { Scene } from '../types/studio'

export interface BrowserFrame { bitmap: ImageBitmap; width: number; height: number; receivedAt: number }

export function useBrowserSources(scenes: Scene[]) {
  const frames = useRef(new Map<string, BrowserFrame>())
  const desired = useRef(new Map<string, string>())
  const pending = useRef(new Set<string>())
  const [errors, setErrors] = useState<Record<string, string>>({})
  const signature = scenes.flatMap((scene) => scene.layers.filter((layer) => layer.type === 'browser').map((layer) => `${layer.id}|${layer.src ?? ''}`)).join('\n')

  useEffect(() => {
    const bridge = window.syrudasNative
    if (!bridge) return
    const next = new Map(scenes.flatMap((scene) => scene.layers.filter((layer) => layer.type === 'browser').map((layer) => [layer.id, layer.src ?? ''])))
    // Diff against the PREVIOUS desired set: iterating the freshly assigned
    // map made the removal loop unreachable and leaked every deleted browser
    // source (up to the native cap of 8) plus its ImageBitmap.
    for (const [id] of desired.current) {
      if (!next.has(id)) {
        void bridge.closeBrowserSource(`browser-${id}`)
        frames.current.get(id)?.bitmap.close()
        frames.current.delete(id)
        setErrors((current) => {
          if (!(id in current)) return current
          const rest = { ...current }
          delete rest[id]
          return rest
        })
      }
    }
    desired.current = next
    for (const [id, url] of next) {
      if (!url) continue
      void bridge.openBrowserSource({ id: `browser-${id}`, url }).then((result) => {
        setErrors((current) => ({ ...current, [id]: result.ok ? '' : result.error ?? 'Browser source could not load' }))
      }).catch((error: unknown) => setErrors((current) => ({ ...current, [id]: error instanceof Error ? error.message : 'Browser source could not load' })))
    }
  }, [signature, scenes])

  useEffect(() => {
    const bridge = window.syrudasNative
    if (!bridge) return
    const frameCache = frames.current
    const offFrame = bridge.onBrowserFrame((frame) => {
      const id = frame.id.replace(/^browser-/, '')
      if (!desired.current.has(id) || pending.current.has(id)) return
      pending.current.add(id)
      void createImageBitmap(new Blob([frame.image], { type: 'image/png' })).then((bitmap) => {
        frames.current.get(id)?.bitmap.close()
        frames.current.set(id, { bitmap, width: frame.width, height: frame.height, receivedAt: Date.now() })
      }).catch(() => undefined).finally(() => pending.current.delete(id))
    })
    const offError = bridge.onBrowserError(({ id, error }) => setErrors((current) => ({ ...current, [id.replace(/^browser-/, '')]: error })))
    return () => {
      offFrame(); offError()
      for (const id of desired.current.keys()) void bridge.closeBrowserSource(`browser-${id}`)
      for (const frame of frameCache.values()) frame.bitmap.close()
      frameCache.clear()
      desired.current.clear()
    }
  }, [])

  return { frames, errors }
}
