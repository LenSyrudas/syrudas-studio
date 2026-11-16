import assert from 'node:assert/strict'
import test from 'node:test'
import { finishNativeCapture } from '../src/lib/nativeShutdown.ts'

test('native stop is requested before a blocked delivery queue settles', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let stopCalled = false
  const never = new Promise(() => {})
  const stopping = finishNativeCapture(never, async () => {
    stopCalled = true
    return { ok: true }
  })
  assert.equal(stopCalled, true)
  t.mock.timers.tick(5000)
  assert.deepEqual(await stopping, { ok: true })
})

test('a completed delivery queue finalizes without waiting for the timeout', async () => {
  const result = await finishNativeCapture(Promise.resolve(), async () => ({ ok: true, finalized: true }))
  assert.deepEqual(result, { ok: true, finalized: true })
})
