import assert from 'node:assert/strict'
import test from 'node:test'
import { applyPreset, describePreset, snapshotPreset } from '../src/outputPresets.ts'
import type { Destination, EncoderSettings } from '../src/types/studio.ts'

const encoder: EncoderSettings = {
  resolution: '1920x1080', fps: 60, codec: 'H.264', bitrate: 8,
  audioBitrate: 160, keyframeInterval: 2, rateControl: 'CBR', videoEncoder: 'auto', qualityPreset: 'balanced',
}

const destinations: Destination[] = [
  { id: 'twitch', name: 'Twitch', handle: 'twitch.tv', color: '#b69aff', enabled: true, serverUrl: 'rtmp://live.twitch.tv/app', canvas: 'main', encoderOverride: { bitrate: 6 }, enhancedBroadcasting: true },
  { id: 'tiktok', name: 'TikTok', handle: 'tiktok.com', color: '#71dfe5', enabled: true, serverUrl: 'rtmp://push.tiktok.example/live', canvas: 'vertical' },
  { id: 'youtube', name: 'YouTube', handle: 'youtube.com', color: '#ff5d57', enabled: false, serverUrl: 'rtmp://a.youtube.com/live2' },
]

test('snapshotPreset captures encoder, routing, overrides, and EB — never keys', () => {
  const preset = snapshotPreset('  Tournament day  ', encoder, destinations)
  assert.equal(preset.name, 'Tournament day')
  assert.equal(preset.encoder.bitrate, 8)
  assert.deepEqual(preset.destinations.map((entry) => [entry.id, entry.enabled, entry.canvas]), [['twitch', true, 'main'], ['tiktok', true, 'vertical'], ['youtube', false, 'main']])
  assert.equal(preset.destinations[0].enhancedBroadcasting, true)
  assert.equal(preset.destinations[0].encoderOverride?.bitrate, 6)
  assert.ok(!('streamKey' in preset.destinations[0]))
})

test('applyPreset swaps the encoder and merges destinations by id without touching names', () => {
  const preset = snapshotPreset('Portrait day', { ...encoder, resolution: '1280x720', bitrate: 5 }, destinations)
  const current: Destination[] = destinations.map((destination) => ({ ...destination, enabled: false, canvas: 'main' as const }))
  const next = applyPreset(preset, current)
  assert.equal(next.encoder.resolution, '1280x720')
  assert.equal(next.destinations.find((d) => d.id === 'tiktok')?.canvas, 'vertical')
  assert.equal(next.destinations.find((d) => d.id === 'twitch')?.name, 'Twitch')
  assert.equal(next.destinations.find((d) => d.id === 'youtube')?.enabled, false)
})

test('applyPreset leaves destinations missing from the preset untouched', () => {
  const preset = snapshotPreset('Partial', encoder, [destinations[0]])
  const next = applyPreset(preset, destinations)
  assert.equal(next.destinations[1].enabled, true) // tiktok not in preset — unchanged
})

test('describePreset summarizes the setup in one line', () => {
  const preset = snapshotPreset('X', encoder, destinations)
  assert.match(describePreset(preset), /1920×1080 · 60 fps · 8 Mbps — 2 outputs/)
})
