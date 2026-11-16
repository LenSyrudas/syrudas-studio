import assert from 'node:assert/strict'
import test from 'node:test'
import { aggregateSessionStatuses, audioMixId, describeGroup, effectiveEncoder, groupDestinationsByEncoder, MAX_ENCODER_GROUPS, multitrackLadder, normalizeAudioOverride } from '../src/encoderGroups.ts'
import { getCompatibilityIssues, getPlatformAdjustments } from '../src/platformProfiles.ts'
import type { Destination, EncoderSettings } from '../src/types/studio.ts'

const base: EncoderSettings = {
  resolution: '1920x1080', fps: 60, codec: 'H.264', bitrate: 8,
  audioBitrate: 160, keyframeInterval: 2, rateControl: 'CBR', videoEncoder: 'auto', qualityPreset: 'balanced',
}

const dest = (overrides: Partial<Destination>): Destination => ({
  id: 'custom', name: 'Custom', handle: 'Custom RTMP', color: '#d9ff63',
  enabled: true, serverUrl: 'rtmp://example.test/live', ...overrides,
})

test('effective encoder inherits master settings for unset override fields', () => {
  assert.deepEqual(effectiveEncoder(base), { ...base, streamCodec: 'H.264' })
  const merged = effectiveEncoder(base, { bitrate: 17 })
  assert.equal(merged.bitrate, 17)
  assert.equal(merged.resolution, '1920x1080')
  assert.equal(merged.fps, 60)
})

test('auto stream codec follows platform preference only when the GPU probes HEVC', () => {
  const destinations = [dest({ id: 'youtube' }), dest({ id: 'facebook' }), dest({ id: 'custom', serverUrl: 'rtmp://ingest.example.org/live' })]
  const hevc = groupDestinationsByEncoder(destinations, base, { hevc: true })
  // Platform auto-clamping gives each destination its own conforming settings:
  // YouTube 8 Mbps/128k HEVC, Facebook 6 Mbps/30fps/128k, custom untouched.
  assert.equal(hevc.length, 3)
  assert.equal(hevc[0].settings.streamCodec, 'HEVC')
  assert.deepEqual(hevc[0].destinations.map((d) => d.id), ['youtube'])
  assert.equal(hevc[0].settings.audioBitrate, 128)
  assert.match(describeGroup(hevc[0]), /HEVC/)
  const facebook = hevc.find((group) => group.destinations[0].id === 'facebook')
  assert.equal(facebook?.settings.streamCodec, 'H.264')
  assert.equal(facebook?.settings.bitrate, 6)
  assert.equal(facebook?.settings.fps, 30)
  const custom = hevc.find((group) => group.destinations[0].id === 'custom')
  assert.equal(custom?.settings.streamCodec, 'H.264')
  assert.equal(custom?.settings.bitrate, 8)
  // Without a capable GPU everything stays H.264.
  const h264 = groupDestinationsByEncoder(destinations, base)
  assert.ok(h264.every((group) => group.settings.streamCodec === 'H.264'))
})

test('auto prefers AV1 over HEVC on YouTube when the GPU probes AV1-capable', () => {
  const destinations = [dest({ id: 'youtube' }), dest({ id: 'facebook' })]
  const [av1Group] = groupDestinationsByEncoder(destinations, base, { hevc: true, av1: true })
  assert.equal(av1Group.settings.streamCodec, 'AV1')
  assert.match(describeGroup(av1Group), /AV1/)
  // AV1-capable but no HEVC still lands on AV1; HEVC-only GPUs stay on HEVC.
  const [av1Only] = groupDestinationsByEncoder(destinations, base, { av1: true })
  assert.equal(av1Only.settings.streamCodec, 'AV1')
  const [hevcOnly] = groupDestinationsByEncoder(destinations, base, { hevc: true })
  assert.equal(hevcOnly.settings.streamCodec, 'HEVC')
  // Facebook never leaves H.264 regardless of GPU capability.
  const fbGroups = groupDestinationsByEncoder(destinations, base, { hevc: true, av1: true })
  assert.equal(fbGroups.find((group) => group.destinations[0].id === 'facebook')?.settings.streamCodec, 'H.264')
})

test('explicit codec overrides win over auto and split sessions', () => {
  // Custom destinations have no platform clamp, isolating codec grouping.
  const groups = groupDestinationsByEncoder([
    dest({ id: 'custom-1', encoderOverride: { streamCodec: 'H.264' } }),
    dest({ id: 'custom-2', encoderOverride: { streamCodec: 'HEVC' } }),
    dest({ id: 'custom-3', encoderOverride: { streamCodec: 'HEVC' } }),
    dest({ id: 'custom-4', encoderOverride: { streamCodec: 'auto' } }),
  ], base, { hevc: true })
  assert.equal(groups.length, 2)
  assert.deepEqual(groups.map((group) => group.settings.streamCodec), ['H.264', 'HEVC'])
  assert.deepEqual(groups[0].destinations.map((d) => d.id), ['custom-1', 'custom-4'])
  assert.deepEqual(groups[1].destinations.map((d) => d.id), ['custom-2', 'custom-3'])
})

test('preflight rejects codecs a platform cannot ingest', () => {
  const issues = getCompatibilityIssues(base, [dest({ id: 'facebook', encoderOverride: { streamCodec: 'HEVC' } })])
  assert.ok(issues.some((issue) => issue.includes('Facebook') && issue.includes('does not accept HEVC')))
  const av1Issues = getCompatibilityIssues(base, [dest({ id: 'twitch', encoderOverride: { streamCodec: 'AV1' } })])
  assert.ok(av1Issues.some((issue) => issue.includes('Twitch') && issue.includes('does not accept AV1')))
  // YouTube accepts HEVC and AV1, so explicit overrides there raise no codec issue.
  for (const streamCodec of ['HEVC', 'AV1'] as const) {
    const ytIssues = getCompatibilityIssues(base, [dest({ id: 'youtube', encoderOverride: { streamCodec } })])
    assert.ok(!ytIssues.some((issue) => issue.includes('does not accept')))
  }
})

test('destinations without overrides or platform clamps share one encode session', () => {
  const groups = groupDestinationsByEncoder([dest({ id: 'custom-1' }), dest({ id: 'custom-2' })], base)
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0].destinations.map((d) => d.id), ['custom-1', 'custom-2'])
  // Known platforms auto-adjust to their own limits, so they get their own sessions.
  const platformed = groupDestinationsByEncoder([dest({ id: 'youtube' }), dest({ id: 'twitch' })], base)
  assert.equal(platformed.length, 2)
  assert.equal(platformed.find((g) => g.destinations[0].id === 'twitch')?.settings.bitrate, 6)
  assert.equal(platformed.find((g) => g.destinations[0].id === 'youtube')?.settings.bitrate, 8)
})

test('distinct overrides spawn distinct groups; identical overrides share one', () => {
  const groups = groupDestinationsByEncoder([
    dest({ id: 'youtube', encoderOverride: { bitrate: 17 } }),
    dest({ id: 'twitch' }),
    dest({ id: 'kick', encoderOverride: { bitrate: 17 } }),
    dest({ id: 'custom', encoderOverride: { bitrate: 4, resolution: '1280x720', fps: 30 } }),
  ], base)
  // Platform clamps apply on top of overrides: YouTube keeps 17 (its limit),
  // Kick's 17 is clamped to 8, Twitch to 6 — four distinct sessions.
  assert.equal(groups.length, 4)
  assert.equal(groups[0].settings.bitrate, 17)
  assert.equal(groups[1].settings.bitrate, 6)
  assert.equal(groups[2].settings.bitrate, 8)
  assert.equal(groups[3].settings.resolution, '1280x720')
  assert.equal(describeGroup(groups[3]), '1280×720 · 30 fps · 4 Mbps')
})

test('group cap leaves room for recording and vertical sessions', () => {
  assert.ok(MAX_ENCODER_GROUPS <= 4)
})

test('GPU vendor overrides split sessions; auto inherits the master encoder', () => {
  const groups = groupDestinationsByEncoder([
    dest({ id: 'youtube' }),
    dest({ id: 'twitch', encoderOverride: { videoEncoder: 'qsv' } }),
    dest({ id: 'twitch-2', serverUrl: 'rtmp://ingest.twitch.tv/live', encoderOverride: { videoEncoder: 'qsv' } }),
  ], base)
  assert.equal(groups.length, 2)
  assert.equal(groups[0].settings.videoEncoder, 'auto')
  assert.equal(groups[1].settings.videoEncoder, 'qsv')
  // Both Twitch destinations clamp to 6 Mbps and share one Quick Sync session.
  assert.deepEqual(groups[1].destinations.map((d) => d.id), ['twitch', 'twitch-2'])
})

test('Enhanced Broadcasting destinations always get a solo multitrack session', () => {
  const groups = groupDestinationsByEncoder([
    dest({ id: 'twitch', enhancedBroadcasting: true }),
    dest({ id: 'youtube' }),
  ], base)
  assert.equal(groups.length, 2)
  const eb = groups.find((group) => group.multitrack)
  assert.ok(eb)
  assert.equal(eb.destinations.length, 1)
  assert.equal(eb.destinations[0].id, 'twitch')
  assert.match(describeGroup(eb), /Enhanced Broadcasting \(3 encodes\)/)
})

test('the multitrack ladder keeps the source and drops rungs at or above it', () => {
  const full = multitrackLadder(base)
  assert.deepEqual(full.map((track) => track.height), [1080, 720, 480])
  assert.equal(full[0].bitrate, 8) // source keeps its configured bitrate, capped at 8 Mbps
  const low = multitrackLadder({ ...base, resolution: '1280x720', bitrate: 4 })
  assert.deepEqual(low.map((track) => track.height), [720, 480])
  assert.equal(low[1].fps, 30)
})

test('over-limit settings auto-adjust to platform limits instead of blocking', () => {
  // Master at 17 Mbps/128k exceeds Twitch — sessions clamp automatically and
  // preflight stays clean; the adjustments are reported for transparency.
  const hot = { ...base, bitrate: 17, audioBitrate: 128 }
  const destinations = [dest({ id: 'youtube' }), dest({ id: 'twitch' })]
  assert.deepEqual(getCompatibilityIssues(hot, destinations), [])
  const adjustments = getPlatformAdjustments(hot, destinations)
  assert.ok(adjustments.some((note) => note.includes('Twitch') && note.includes('17 → 6 Mbps')))
  assert.ok(!adjustments.some((note) => note.includes('YouTube')))
  // The grouped Twitch session actually carries the clamped settings.
  const groups = groupDestinationsByEncoder(destinations, hot)
  assert.equal(groups.find((group) => group.destinations[0].id === 'twitch')?.settings.bitrate, 6)
})

test('platform clamps cover resolution, fps, and audio', () => {
  const hot = { ...base, bitrate: 17, audioBitrate: 320 }
  const groups = groupDestinationsByEncoder([dest({ id: 'linkedin' })], hot)
  assert.equal(groups[0].settings.resolution, '1280x720')
  assert.equal(groups[0].settings.fps, 30)
  assert.equal(groups[0].settings.bitrate, 3.5)
  assert.equal(groups[0].settings.audioBitrate, 128)
  const notes = getPlatformAdjustments(hot, [dest({ id: 'linkedin' })])
  assert.ok(notes.some((note) => note.includes('LinkedIn') && note.includes('1920×1080 → 1280×720')))
})

test('custom destinations match platform profiles by server hostname', () => {
  const hot = { ...base, bitrate: 17, audioBitrate: 320 }
  // A hand-added Facebook endpoint is still clamped to Facebook limits.
  const custom = [dest({ id: 'custom-abc', name: 'Facebook Page', serverUrl: 'rtmps://live-api-s.facebook.com:443/rtmp/' })]
  const notes = getPlatformAdjustments(hot, custom)
  assert.ok(notes.some((note) => note.includes('Facebook') && note.includes('17 → 6 Mbps')))
  assert.ok(notes.some((note) => note.includes('Facebook') && note.includes('60 → 30 fps')))
  assert.ok(notes.some((note) => note.includes('Facebook') && note.includes('320 → 128 kbps')))
  const groups = groupDestinationsByEncoder(custom, hot)
  assert.equal(groups[0].settings.bitrate, 6)
  assert.equal(groups[0].settings.fps, 30)
  // Unknown hosts stay unrestricted.
  assert.deepEqual(getPlatformAdjustments(hot, [dest({ id: 'custom-xyz', serverUrl: 'rtmp://ingest.example.org/live' })]), [])
  assert.deepEqual(getCompatibilityIssues(hot, [dest({ id: 'custom-xyz', serverUrl: 'rtmp://ingest.example.org/live' })]), [])
})

test('audio overrides split sessions; identical mixes share one', () => {
  const groups = groupDestinationsByEncoder([
    dest({ id: 'youtube' }),
    dest({ id: 'twitch', audioOverride: { mutedSources: ['media-1'] } }),
    dest({ id: 'twitch-2', serverUrl: 'rtmp://ingest.twitch.tv/live', audioOverride: { mutedSources: ['media-1'] } }),
    dest({ id: 'tiktok', audioOverride: { volume: 60 } }),
  ], base)
  assert.equal(groups.length, 3)
  assert.deepEqual(groups[1].destinations.map((d) => d.id), ['twitch', 'twitch-2'])
  assert.deepEqual(groups[1].audioMix, { volume: 100, mutedSources: ['media-1'] })
  assert.equal(groups[2].audioMix?.volume, 60)
  assert.match(describeGroup(groups[1]), /custom mix/)
})

test('no-op audio overrides do not split sessions', () => {
  const groups = groupDestinationsByEncoder([
    dest({ id: 'custom-1' }),
    dest({ id: 'custom-2', audioOverride: { volume: 100, mutedSources: [] } }),
  ], base)
  assert.equal(groups.length, 1)
  assert.equal(groups[0].audioMix, undefined)
})

test('normalizeAudioOverride clamps volume and dedupes muted sources', () => {
  assert.deepEqual(normalizeAudioOverride({ volume: 140, mutedSources: ['b', 'a', 'b'] }), { volume: 100, mutedSources: ['a', 'b'] })
  assert.deepEqual(normalizeAudioOverride({ volume: -5 }), { volume: 0, mutedSources: [] })
  assert.equal(normalizeAudioOverride(undefined), undefined)
  assert.equal(normalizeAudioOverride({}), undefined)
  assert.equal(audioMixId({ volume: 50, mutedSources: ['a', 'b'] }), 'mix-50-a.b')
})

test('session aggregation: error wins, then busy, then live; health is concatenated', () => {
  assert.equal(aggregateSessionStatuses({}).state, 'idle')
  const live = { state: 'live' as const, fps: 60, destinationHealth: [{ id: 'a', name: 'A', state: 'live' as const, attempt: 0 }] }
  const starting = { state: 'starting' as const, destinationHealth: [{ id: 'b', name: 'B', state: 'connecting' as const, attempt: 0 }] }
  const error = { state: 'error' as const, message: 'boom' }
  assert.equal(aggregateSessionStatuses({ g0: live, g1: starting }).state, 'starting')
  assert.equal(aggregateSessionStatuses({ g0: live, g1: error }).state, 'error')
  const merged = aggregateSessionStatuses({ g0: live, g1: starting })
  assert.deepEqual(merged.destinationHealth?.map((health) => health.id), ['a', 'b'])
  assert.equal(merged.fps, 60)
})
