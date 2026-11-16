import type { Destination, EncoderSettings, OutputPreset } from './types/studio'

const uid = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`

/** Capture the current output setup (encoder + per-destination routing) as a named preset. Stream keys are never stored. */
export function snapshotPreset(name: string, encoder: EncoderSettings, destinations: Destination[]): OutputPreset {
  return {
    id: `preset-${uid()}`,
    name: name.trim().slice(0, 80) || 'Custom setup',
    encoder: { ...encoder },
    destinations: destinations.map((destination) => ({
      id: destination.id,
      enabled: destination.enabled,
      canvas: destination.canvas ?? 'main',
      serverUrl: destination.serverUrl,
      ...(destination.encoderOverride ? { encoderOverride: { ...destination.encoderOverride } } : {}),
      ...(destination.audioOverride ? { audioOverride: { volume: destination.audioOverride.volume, mutedSources: [...(destination.audioOverride.mutedSources ?? [])] } } : {}),
      ...(destination.enhancedBroadcasting ? { enhancedBroadcasting: true as const } : {}),
    })),
  }
}

/**
 * Apply a preset to the live studio: the encoder is replaced wholesale, and
 * destinations are merged by id (name, handle, and color survive; unknown
 * destinations keep their current routing and stay untouched).
 */
export function applyPreset(preset: OutputPreset, destinations: Destination[]): { encoder: EncoderSettings; destinations: Destination[] } {
  const byId = new Map(preset.destinations.map((entry) => [entry.id, entry]))
  return {
    encoder: { ...preset.encoder },
    destinations: destinations.map((destination) => {
      const saved = byId.get(destination.id)
      if (!saved) return destination
      return {
        ...destination,
        enabled: saved.enabled,
        canvas: saved.canvas,
        serverUrl: saved.serverUrl,
        encoderOverride: saved.encoderOverride ? { ...saved.encoderOverride } : undefined,
        audioOverride: saved.audioOverride ? { volume: saved.audioOverride.volume, mutedSources: [...(saved.audioOverride.mutedSources ?? [])] } : undefined,
        enhancedBroadcasting: saved.enhancedBroadcasting === true ? true : undefined,
      }
    }),
  }
}

/** One-line summary shown in the preset picker. */
export function describePreset(preset: OutputPreset): string {
  const enabled = preset.destinations.filter((destination) => destination.enabled)
  return `${preset.encoder.resolution.replace('x', '×')} · ${preset.encoder.fps} fps · ${preset.encoder.bitrate} Mbps — ${enabled.length} output${enabled.length === 1 ? '' : 's'}`
}
