import assert from 'node:assert/strict'
import test from 'node:test'
import { createProject, validateProject } from '../src/project.ts'
import { importObsProject } from '../src/obsImport.ts'
import { extensionLayers, parseExtension } from '../src/extensions.ts'

const project = validateProject({ format: 'syrudas-project', version: 1, name: 'Test', scenes: [{ id: 'main', name: 'Main', layers: [{ id: 'title', type: 'text', x: 50, y: 50, width: 800, height: 160, text: 'Hello' }] }], destinations: [{ id: 'twitch', serverUrl: 'rtmps://live.twitch.tv/app', streamKey: 'must-not-be-used' }] })
test('project validation preserves scenes and never requires stream keys', () => { assert.equal(project.scenes[0].layers[0].text, 'Hello'); assert.equal('streamKey' in project.destinations[0], false) })
test('legacy custom encoders migrate to automatic hardware CBR', () => {
  for (const videoEncoder of ['cpu', 'emit-gpu']) {
    const migrated = validateProject({ ...project, encoder: { ...project.encoder, videoEncoder, rateControl: 'VBR' } })
    assert.equal(migrated.encoder.videoEncoder, 'auto')
    assert.equal(migrated.encoder.rateControl, 'CBR')
  }
})
test('project validation rejects malformed scenes and URLs', () => { assert.throws(() => validateProject({ ...project, scenes: [] })); assert.equal(validateProject({ ...project, scenes: [{ ...project.scenes[0], layers: [{ ...project.scenes[0].layers[0], type: 'browser', src: 'file:///secret' }] }] }).scenes[0].layers[0].src, undefined) })
test('OBS maps transforms, text, and embedded assets', () => {
  const result = importObsProject({ name: 'OBS test', current_scene: 'Gameplay', sources: [{ name: 'Gameplay', id: 'scene', settings: { items: [{ id: 4, name: 'Headline', visible: false, pos: { x: 100, y: 200 }, scale: { x: 2, y: 2 } }, { id: 8, name: 'Logo', pos: { x: 30, y: 40 } }] } }, { name: 'Headline', id: 'text_gdiplus', settings: { text: 'Live', font: { size: 80 }, color: 0xff0000 } }, { name: 'Logo', id: 'image_source', settings: { file: 'logo.png', cx: 400, cy: 300 } }] }, { 'logo.png': { name: 'logo.png', mime: 'image/png', data: 'data:image/png;base64,AAAA' } })
  assert.equal(result.project.scenes[0].layers[0].src, 'data:image/png;base64,AAAA')
  assert.equal(result.project.scenes[0].layers[1].visible, false)
  assert.equal(result.project.scenes[0].layers[1].width, 1800)
  assert.equal(result.report.length, 0)
})
test('OBS explicitly reports unsupported plugins', () => { const result = importObsProject({ sources: [{ name: 'Scene', id: 'scene', settings: { items: [{ name: 'Plugin' }] } }, { name: 'Plugin', id: 'third_party_plugin' }] }, {}); assert.match(result.report[0], /no compatible layer/) })
test('declarative extensions produce bounded canvas layers', () => { const extension = parseExtension({ format: 'syrudas-extension', apiVersion: 1, id: 'lower-third', name: 'Lower third', widgets: [{ type: 'text', text: 'Hello', x: 50, y: 700 }] }); assert.equal(extensionLayers(extension)[0].text, 'Hello'); assert.throws(() => parseExtension({ ...extension, widgets: [{ type: 'script' }] })) })
test('projects round-trip vertical scenes, rules, and destination canvas assignment', () => {
  const snapshot = validateProject({ ...project, verticalScenes: [{ id: 'v1', name: 'Vertical', layers: [{ id: 'vt', type: 'text', x: 0, y: 0, width: 100, height: 40, text: 'Hi' }] }], verticalActiveSceneId: 'v1', rules: [{ name: 'Auto BRB', trigger: { type: 'stream.started' }, actions: [{ type: 'scene.switch', sceneId: 'main' }] }], destinations: [{ id: 'tiktok', serverUrl: 'rtmp://push.tiktokv.com/live', canvas: 'vertical' }] })
  assert.equal(snapshot.verticalScenes?.[0].id, 'v1')
  assert.equal(snapshot.verticalActiveSceneId, 'v1')
  assert.equal(snapshot.rules?.[0].trigger.type, 'stream.started')
  assert.equal(snapshot.destinations[0].canvas, 'vertical')
})
test('audio bus assignments round-trip and default to both buses', () => {
  const snapshot = validateProject({ ...project, audio: [
    { id: 'mic-1', volume: 72, muted: false, monitor: false, mixMain: true, mixVertical: false },
    { id: 'music-1', volume: 100, muted: false, monitor: false }, // legacy project without bus flags
  ] })
  assert.equal(snapshot.audio[0].mixMain, true)
  assert.equal(snapshot.audio[0].mixVertical, false)
  assert.equal(snapshot.audio[1].mixMain, true)
  assert.equal(snapshot.audio[1].mixVertical, true)
})
test('destination encoder overrides round-trip with validation', () => {
  const snapshot = validateProject({ ...project, destinations: [
    { id: 'youtube', serverUrl: 'rtmp://a.rtmp.youtube.com/live2', encoderOverride: { bitrate: 17, resolution: '1920x1080', fps: 60, audioBitrate: 128 } },
    { id: 'twitch', serverUrl: 'rtmp://live.twitch.tv/app', encoderOverride: { bitrate: 600, resolution: '9999x9999', fps: 144 } }, // garbage is dropped/clamped
  ] })
  assert.deepEqual(snapshot.destinations[0].encoderOverride, { bitrate: 17, resolution: '1920x1080', fps: 60, audioBitrate: 128 })
  assert.equal(snapshot.destinations[1].encoderOverride?.bitrate, 80)
  assert.equal(snapshot.destinations[1].encoderOverride?.resolution, undefined)
  assert.equal(snapshot.destinations[1].encoderOverride?.fps, undefined)
  const legacy = validateProject({ ...project, destinations: [{ id: 'twitch', serverUrl: 'rtmp://live.twitch.tv/app' }] })
  assert.equal(legacy.destinations[0].encoderOverride, undefined)
})
test('destinations may have an empty server URL for platforms that issue per-event URLs', () => {
  const snapshot = validateProject({ ...project, destinations: [{ id: 'linkedin', serverUrl: '' }] })
  assert.equal(snapshot.destinations[0].serverUrl, '')
  assert.throws(() => validateProject({ ...project, destinations: [{ id: 'bad', serverUrl: 'https://not-rtmp.example' }] }), /invalid RTMP URL/)
})
test('both-canvas destinations round-trip; unknown canvases fall back to main', () => {
  const snapshot = validateProject({ ...project, destinations: [{ id: 'tiktok', serverUrl: 'rtmp://push.tiktokv.com/live', canvas: 'both' }] })
  assert.equal(snapshot.destinations[0].canvas, 'both')
  const legacy = validateProject({ ...project, destinations: [{ id: 'twitch', serverUrl: 'rtmp://live.twitch.tv/app', canvas: 'sideways' }] })
  assert.equal(legacy.destinations[0].canvas, 'main')
})
test('GPU vendor overrides, portrait overrides, Enhanced Broadcasting, and presets round-trip', () => {
  const snapshot = validateProject({ ...project,
    destinations: [
      { id: 'twitch', serverUrl: 'rtmp://live.twitch.tv/app', encoderOverride: { videoEncoder: 'nvenc' }, enhancedBroadcasting: true },
      { id: 'tiktok', serverUrl: 'rtmp://push.tiktokv.com/live', canvas: 'vertical', encoderOverride: { resolution: '1080x1920', videoEncoder: 'cpu' } }, // invalid vendor normalizes to auto
    ],
    presets: [{ id: 'preset 1!', name: 'Tournament', encoder: { resolution: '1280x720', fps: 30, bitrate: 5, videoEncoder: 'qsv' }, destinations: [{ id: 'twitch', enabled: true, canvas: 'main', serverUrl: 'rtmp://live.twitch.tv/app', enhancedBroadcasting: true }, { id: '', enabled: true, canvas: 'main', serverUrl: 'rtmp://x' }] }],
  })
  assert.equal(snapshot.destinations[0].encoderOverride?.videoEncoder, 'nvenc')
  assert.equal(snapshot.destinations[0].enhancedBroadcasting, true)
  assert.equal(snapshot.destinations[1].encoderOverride?.resolution, '1080x1920')
  assert.equal(snapshot.destinations[1].encoderOverride?.videoEncoder, 'auto')
  assert.equal(snapshot.presets?.length, 1)
  assert.equal(snapshot.presets?.[0].id, 'preset-1-')
  assert.equal(snapshot.presets?.[0].encoder.videoEncoder, 'qsv')
  assert.equal(snapshot.presets?.[0].destinations.length, 1) // entry without a valid id is dropped
  assert.equal(snapshot.presets?.[0].destinations[0].enhancedBroadcasting, true)
  const without = validateProject({ ...project, presets: 'garbage' })
  assert.equal(without.presets, undefined)
})

test('per-platform audio overrides round-trip with validation', () => {
  const snapshot = validateProject({ ...project,
    destinations: [
      { id: 'twitch', serverUrl: 'rtmp://live.twitch.tv/app', audioOverride: { volume: 60, mutedSources: ['music-1'] } },
      { id: 'youtube', serverUrl: 'rtmp://a.rtmp.youtube.com/live2', audioOverride: { volume: 999, mutedSources: ['a', 'a', 42] } }, // clamped, deduped by mixer; non-strings dropped
    ],
    presets: [{ id: 'p1', name: 'DMCA safe', encoder: {}, destinations: [{ id: 'twitch', enabled: true, canvas: 'main', serverUrl: 'rtmp://live.twitch.tv/app', audioOverride: { volume: 80, mutedSources: ['music-1'] } }] }],
  })
  assert.deepEqual(snapshot.destinations[0].audioOverride, { volume: 60, mutedSources: ['music-1'] })
  assert.deepEqual(snapshot.destinations[1].audioOverride, { volume: 100, mutedSources: ['a', 'a'] })
  assert.deepEqual(snapshot.presets?.[0].destinations[0].audioOverride, { volume: 80, mutedSources: ['music-1'] })
  const legacy = validateProject({ ...project, destinations: [{ id: 'twitch', serverUrl: 'rtmp://live.twitch.tv/app' }] })
  assert.equal(legacy.destinations[0].audioOverride, undefined)
})
test('OBS game_capture maps to the native game layer with exe targeting', () => {
  const result = importObsProject({ sources: [
    { name: 'Play', id: 'scene', settings: { items: [{ id: 1, name: 'Game', pos: { x: 0, y: 0 } }] } },
    { name: 'Game', id: 'game_capture', settings: { window: 'My Game:GLFW30:game.exe', mode: 'window', cx: 1920, cy: 1080 } },
  ] }, {})
  const layer = result.project.scenes[0].layers[0]
  assert.equal(layer.type, 'game')
  assert.equal(layer.gameTitle, 'My Game')
  assert.equal(layer.gameExe, 'game.exe')
  assert.equal(layer.sourceId, undefined)
  assert.ok(result.report.some((line) => /game capture/.test(line)))
})
test('OBS any_fullscreen game capture follows whichever game is in front', () => {
  const result = importObsProject({ sources: [
    { name: 'Play', id: 'scene', settings: { items: [{ id: 1, name: 'Any' }] } },
    { name: 'Any', id: 'game_capture', settings: { mode: 'any_fullscreen' } },
  ] }, {})
  assert.equal(result.project.scenes[0].layers[0].gameAnyFullscreen, true)
})
test('game capture layers survive export and import with their targeting', () => {
  const exported = createProject({
    name: 'Game night', activeSceneId: 'main',
    scenes: [{ id: 'main', name: 'Main', layers: [
      { id: 'game', type: 'game', name: 'Game', x: 0, y: 0, width: 1920, height: 1080, gameTitle: 'My Game', gameExe: 'game.exe' },
      { id: 'any', type: 'game', name: 'Any fullscreen', x: 0, y: 0, width: 1920, height: 1080, gameAnyFullscreen: true },
    ] }],
    encoder: project.encoder, destinations: project.destinations, sources: [],
  })
  const roundTripped = validateProject(exported)
  assert.equal(roundTripped.scenes[0].layers[0].gameTitle, 'My Game')
  assert.equal(roundTripped.scenes[0].layers[0].gameExe, 'game.exe')
  assert.equal(roundTripped.scenes[0].layers[1].gameAnyFullscreen, true)
})
test('VOD-track exclusion survives export (mixVod is not silently reset)', () => {
  const exported = createProject({
    name: 'VOD mix', activeSceneId: 'main', scenes: project.scenes,
    encoder: project.encoder, destinations: project.destinations,
    sources: [{ id: 'music-1', type: 'audio', volume: 100, muted: false, monitor: false, mixMain: true, mixVertical: true, mixVod: false, filters: {} }],
  })
  assert.equal(exported.audio[0].mixVod, false)
})
