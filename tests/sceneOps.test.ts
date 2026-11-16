import assert from 'node:assert/strict'
import test from 'node:test'
import { deleteSceneFromList, renameSceneInList, reorderSceneInList } from '../src/sceneOps.ts'
import type { Scene } from '../src/types/studio.ts'

const scene = (id: string, name = id): Scene => ({ id, name, background: '#111820', layers: [] })
const three = () => [scene('a'), scene('b'), scene('c')]

test('rename trims and renames the matching scene only', () => {
  const result = renameSceneInList(three(), 'b', '  Gameplay  ')
  assert.equal(result[1].name, 'Gameplay')
  assert.equal(result[0].name, 'a')
  assert.equal(result[2].name, 'c')
})

test('rename rejects empty names and unknown ids', () => {
  const list = three()
  assert.equal(renameSceneInList(list, 'b', '   '), list)
  assert.equal(renameSceneInList(list, 'missing', 'New'), list)
})

test('delete removes the scene but never the last one', () => {
  const result = deleteSceneFromList(three(), 'b')
  assert.deepEqual(result?.map((item) => item.id), ['a', 'c'])
  assert.equal(deleteSceneFromList([scene('only')], 'only'), null)
  assert.equal(deleteSceneFromList(three(), 'missing'), null)
})

test('reorder moves a scene up and down with clamping at the edges', () => {
  assert.deepEqual(reorderSceneInList(three(), 'b', -1).map((item) => item.id), ['b', 'a', 'c'])
  assert.deepEqual(reorderSceneInList(three(), 'b', 1).map((item) => item.id), ['a', 'c', 'b'])
  const list = three()
  assert.equal(reorderSceneInList(list, 'a', -1), list)
  assert.equal(reorderSceneInList(list, 'c', 1), list)
  assert.equal(reorderSceneInList(list, 'missing', 1), list)
})
