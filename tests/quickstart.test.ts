import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applyWizardDestination, buildReadiness, getPlatformGuide, platformGuides,
  readinessScore, recommendedEncoder, validateStreamKey,
} from '../src/quickstart.ts'
import type { Destination, EncoderSettings, MediaSource } from '../src/types/studio.ts'

const destinations: Destination[] = [
  { id: 'youtube', name: 'YouTube', handle: 'Primary channel', color: '#f00', enabled: true, serverUrl: 'rtmp://a.rtmp.youtube.com/live2' },
  { id: 'twitch', name: 'Twitch', handle: 'Main channel', color: '#b69aff', enabled: true, serverUrl: 'rtmp://live.twitch.tv/app' },
  { id: 'kick', name: 'Kick', handle: 'Creator channel', color: '#79ef9b', enabled: false, serverUrl: 'rtmp://kick.example/app' },
]

const encoder: EncoderSettings = {
  resolution: '1920x1080', fps: 60, codec: 'H.264', bitrate: 6,
  audioBitrate: 160, keyframeInterval: 2, rateControl: 'CBR', videoEncoder: 'auto', qualityPreset: 'balanced',
}

const source = (overrides: Partial<MediaSource>): MediaSource => ({
  id: 'src', name: 'Source', type: 'camera', status: 'connected', detail: '',
  volume: 100, muted: false, monitor: false,
  filters: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, gateEnabled: false, gateThreshold: 0, compressorEnabled: false, compressorThreshold: 0, compressorRatio: 1, eqLow: 0, eqMid: 0, eqHigh: 0, limiterEnabled: false },
  ...overrides,
})

test('every platform guide explains where to find the stream key', () => {
  for (const guide of platformGuides) {
    assert.ok(guide.keyHelp.length > 20, `${guide.id} needs plain-language key help`)
    assert.ok(guide.keyPlaceholder.length > 0)
  }
  assert.equal(getPlatformGuide('twitch').name, 'Twitch')
  assert.equal(getPlatformGuide('facebook').name, 'Facebook')
  assert.equal(getPlatformGuide('nonsense' as never).id, 'custom')
})

test('stream key validation blocks empty and whitespace keys', () => {
  assert.equal(validateStreamKey('twitch', '').ok, false)
  assert.equal(validateStreamKey('twitch', '   ').ok, false)
  assert.equal(validateStreamKey('twitch', 'live_123 456').ok, false)
  assert.equal(validateStreamKey('twitch', 'short').ok, false)
})

test('stream key validation warns but does not block unusual formats', () => {
  const weird = validateStreamKey('youtube', 'live_999999999_customformat')
  assert.equal(weird.ok, true)
  assert.match(weird.warning ?? '', /usual YouTube format/)
  const good = validateStreamKey('youtube', 'abcd-1234-efgh-5678')
  assert.equal(good.ok, true)
  assert.equal(good.warning, undefined)
})

test('wizard destination choice enables exactly one built-in platform', () => {
  const result = applyWizardDestination(destinations, 'twitch')
  assert.equal(result.targetId, 'twitch')
  assert.deepEqual(result.destinations.map((item) => item.enabled), [false, true, false])
  assert.equal(result.destinations.find((item) => item.id === 'twitch')?.canvas, 'main')
})

test('custom platform appends a destination and disables the rest', () => {
  const result = applyWizardDestination(destinations, 'custom', { name: 'My service', serverUrl: 'rtmp://live.example/app' }, 'custom-test')
  assert.equal(result.targetId, 'custom-test')
  assert.equal(result.destinations.length, 4)
  assert.deepEqual(result.destinations.map((item) => item.enabled), [false, false, false, true])
  assert.equal(result.destinations.at(-1)?.serverUrl, 'rtmp://live.example/app')
})

test('recommended encoder follows the strictest enabled platform', () => {
  const youtubeOnly = applyWizardDestination(destinations, 'youtube').destinations
  assert.equal(recommendedEncoder(youtubeOnly).bitrate, 17)
  const twitchOnly = applyWizardDestination(destinations, 'twitch').destinations
  const settings = recommendedEncoder(twitchOnly)
  assert.equal(settings.bitrate, 6)
  assert.equal(settings.audioBitrate, 160)
  assert.equal(settings.rateControl, 'CBR')
})

test('readiness checklist reflects camera, mic, destination, key, and encoder state', () => {
  const allGood = buildReadiness({
    sources: [source({ id: 'camera-1', type: 'camera' }), source({ id: 'mic-1', type: 'microphone' })],
    destinations: applyWizardDestination(destinations, 'twitch').destinations,
    streamKeys: { twitch: 'live_abc123_xyz' },
    encoder,
  })
  assert.equal(readinessScore(allGood).allGood, true)

  const bare = buildReadiness({ sources: [], destinations: [], streamKeys: {}, encoder })
  assert.equal(readinessScore(bare).allGood, false)
  assert.equal(bare.find((item) => item.id === 'camera')?.ok, false)
  assert.equal(bare.find((item) => item.id === 'key')?.ok, false)
  assert.ok(bare.every((item) => item.ok || item.hint), 'every failing item must carry a hint')
})

test('readiness auto-adjusts encoder/platform mismatches; only unfixable conflicts flag', () => {
  const tooHot = buildReadiness({
    sources: [],
    destinations: applyWizardDestination(destinations, 'twitch').destinations,
    streamKeys: { twitch: 'live_abc123_xyz' },
    encoder: { ...encoder, bitrate: 18 },
  })
  // An 18 Mbps master no longer fails readiness — Twitch auto-clamps to 6 Mbps.
  assert.equal(tooHot.find((entry) => entry.id === 'encoder')?.ok, true)
  // A forced codec the platform cannot ingest still flags with the real issue text.
  const forced = buildReadiness({
    sources: [],
    destinations: applyWizardDestination(destinations, 'twitch').destinations.map((item) => item.id === 'twitch' ? { ...item, encoderOverride: { streamCodec: 'HEVC' as const } } : item),
    streamKeys: { twitch: 'live_abc123_xyz' },
    encoder,
  })
  const item = forced.find((entry) => entry.id === 'encoder')
  assert.equal(item?.ok, false)
  assert.match(item?.hint ?? '', /does not accept HEVC/)
})
