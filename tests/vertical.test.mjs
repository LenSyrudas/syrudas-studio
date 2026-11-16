import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeResolution } from '../native/encoder.mjs'

test('landscape resolutions stay supported', () => {
  for (const resolution of ['3840x2160', '2560x1440', '1920x1080', '1280x720']) {
    const { width, height } = normalizeResolution(resolution)
    assert.ok(width > height)
  }
})

test('portrait resolutions power the vertical track', () => {
  for (const resolution of ['2160x3840', '1440x2560', '1080x1920', '720x1280']) {
    const { width, height } = normalizeResolution(resolution)
    assert.ok(height > width)
  }
  assert.deepEqual(normalizeResolution('1080x1920'), { width: 1080, height: 1920, resolution: '1080x1920' })
})

test('unsupported resolutions are rejected', () => {
  for (const resolution of ['1080x1080', '1920x1920', '640x480', 'abc', '1920x1080;rm -rf']) {
    assert.throws(() => normalizeResolution(resolution), /Unsupported output resolution/)
  }
})
