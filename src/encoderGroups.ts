import type { Destination, DestinationAudioOverride, DestinationEncoderOverride, EncoderSettings } from './types/studio.ts'
import type { NativeStatus } from './types/native'
import { clampToPlatformProfile, resolveStreamCodec, type CodecCapabilities } from './platformProfiles.ts'

/**
 * Per-platform encoder grouping.
 *
 * Destinations with identical effective encoder settings share one native
 * encode session (the FFmpeg pipeline scales and rate-shapes per session, so a
 * 720p/6 Mbps Twitch session and a 1080p/17 Mbps YouTube session can both be
 * fed from the same canvas capture). A dedicated session per distinct settings
 * set keeps parallel hardware encodes to the practical minimum — GPU vendors
 * cap concurrent sessions, so the group count is hard-capped.
 */

/** Hardware encoders typically allow only a handful of concurrent sessions; recording and the vertical track may each hold one already. */
export const MAX_ENCODER_GROUPS = 4

/** Merge a destination's override onto the master encoder settings. */
export function effectiveEncoder(base: EncoderSettings, override?: DestinationEncoderOverride): EncoderSettings {
  if (!override) return { ...base, streamCodec: base.streamCodec ?? 'H.264' }
  return {
    ...base,
    bitrate: override.bitrate ?? base.bitrate,
    audioBitrate: override.audioBitrate ?? base.audioBitrate,
    resolution: (override.resolution ?? base.resolution) as EncoderSettings['resolution'],
    fps: override.fps ?? base.fps,
    videoEncoder: override.videoEncoder ?? base.videoEncoder,
    streamCodec: override.streamCodec && override.streamCodec !== 'auto' ? override.streamCodec : base.streamCodec ?? 'H.264',
  }
}

export interface EncoderGroup {
  /** Stable session id for the native encoder pool. */
  id: string
  settings: EncoderSettings
  destinations: Destination[]
  /** Twitch Enhanced Broadcasting: this session publishes a multitrack ladder. */
  multitrack?: MultitrackTrack[]
  /** Custom per-platform audio mix; sessions without it share the program mix. */
  audioMix?: AudioMixConfig
}

/** A normalized per-platform audio mix: master volume plus silenced sources. */
export interface AudioMixConfig {
  volume: number
  mutedSources: string[]
}

/**
 * Normalize a destination's audio override into a canonical mix config.
 * Returns undefined when the override is absent or a no-op (full volume, no
 * mutes) so such destinations keep sharing the program-mix session.
 */
export function normalizeAudioOverride(override?: DestinationAudioOverride): AudioMixConfig | undefined {
  if (!override) return undefined
  const volume = Math.max(0, Math.min(100, Math.round(override.volume ?? 100)))
  const mutedSources = [...new Set(override.mutedSources ?? [])].sort()
  if (volume === 100 && !mutedSources.length) return undefined
  return { volume, mutedSources }
}

/** Canonical id for a mix config — identical mixes share one mixer bus. */
export function audioMixId(mix: AudioMixConfig): string {
  return `mix-${mix.volume}-${mix.mutedSources.join('.')}`
}

/** One rung of an Enhanced Broadcasting quality ladder. */
export interface MultitrackTrack {
  width: number
  height: number
  fps: number
  bitrate: number
}

/**
 * Build the client-side encode ladder for Twitch Enhanced Broadcasting: the
 * source encode plus up to two lower rungs (720p and 480p), matching the
 * multi-encode pattern of Twitch's Enhanced Broadcasting. Rungs larger than
 * the source are dropped; the source keeps its configured settings.
 */
export function multitrackLadder(settings: EncoderSettings): MultitrackTrack[] {
  const [sourceWidth, sourceHeight] = settings.resolution.split('x').map(Number)
  const ladder: MultitrackTrack[] = [
    { width: sourceWidth, height: sourceHeight, fps: settings.fps, bitrate: Math.min(8, settings.bitrate) },
    { width: 1280, height: 720, fps: Math.min(settings.fps, 60), bitrate: Math.min(4, settings.bitrate * 0.6) },
    { width: 854, height: 480, fps: 30, bitrate: 1.2 },
  ]
  return ladder.filter((track, index) => index === 0 || track.height < sourceHeight)
}

/** Fields that force a separate encode session when they differ. */
const groupKey = (settings: EncoderSettings) => [settings.resolution, settings.fps, settings.bitrate, settings.audioBitrate, settings.videoEncoder, settings.streamCodec ?? 'H.264', settings.nvencPreset ?? '', settings.tuning ?? '', settings.multipass ?? '', settings.bFrames ?? '', settings.profile ?? ''].join('|')
const mixKey = (mix?: AudioMixConfig) => mix ? audioMixId(mix) : ''

/**
 * Group enabled destinations by their effective encoder settings and audio mix.
 * Order is stable: the first-seen settings set keeps its position.
 * Enhanced Broadcasting destinations always get a solo session — the ladder
 * is published over a single multitrack connection to that destination.
 * Destinations with distinct audio mixes never share a session: their audio
 * differs, so the copy-only output split no longer applies.
 * Stream codec is part of the grouping: 'auto' resolves per destination to the
 * platform's preference (AV1/HEVC for YouTube when the GPU probes capable,
 * H.264 elsewhere), so a YouTube HEVC session and a Facebook H.264 session run
 * side by side. Settings are auto-clamped to each platform's limits (bitrate,
 * fps, resolution, audio, 2s CBR keyframes), so sessions conform by
 * construction and preflight only blocks on unfixable conflicts.
 */
export function groupDestinationsByEncoder(destinations: Destination[], base: EncoderSettings, codecCapabilities: CodecCapabilities = {}): EncoderGroup[] {
  const groups: EncoderGroup[] = []
  const byKey = new Map<string, EncoderGroup>()
  for (const destination of destinations) {
    const effective = effectiveEncoder(base, destination.encoderOverride)
    const resolved = { ...effective, streamCodec: resolveStreamCodec(destination, destination.encoderOverride?.streamCodec, codecCapabilities) }
    const settings = clampToPlatformProfile(resolved, destination).settings
    const audioMix = normalizeAudioOverride(destination.audioOverride)
    const key = destination.enhancedBroadcasting ? `eb|${destination.id}` : `${groupKey(settings)}|${mixKey(audioMix)}`
    let group = byKey.get(key)
    if (!group) {
      group = { id: `g${groups.length}`, settings, destinations: [], ...(destination.enhancedBroadcasting ? { multitrack: multitrackLadder(settings) } : {}), ...(audioMix ? { audioMix } : {}) }
      byKey.set(key, group)
      groups.push(group)
    }
    group.destinations.push(destination)
  }
  return groups
}

/** Human-readable summary of a group's encode, e.g. "1920×1080 · 60 fps · 6 Mbps". */
export function describeGroup(group: EncoderGroup): string {
  const base = `${group.settings.resolution.replace('x', '×')} · ${group.settings.fps} fps · ${group.settings.bitrate} Mbps`
  const codec = group.settings.streamCodec && group.settings.streamCodec !== 'H.264' ? ` · ${group.settings.streamCodec}` : ''
  const audio = group.audioMix ? ' · custom mix' : ''
  if (group.multitrack) return `${base}${codec} · Enhanced Broadcasting (${group.multitrack.length} encodes)${audio}`
  return `${base}${codec}${audio}`
}

/**
 * Fold per-session native statuses into one studio-level status: any error
 * wins, then busy states, then live. Destination health from every session is
 * concatenated so reconnect toasts and the outputs panel keep working.
 */
export function aggregateSessionStatuses(statuses: Record<string, NativeStatus>): NativeStatus {
  const sessions = Object.values(statuses)
  if (!sessions.length) return { state: 'idle', message: 'Native engine available' }
  const priority: Array<NativeStatus['state']> = ['error', 'stopping', 'starting', 'live', 'stopped']
  const state = priority.find((candidate) => sessions.some((status) => status.state === candidate)) ?? sessions[0].state
  const lead = sessions.find((status) => status.state === state) ?? sessions[0]
  const live = sessions.filter((status) => status.state === 'live')
  return {
    ...lead,
    state,
    outputs: sessions.flatMap((status) => status.outputs ?? []),
    destinationHealth: sessions.flatMap((status) => status.destinationHealth ?? []),
    fps: live.length ? Math.max(...live.map((status) => status.fps ?? 0)) : lead.fps,
  }
}
