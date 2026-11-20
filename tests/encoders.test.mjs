import assert from 'node:assert/strict'
import test from 'node:test'
import { selectEncoder, videoArguments, multitrackArguments } from '../native/encoders.mjs'

const capabilities = (available = {}) => ({
  recommended: ['nvenc', 'amf', 'qsv'].find((id) => available[id]) ?? null,
  encoders: [
    { id: 'nvenc', name: 'NVIDIA NVENC', available: available.nvenc === true },
    { id: 'amf', name: 'AMD AMF', available: available.amf === true },
    { id: 'qsv', name: 'Intel Quick Sync', available: available.qsv === true },
  ],
})

test('Auto prefers NVIDIA, then AMD, then Intel', () => {
  assert.equal(selectEncoder(capabilities({ nvenc: true, amf: true, qsv: true }), 'auto').id, 'nvenc')
  assert.equal(selectEncoder(capabilities({ amf: true, qsv: true }), 'auto').id, 'amf')
  assert.equal(selectEncoder(capabilities({ qsv: true }), 'auto').id, 'qsv')
})

test('legacy custom encoder selections migrate to hardware Auto', () => {
  for (const legacy of ['cpu', 'emit-gpu', undefined]) {
    assert.equal(selectEncoder(capabilities({ amf: true }), legacy).id, 'amf')
  }
})

test('manual vendor selection honors a passing probe and rejects unavailable hardware', () => {
  assert.equal(selectEncoder(capabilities({ nvenc: true, qsv: true }), 'qsv').id, 'qsv')
  assert.throws(() => selectEncoder(capabilities({ nvenc: true }), 'amf'), /AMD AMF is unavailable/)
})

test('Auto fails clearly when no supported hardware is available', () => {
  assert.throws(() => selectEncoder(capabilities(), 'auto'), /No supported hardware encoder was detected/)
})

test('hardware arguments are H.264 CBR with vendor-specific presets', () => {
  for (const [id, codec] of [['nvenc', 'h264_nvenc'], ['amf', 'h264_amf'], ['qsv', 'h264_qsv']]) {
    const args = videoArguments(id, 'balanced')
    assert.equal(args[args.indexOf('-c:v') + 1], codec)
    if (id !== 'qsv') assert.equal(args[args.indexOf('-rc') + 1], 'cbr')
  }
  assert.throws(() => videoArguments('cpu', 'balanced'), /Choose NVIDIA NVENC, AMD AMF, or Intel Quick Sync/)
})

test('HEVC arguments use vendor HEVC encoders with main profile', () => {
  for (const [id, codec] of [['nvenc', 'hevc_nvenc'], ['amf', 'hevc_amf'], ['qsv', 'hevc_qsv']]) {
    const args = videoArguments(id, 'balanced', 'hevc')
    assert.equal(args[args.indexOf('-c:v') + 1], codec)
    assert.equal(args[args.indexOf('-profile:v') + 1], 'main')
  }
  // Default codec stays H.264 when the codec argument is omitted.
  assert.equal(videoArguments('nvenc', 'quality')[videoArguments('nvenc', 'quality').indexOf('-c:v') + 1], 'h264_nvenc')
  // HEVC still honors the quality preset ladder and low-latency tuning.
  assert.equal(videoArguments('nvenc', 'quality', 'hevc')[videoArguments('nvenc', 'quality', 'hevc').indexOf('-preset') + 1], 'p7')
  assert.ok(videoArguments('nvenc', 'low-latency', 'hevc').includes('ll'))
  assert.ok(videoArguments('amf', 'low-latency', 'hevc').includes('lowlatency'))
})

test('AV1 arguments use vendor AV1 encoders without an H.264/HEVC profile flag', () => {
  for (const [id, codec] of [['nvenc', 'av1_nvenc'], ['amf', 'av1_amf'], ['qsv', 'av1_qsv']]) {
    const args = videoArguments(id, 'balanced', 'av1')
    assert.equal(args[args.indexOf('-c:v') + 1], codec)
    assert.ok(!args.includes('-profile:v'))
  }
  assert.equal(videoArguments('nvenc', 'quality', 'av1')[videoArguments('nvenc', 'quality', 'av1').indexOf('-preset') + 1], 'p7')
  assert.ok(videoArguments('nvenc', 'low-latency', 'av1').includes('ll'))
})

test('multitrack arguments encode every ladder rung in one process with stream-pinned options', () => {
  const args = multitrackArguments({
    tracks: [
      { width: 1920, height: 1080, fps: 60, bitrate: 6 },
      { width: 1280, height: 720, fps: 60, bitrate: 3.6 },
      { width: 854, height: 480, fps: 30, bitrate: 1.2 },
    ],
    encoderId: 'nvenc', qualityPreset: 'balanced', keyframeInterval: 2, audioBitrate: 160,
  })
  const graph = args[args.indexOf('-filter_complex') + 1]
  assert.match(graph, /split=3/)
  assert.match(graph, /scale=1920:1080/)
  assert.match(graph, /scale=854:480/)
  assert.equal(args[args.indexOf('-c:v:0') + 1], 'h264_nvenc')
  assert.equal(args[args.indexOf('-c:v:2') + 1], 'h264_nvenc')
  assert.equal(args[args.indexOf('-b:v:1') + 1], '3.6M')
  assert.equal(args[args.indexOf('-r:v:2') + 1], '30')
  assert.equal(args[args.indexOf('-g:0') + 1], '120')
  // Upstream FFmpeg 8.0+ writes multitrack FLV automatically — no muxer flag.
  assert.ok(!args.includes('-flvflags'))
  assert.ok(args.includes('-map') && args.includes('0:a:0?'))
})

test('multitrack arguments reject an empty ladder and clamp rung bitrates', () => {
  assert.throws(() => multitrackArguments({ tracks: [], encoderId: 'nvenc', qualityPreset: 'quality', keyframeInterval: 2, audioBitrate: 160 }), /at least one encode/)
  const args = multitrackArguments({ tracks: [{ width: 3840, height: 2160, fps: 60, bitrate: 500 }], encoderId: 'amf', qualityPreset: 'quality', keyframeInterval: 2, audioBitrate: 160 })
  assert.equal(args[args.indexOf('-b:v:0') + 1], '10M')
})
