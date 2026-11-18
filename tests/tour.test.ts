import assert from 'node:assert/strict'
import test from 'node:test'
import { TOUR_STEPS, placeTooltip, spotlightRect } from '../src/tour.ts'

const viewport = { width: 1600, height: 900 }
const tip = { width: 340, height: 200 }

test('every tour step has content and known targets are unique', () => {
  assert.ok(TOUR_STEPS.length >= 10, 'tour should cover the whole studio')
  for (const step of TOUR_STEPS) {
    assert.ok(step.title.length > 3, `${step.id} needs a title`)
    assert.ok(step.body.length > 40, `${step.id} needs a useful explanation`)
  }
  const targets = TOUR_STEPS.map((step) => step.target).filter(Boolean)
  assert.equal(new Set(targets).size, targets.length, 'data-tour targets must be unique')
  assert.equal(TOUR_STEPS[0].target, null, 'tour opens with a centered welcome card')
  assert.equal(TOUR_STEPS[TOUR_STEPS.length - 1].target, null, 'tour closes with a centered wrap-up card')
})

test('spotlightRect pads the target and clamps to the viewport', () => {
  const rect = spotlightRect({ top: 100, left: 200, width: 300, height: 150 }, 8, viewport)
  assert.deepEqual(rect, { top: 92, left: 192, width: 316, height: 166 })
})

test('spotlightRect never escapes the viewport edges', () => {
  const edge = spotlightRect({ top: 2, left: 3, width: 60, height: 40 }, 8, viewport)
  assert.equal(edge.top, 0)
  assert.equal(edge.left, 0)
  const far = spotlightRect({ top: 890, left: 1590, width: 50, height: 50 }, 8, viewport)
  assert.equal(far.top + far.height, 900)
  assert.equal(far.left + far.width, 1600)
})

test('placeTooltip prefers below the target when there is room', () => {
  const target = { top: 60, left: 600, width: 400, height: 60 }
  const placed = placeTooltip(target, tip, viewport, 'bottom')
  assert.equal(placed.placement, 'bottom')
  assert.equal(placed.top, 60 + 60 + 14)
})

test('placeTooltip flips above when the target is near the bottom', () => {
  const target = { top: 820, left: 600, width: 400, height: 60 }
  const placed = placeTooltip(target, tip, viewport, 'bottom')
  assert.equal(placed.placement, 'top')
  assert.equal(placed.top, 820 - 200 - 14)
})

test('placeTooltip falls back to a side when neither top nor bottom fits', () => {
  // Tall target filling most of the viewport height, room on the right.
  const target = { top: 60, left: 100, width: 400, height: 780 }
  const placed = placeTooltip(target, tip, viewport, 'bottom')
  assert.equal(placed.placement, 'right')
  assert.equal(placed.left, 100 + 400 + 14)
})

test('placeTooltip centers and clamps horizontally', () => {
  // Target hugging the right edge: centered tooltip would overflow.
  const target = { top: 60, left: 1400, width: 190, height: 60 }
  const placed = placeTooltip(target, tip, viewport, 'bottom')
  assert.ok(placed.left + tip.width <= viewport.width - 12, 'tooltip stays inside the viewport')
  // Side placements center vertically on the target.
  const side = placeTooltip({ top: 400, left: 100, width: 200, height: 300 }, tip, viewport, 'left')
  assert.equal(side.top, 400 + 150 - 100)
})

test('placeTooltip always returns an in-viewport position, even when nothing fits', () => {
  const huge = { top: 0, left: 0, width: 1600, height: 900 }
  const placed = placeTooltip(huge, tip, viewport, 'bottom')
  assert.ok(placed.top >= 12 && placed.top + tip.height <= viewport.height - 12)
  assert.ok(placed.left >= 12 && placed.left + tip.width <= viewport.width - 12)
})
