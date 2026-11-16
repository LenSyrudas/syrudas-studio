import assert from 'node:assert/strict'
import { test } from 'node:test'
import { replayBytes, trimReplayBuffer, MAX_REPLAY_BYTES } from '../src/replayBuffer.ts'

const chunk = (timestamp: number, size = 10) => ({ timestamp, blob: new Blob([new Uint8Array(size)]) })

test('replay ring retains the WebM header while removing old media chunks', () => {
  const kept = trimReplayBuffer([chunk(1_000), chunk(5_000), chunk(9_000)], 10_000, 5)
  assert.deepEqual(kept.map((item) => item.timestamp), [1_000, 5_000, 9_000])
})

test('replay ring includes the header in its byte cap without splitting a chunk', () => {
  const kept = trimReplayBuffer([chunk(1_000, 50), chunk(2_000, 60), chunk(3_000, 40)], 4_000, 30, 100)
  assert.deepEqual(kept.map((item) => item.timestamp), [1_000, 3_000])
  assert.equal(replayBytes(kept), 90)
  assert.deepEqual(trimReplayBuffer([chunk(1_000, 101)], 4_000, 30, 100), [])
})

test('duration and storage limits are bounded without expiring the WebM header', () => {
  assert.equal(trimReplayBuffer([chunk(1_000)], 400_000, 100_000).length, 1)
  assert.ok(MAX_REPLAY_BYTES <= 512 * 1024 * 1024)
})
