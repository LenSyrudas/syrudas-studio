import type { Destination, DestinationEncoderOverride, EncoderSettings } from './types/studio'
import { effectiveEncoder } from './encoderGroups.ts'

export type PlatformProfileId = 'youtube' | 'twitch' | 'kick' | 'facebook' | 'linkedin'
export type StreamCodec = 'H.264' | 'HEVC' | 'AV1'

/** GPU codecs probed on the encoder that will run the session; H.264 is implied when any encoder is available. */
export interface CodecCapabilities {
  hevc?: boolean
  av1?: boolean
}

export interface PlatformEncodingProfile {
  id: PlatformProfileId
  name: string
  summary: string
  detail: string
  settings: EncoderSettings
  /**
   * Codecs the platform's ingest accepts, in Syrudas's order of preference.
   * YouTube accepts AV1 and HEVC (plus H.264) over Enhanced RTMP — AV1 and HEVC
   * both earn ~30%+ lower bitrates and unlock HDR, so the first GPU-capable
   * entry wins. Twitch (single-track), Kick, Facebook, and LinkedIn remain
   * H.264-only.
   */
  codecs: { supported: StreamCodec[]; preference: StreamCodec[] }
}

export const platformProfiles: Record<PlatformProfileId, PlatformEncodingProfile> = {
  youtube: {
    id: 'youtube',
    name: 'YouTube · High quality',
    summary: '1080p60 · 17 Mbps · CBR',
    detail: 'H.264 High · AV1/HEVC preferred when the GPU supports them · 2s keyframes · AAC 128 kbps',
    settings: {
      resolution: '1920x1080', fps: 60, codec: 'H.264', bitrate: 17,
      audioBitrate: 128, keyframeInterval: 2, rateControl: 'CBR',
      videoEncoder: 'auto', qualityPreset: 'quality',
    },
    codecs: { supported: ['H.264', 'HEVC', 'AV1'], preference: ['AV1', 'HEVC', 'H.264'] },
  },
  twitch: {
    id: 'twitch',
    name: 'Twitch · Standard ingest',
    summary: '1080p60 · 6 Mbps · CBR',
    detail: 'H.264 High · 2s keyframes · AAC 160 kbps',
    settings: {
      resolution: '1920x1080', fps: 60, codec: 'H.264', bitrate: 6,
      audioBitrate: 160, keyframeInterval: 2, rateControl: 'CBR',
      videoEncoder: 'auto', qualityPreset: 'balanced',
    },
    codecs: { supported: ['H.264'], preference: ['H.264'] },
  },
  kick: {
    id: 'kick',
    name: 'Kick · High quality',
    summary: '1080p60 · 8 Mbps · CBR',
    detail: 'H.264 High · 2s keyframes · AAC 192 kbps stereo',
    settings: {
      resolution: '1920x1080', fps: 60, codec: 'H.264', bitrate: 8,
      audioBitrate: 192, keyframeInterval: 2, rateControl: 'CBR',
      videoEncoder: 'auto', qualityPreset: 'balanced',
    },
    codecs: { supported: ['H.264'], preference: ['H.264'] },
  },
  facebook: {
    id: 'facebook',
    name: 'Facebook · Feed-optimized',
    summary: '1080p30 · 6 Mbps · CBR',
    detail: 'RTMPS only · H.264 High · 2s keyframes · AAC 128 kbps',
    settings: {
      resolution: '1920x1080', fps: 30, codec: 'H.264', bitrate: 6,
      audioBitrate: 128, keyframeInterval: 2, rateControl: 'CBR',
      videoEncoder: 'auto', qualityPreset: 'balanced',
    },
    codecs: { supported: ['H.264'], preference: ['H.264'] },
  },
  linkedin: {
    id: 'linkedin',
    name: 'LinkedIn · Events',
    summary: '720p30 · 3.5 Mbps · CBR',
    detail: 'Custom stream URL per event · H.264 High · 2s keyframes · AAC 128 kbps',
    settings: {
      resolution: '1280x720', fps: 30, codec: 'H.264', bitrate: 3.5,
      audioBitrate: 128, keyframeInterval: 2, rateControl: 'CBR',
      videoEncoder: 'auto', qualityPreset: 'balanced',
    },
    codecs: { supported: ['H.264'], preference: ['H.264'] },
  },
}

const customProfile: EncoderSettings = {
  resolution: '1920x1080', fps: 60, codec: 'H.264', bitrate: 8,
  audioBitrate: 160, keyframeInterval: 2, rateControl: 'CBR',
  videoEncoder: 'auto', qualityPreset: 'balanced',
}

const pixels = (resolution: EncoderSettings['resolution']) => {
  const [width, height] = resolution.split('x').map(Number)
  return width * height
}

export function getPlatformProfile(destination: string | Pick<Destination, 'id' | 'serverUrl'>) {
  const id = typeof destination === 'string' ? destination : destination.id
  if (Object.hasOwn(platformProfiles, id)) return platformProfiles[id as PlatformProfileId]
  // Custom-added destinations still get platform preflight when their server
  // URL clearly belongs to a known platform.
  const serverUrl = typeof destination === 'string' ? '' : destination.serverUrl
  const host = (() => { try { return new URL(serverUrl.replace(/^rtmps?:\/\//i, 'https://')).hostname } catch { return '' } })()
  if (!host) return undefined
  if (/youtube\.com$/.test(host)) return platformProfiles.youtube
  if (/twitch\.tv$/.test(host)) return platformProfiles.twitch
  if (/live-video\.net$|kick\.com$/.test(host)) return platformProfiles.kick
  if (/facebook\.com$/.test(host)) return platformProfiles.facebook
  if (/linkedin\.com$/.test(host)) return platformProfiles.linkedin
  return undefined
}

/**
 * Resolve the stream codec for one destination. An explicit override always
 * wins (preflight rejects codecs the platform rejects); 'auto' walks the
 * platform's preference order and picks the first codec the GPU probed capable
 * of — AV1 then HEVC for YouTube, H.264 everywhere else. Unknown/custom
 * platforms stay on H.264.
 */
const landscapeResolutions: Array<EncoderSettings['resolution']> = ['3840x2160', '2560x1440', '1920x1080', '1280x720']

/**
 * Clamp effective encoder settings to a destination's platform limits so the
 * session conforms by construction instead of failing preflight. Bitrate, fps,
 * resolution, and audio clamp down to the profile's caps; keyframes and rate
 * control snap to the platform's required 2s CBR. Portrait (vertical-track)
 * resolutions are left alone — the vertical track has its own targets.
 * Returns the clamped settings plus human-readable adjustment notes.
 */
export function clampToPlatformProfile<T extends EncoderSettings>(settings: T, destination: Pick<Destination, 'id' | 'name' | 'serverUrl'>): { settings: T; adjustments: string[] } {
  const profile = getPlatformProfile(destination)
  if (!profile) return { settings, adjustments: [] }
  const target = profile.settings
  const name = profile.name.split(' · ')[0]
  const adjustments: string[] = []
  const clamped = { ...settings }
  if (clamped.bitrate > target.bitrate) {
    adjustments.push(`${name}: ${clamped.bitrate} → ${target.bitrate} Mbps video (platform limit)`)
    clamped.bitrate = target.bitrate
  }
  if (clamped.audioBitrate > target.audioBitrate) {
    adjustments.push(`${name}: ${clamped.audioBitrate} → ${target.audioBitrate} kbps audio`)
    clamped.audioBitrate = target.audioBitrate
  }
  if (clamped.fps > target.fps) {
    adjustments.push(`${name}: ${clamped.fps} → ${target.fps} fps`)
    clamped.fps = target.fps as EncoderSettings['fps']
  }
  if (landscapeResolutions.includes(clamped.resolution as EncoderSettings['resolution']) && pixels(clamped.resolution as EncoderSettings['resolution']) > pixels(target.resolution)) {
    adjustments.push(`${name}: ${clamped.resolution.replace('x', '×')} → ${target.resolution.replace('x', '×')}`)
    clamped.resolution = target.resolution
  }
  if (clamped.keyframeInterval !== target.keyframeInterval) clamped.keyframeInterval = target.keyframeInterval
  clamped.rateControl = 'CBR'
  return { settings: clamped, adjustments }
}

/** Auto-adjustment notes for every clamped destination — informational, never blocking. */
export function getPlatformAdjustments(encoder: EncoderSettings, destinations: Array<Pick<Destination, 'id' | 'name' | 'serverUrl' | 'encoderOverride'>>): string[] {
  return destinations.flatMap((destination) => clampToPlatformProfile(effectiveEncoder(encoder, destination.encoderOverride), destination).adjustments)
}

export function resolveStreamCodec(
  destination: Pick<Destination, 'id' | 'serverUrl'>,
  override?: DestinationEncoderOverride['streamCodec'],
  capabilities: CodecCapabilities = {},
): StreamCodec {
  if (override === 'H.264' || override === 'HEVC' || override === 'AV1') return override
  const profile = getPlatformProfile(destination)
  for (const codec of profile?.codecs.preference ?? []) {
    if (codec === 'H.264') return 'H.264'
    if (codec === 'HEVC' && capabilities.hevc) return 'HEVC'
    if (codec === 'AV1' && capabilities.av1) return 'AV1'
  }
  return 'H.264'
}

export function getSharedEncodingProfile(destinations: Array<Pick<Destination, 'id' | 'name' | 'serverUrl'>>) {
  const profiles = destinations.map((destination) => getPlatformProfile(destination)).filter((profile) => profile !== undefined)
  if (!profiles.length) return { name: 'Custom RTMP · Balanced', profiles, settings: customProfile }
  const settings: EncoderSettings = {
    resolution: profiles.reduce<EncoderSettings['resolution']>((best, profile) => pixels(profile.settings.resolution) < pixels(best) ? profile.settings.resolution : best, '3840x2160'),
    fps: profiles.some((profile) => profile.settings.fps === 30) ? 30 : 60,
    codec: 'H.264',
    bitrate: Math.min(...profiles.map((profile) => profile.settings.bitrate)),
    audioBitrate: Math.min(...profiles.map((profile) => profile.settings.audioBitrate)),
    keyframeInterval: Math.min(...profiles.map((profile) => profile.settings.keyframeInterval)),
    rateControl: 'CBR',
    videoEncoder: 'auto',
    qualityPreset: profiles.some((profile) => profile.settings.qualityPreset === 'balanced') ? 'balanced' : 'quality',
  }
  return {
    name: profiles.length === 1 ? profiles[0].name : `Shared · ${profiles.map((profile) => platformProfiles[profile.id].name.split(' · ')[0]).join(' + ')}`,
    profiles,
    settings,
  }
}

export function getCompatibilityIssues(_encoder: EncoderSettings, destinations: Array<Pick<Destination, 'id' | 'name' | 'serverUrl' | 'encoderOverride'>>) {
  // Per-destination checks run on the auto-clamped effective settings: sessions
  // conform to platform limits automatically, so bitrate/resolution/fps/audio
  // no longer produce blocking issues — only a forced codec the platform cannot
  // ingest remains a hard error.
  const issues: string[] = []
  for (const destination of destinations) {
    const profile = getPlatformProfile(destination)
    if (!profile) continue
    const name = profile.name.split(' · ')[0]
    const forcedCodec = destination.encoderOverride?.streamCodec
    if ((forcedCodec === 'HEVC' || forcedCodec === 'H.264' || forcedCodec === 'AV1') && !profile.codecs.supported.includes(forcedCodec)) {
      issues.push(`${name} does not accept ${forcedCodec} — this platform takes ${profile.codecs.supported.join(' or ')} only`)
    }
  }
  return issues
}
