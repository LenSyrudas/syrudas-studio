import type { Scene } from './types/studio'

/**
 * Pure scene-list operations shared by the main and vertical tracks.
 * Each returns a new list; invalid operations return the input unchanged (or null
 * for deletion) so callers can decide how to surface the rejection.
 */

export function renameSceneInList(scenes: Scene[], id: string, name: string): Scene[] {
  const trimmed = name.trim()
  if (!trimmed || !scenes.some((scene) => scene.id === id)) return scenes
  return scenes.map((scene) => scene.id === id ? { ...scene, name: trimmed } : scene)
}

/** Deleting the last scene would leave the canvas empty — refuse it. */
export function deleteSceneFromList(scenes: Scene[], id: string): Scene[] | null {
  if (scenes.length <= 1 || !scenes.some((scene) => scene.id === id)) return null
  return scenes.filter((scene) => scene.id !== id)
}

export function reorderSceneInList(scenes: Scene[], id: string, direction: 1 | -1): Scene[] {
  const index = scenes.findIndex((scene) => scene.id === id)
  const target = index + direction
  if (index < 0 || target < 0 || target >= scenes.length) return scenes
  const next = [...scenes]
  const [scene] = next.splice(index, 1)
  next.splice(target, 0, scene)
  return next
}
