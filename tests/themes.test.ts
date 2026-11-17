import assert from 'node:assert/strict'
import test from 'node:test'
import { themePacks } from '../src/themes.ts'

const hex = /^#[0-9a-f]{6}$/i

test('every pack has three scenes with unique layer ids', () => {
  assert.equal(themePacks.length, 5)
  for (const pack of themePacks) {
    assert.equal(pack.scenes.length, 3, pack.id)
    assert.deepEqual(pack.scenes.map((s) => s.id), ['main', 'starting', 'chatting'], pack.id)
    for (const scene of pack.scenes) {
      const ids = scene.layers.map((layer) => layer.id)
      assert.equal(new Set(ids).size, ids.length, `${pack.id}/${scene.id} duplicate layer ids`)
      assert.ok(ids.length >= 3, `${pack.id}/${scene.id} needs content`)
    }
  }
})

test('palette colors are valid hex and layers stay on the 1080p canvas', () => {
  for (const pack of themePacks) {
    for (const value of Object.values(pack.palette)) assert.match(value, hex, `${pack.id} palette`)
    assert.match(pack.scenes[0].background, hex)
    for (const scene of pack.scenes) {
      for (const layer of scene.layers) {
        assert.ok(layer.x >= 0 && layer.y >= 0, `${pack.id}/${scene.id}/${layer.id} off-canvas origin`)
        assert.ok(layer.x + layer.width <= 1920 && layer.y + layer.height <= 1080, `${pack.id}/${scene.id}/${layer.id} overflows`)
        if (layer.textColor) assert.match(layer.textColor, hex)
        if (layer.backgroundColor) assert.match(layer.backgroundColor, hex)
      }
    }
  }
})

test('main scene keeps functional widgets: camera, chat, alerts', () => {
  for (const pack of themePacks) {
    const types = pack.scenes[0].layers.map((layer) => layer.type)
    assert.ok(types.includes('camera'), pack.id)
    assert.ok(types.includes('chat'), pack.id)
    assert.ok(types.includes('alert'), pack.id)
    const camera = pack.scenes[0].layers.find((layer) => layer.type === 'camera')
    assert.equal(camera?.sourceId, 'camera-1', `${pack.id} camera must reference the default source`)
  }
})
