import type { Destination, EncoderSettings, MediaSource } from './types/studio'
import { getCompatibilityIssues, getSharedEncodingProfile, type PlatformProfileId } from './platformProfiles.ts'

/**
 * Quick-start wizard logic, kept pure so the whole flow is unit-testable.
 *
 * New streamers consistently stumble on the same three things in OBS and
 * Streamlabs: which settings to pick, where the stream key lives, and
 * knowing whether they are actually ready to go live. The wizard answers
 * all three: one platform choice applies a known-good encoder profile,
 * per-platform guidance explains the stream key in plain language, and a
 * readiness checklist replaces the preflight guesswork.
 */

export type WizardPlatformId = PlatformProfileId | 'custom'

export interface PlatformGuide {
  id: WizardPlatformId
  name: string
  tagline: string
  /** Plain-language instructions for finding the stream key. */
  keyHelp: string
  /** Official dashboard/help page, opened in the system browser. */
  keyUrl: string
  keyPlaceholder: string
  /** Loose format check — warns only, never blocks. Platforms change formats. */
  keyPattern?: RegExp
  keyExample: string
}

export const platformGuides: PlatformGuide[] = [
  {
    id: 'youtube',
    name: 'YouTube',
    tagline: 'Best video quality · 1080p60',
    keyHelp: 'Open YouTube Studio → Go Live → copy the "Stream key". It looks like four groups of letters and numbers.',
    keyUrl: 'https://studio.youtube.com',
    keyPlaceholder: 'xxxx-xxxx-xxxx-xxxx',
    keyPattern: /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}(-[a-z0-9]{4})?$/i,
    keyExample: 'abcd-1234-efgh-5678',
  },
  {
    id: 'twitch',
    name: 'Twitch',
    tagline: 'Standard ingest · 1080p60',
    keyHelp: 'Open your Twitch Creator Dashboard → Settings → Stream → copy the "Primary Stream Key". It starts with "live_".',
    keyUrl: 'https://dashboard.twitch.tv/settings/stream',
    keyPlaceholder: 'live_…',
    keyPattern: /^live_[a-z0-9_]+$/i,
    keyExample: 'live_123456789_abcdefghij',
  },
  {
    id: 'kick',
    name: 'Kick',
    tagline: 'High quality · 1080p60',
    keyHelp: 'Open your Kick Creator Dashboard → Settings → Stream — copy the Stream URL and the stream key. Paste the URL into the Kick output settings in the Outputs tab first.',
    keyUrl: 'https://dashboard.kick.com',
    keyPlaceholder: 'Paste your Kick stream key',
    keyExample: 'sk_…',
  },
  {
    id: 'facebook',
    name: 'Facebook',
    tagline: 'Feed-optimized · 1080p30',
    keyHelp: 'Open Facebook Live Producer → choose Streaming software → copy the "Stream key". Enable "Persistent stream key" in Advanced settings to reuse it.',
    keyUrl: 'https://www.facebook.com/live/producer',
    keyPlaceholder: 'Paste your Facebook stream key',
    keyExample: 'FB-…',
  },
  {
    id: 'custom',
    name: 'Custom RTMP',
    tagline: 'Any other service',
    keyHelp: 'Your streaming service provides an RTMP server URL and a stream key in its live settings. Paste both below.',
    keyUrl: '',
    keyPlaceholder: 'Paste the stream key from your service',
    keyExample: '',
  },
]

export function getPlatformGuide(id: WizardPlatformId): PlatformGuide {
  return platformGuides.find((guide) => guide.id === id) ?? platformGuides[platformGuides.length - 1]
}

export interface KeyValidation {
  ok: boolean
  warning?: string
}

/** Stream-key sanity check: blocks empty keys, warns on suspicious formats. */
export function validateStreamKey(platform: WizardPlatformId, key: string): KeyValidation {
  const trimmed = key.trim()
  if (!trimmed) return { ok: false }
  if (/\s/.test(trimmed)) return { ok: false, warning: 'Stream keys never contain spaces — check for a copy-paste slip' }
  if (trimmed.length < 8) return { ok: false, warning: 'This looks too short to be a stream key' }
  const guide = getPlatformGuide(platform)
  if (guide.keyPattern && !guide.keyPattern.test(trimmed)) {
    return { ok: true, warning: `This does not match the usual ${guide.name} format (e.g. ${guide.keyExample}) — double-check it, or continue if your dashboard shows exactly this` }
  }
  return { ok: true }
}

export interface WizardDestinationResult {
  destinations: Destination[]
  /** The destination the wizard configured — the one the stream key belongs to. */
  targetId: string
}

/**
 * Apply the wizard's platform choice to the destination list: enable exactly
 * the chosen destination on the main canvas, disable the other built-in
 * platforms (nothing is deleted), and add a custom RTMP destination when
 * requested. Pure — the caller owns state.
 */
export function applyWizardDestination(
  current: Destination[],
  platform: WizardPlatformId,
  custom?: { name: string; serverUrl: string },
  customId = `custom-${Date.now().toString(36)}`,
): WizardDestinationResult {
  if (platform === 'custom') {
    const name = custom?.name.trim() || 'Custom destination'
    const serverUrl = custom?.serverUrl.trim() || ''
    return {
      targetId: customId,
      destinations: [
        ...current.map((destination) => ({ ...destination, enabled: false })),
        { id: customId, name, handle: 'Custom RTMP', color: '#d9ff63', enabled: true, serverUrl, canvas: 'main' as const },
      ],
    }
  }
  return {
    targetId: platform,
    destinations: current.map((destination) => ({
      ...destination,
      enabled: destination.id === platform,
      // Built-in picks always feed the main landscape canvas in the wizard.
      canvas: destination.id === platform ? 'main' as const : destination.canvas,
    })),
  }
}

/** Recommended encoder settings for the wizard's destination choice. */
export function recommendedEncoder(destinations: Destination[]): EncoderSettings {
  const enabled = destinations.filter((destination) => destination.enabled && destination.canvas !== 'vertical')
  return getSharedEncodingProfile(enabled).settings
}

export interface ReadinessItem {
  id: string
  label: string
  ok: boolean
  hint?: string
}

/** The "am I ready to go live?" checklist, computed from real studio state. */
export function buildReadiness(input: {
  sources: MediaSource[]
  destinations: Destination[]
  streamKeys: Record<string, string>
  encoder: EncoderSettings
}): ReadinessItem[] {
  const camera = input.sources.some((source) => source.type === 'camera' && source.status === 'connected')
  const mic = input.sources.some((source) => source.type === 'microphone' && source.status === 'connected')
  const enabled = input.destinations.filter((destination) => destination.enabled && destination.canvas !== 'vertical')
  const keyed = enabled.filter((destination) => input.streamKeys[destination.id]?.trim())
  const issues = getCompatibilityIssues(input.encoder, enabled)
  return [
    {
      id: 'camera',
      label: 'Camera connected',
      ok: camera,
      hint: camera ? undefined : 'Any webcam works — you can also skip this and stream gameplay or a display instead',
    },
    {
      id: 'mic',
      label: 'Microphone connected',
      ok: mic,
      hint: mic ? undefined : 'Without a microphone your stream has no voice audio',
    },
    {
      id: 'destination',
      label: 'A streaming destination is enabled',
      ok: enabled.length > 0,
      hint: enabled.length ? undefined : 'Pick a platform in the wizard or the Outputs panel',
    },
    {
      id: 'key',
      label: 'Stream key kept in memory for this session',
      ok: enabled.length > 0 && keyed.length === enabled.length,
      hint: enabled.length && keyed.length === enabled.length ? undefined : 'Paste the key from your platform dashboard — it is kept in memory only, never saved to disk',
    },
    {
      id: 'encoder',
      label: 'Video settings match the platform',
      ok: enabled.length === 0 || issues.length === 0,
      hint: issues.length ? issues[0] : undefined,
    },
  ]
}

export function readinessScore(items: ReadinessItem[]): { ready: number; total: number; allGood: boolean } {
  const ready = items.filter((item) => item.ok).length
  return { ready, total: items.length, allGood: ready === items.length }
}
