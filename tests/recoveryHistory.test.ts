import assert from 'node:assert/strict'
import test from 'node:test'
import type { DestinationHealth } from '../src/types/native'
import {
  createRecoverySession,
  formatRecoveryDuration,
  getRecoverySummary,
  readRecoverySessions,
  recordDestinationHealth,
} from '../src/recoveryHistory.ts'

const health = (state: DestinationHealth['state'], attempt = 1, nextRetryAt?: number): DestinationHealth => ({
  id: 'twitch', name: 'Twitch', state, attempt, nextRetryAt, lastError: state === 'live' ? undefined : 'Connection lost',
})

test('records one outage, actual retry attempts, recovery, and downtime without duplicates', () => {
  let session = createRecoverySession([{ id: 'twitch', name: 'Twitch' }], 1_000, 'session-a')
  for (const [status, now] of [
    [health('connecting'), 1_100],
    [health('live'), 1_500],
    [health('reconnecting', 1, 6_000), 4_000],
    [health('reconnecting', 1, 6_000), 4_100],
    [health('reconnecting', 2), 6_000],
    [health('reconnecting', 2), 6_100],
    [health('live'), 8_000],
    [health('live'), 8_100],
  ] as const) session = recordDestinationHealth(session, status, now)

  const destination = session.destinations[0]
  assert.deepEqual(destination.events.map((event) => event.type), ['disconnected', 'retry', 'recovered'])
  assert.equal(destination.events[1].attempt, 2)
  assert.equal(destination.events[2].downtimeMs, 4_000)
  assert.deepEqual(getRecoverySummary(destination, undefined, 10_000), {
    disconnects: 1, retries: 1, recoveries: 1, downtimeMs: 4_000, active: false, unresolvedAtStop: false,
  })
})

test('records an initial connection failure and manual reconnect', () => {
  let session = createRecoverySession([{ id: 'twitch', name: 'Twitch' }], 0, 'session-b')
  session = recordDestinationHealth(session, health('connecting'), 100)
  session = recordDestinationHealth(session, health('offline'), 500)
  assert.equal(session.destinations[0].events[0].automatic, false)
  assert.equal(getRecoverySummary(session.destinations[0], undefined, 2_500).downtimeMs, 2_000)
  assert.equal(getRecoverySummary(session.destinations[0], undefined, 2_500).active, true)
  assert.equal(getRecoverySummary(session.destinations[0], 3_000).downtimeMs, 2_500)
  assert.equal(getRecoverySummary(session.destinations[0], 3_000).unresolvedAtStop, true)
})

test('accumulates multiple outages and ignores states unrelated to recovery', () => {
  let session = createRecoverySession([{ id: 'twitch', name: 'Twitch' }], 0, 'session-c')
  session = recordDestinationHealth(session, health('reconnecting', 1, 2_000), 1_000)
  session = recordDestinationHealth(session, health('reconnecting', 2), 2_000)
  session = recordDestinationHealth(session, health('live'), 3_000)
  session = recordDestinationHealth(session, health('stopping'), 4_000)
  session = recordDestinationHealth(session, health('stopped'), 4_100)
  session = recordDestinationHealth(session, health('offline'), 5_000)
  const summary = getRecoverySummary(session.destinations[0], 7_000)
  assert.equal(summary.disconnects, 2)
  assert.equal(summary.retries, 1)
  assert.equal(summary.recoveries, 1)
  assert.equal(summary.downtimeMs, 4_000)
})

test('formats durations and safely restores completed sessions', () => {
  assert.equal(formatRecoveryDuration(820), '820 ms')
  assert.equal(formatRecoveryDuration(4_000), '4.0 s')
  assert.equal(formatRecoveryDuration(64_000), '1m 04s')
  assert.equal(formatRecoveryDuration(3_664_000), '1h 01m 04s')
  assert.deepEqual(readRecoverySessions('{broken'), [])
  const session = createRecoverySession([{ id: 'twitch', name: 'Twitch' }], 10, 'persisted')
  const restored = readRecoverySessions(JSON.stringify([session]))
  assert.equal(restored.length, 1)
  assert.equal(restored[0].id, 'persisted')
  assert.ok(restored[0].endedAt)
})
