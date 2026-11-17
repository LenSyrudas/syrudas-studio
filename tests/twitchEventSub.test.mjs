import assert from 'node:assert/strict'
import test from 'node:test'
import { TwitchEventSubClient } from '../native/platforms.mjs'

function collect() {
  const events = { statuses: [], alerts: [] }
  const client = new TwitchEventSubClient({
    onStatus: (s) => events.statuses.push(s),
    onAlert: (m) => events.alerts.push(m),
  })
  return { client, events }
}

test('follow notifications become follow alerts', () => {
  const { client, events } = collect()
  client.handleFrame({
    metadata: { message_type: 'notification', message_id: 'm-1', message_timestamp: '2026-11-17T12:00:00Z' },
    payload: { subscription: { type: 'channel.follow' }, event: { user_name: 'NewFan' } },
  })
  assert.equal(events.alerts.length, 1)
  const alert = events.alerts[0]
  assert.equal(alert.platform, 'twitch')
  assert.equal(alert.kind, 'follow')
  assert.equal(alert.author, 'NewFan')
  assert.match(alert.text, /followed/)
  client.disconnect()
})

test('session welcome stores the session id and subscribes', () => {
  const { client } = collect()
  let subscribed = false
  client.subscribeFollows = async () => { subscribed = true }
  client.handleFrame({
    metadata: { message_type: 'session_welcome' },
    payload: { session: { id: 'sess-123', keepalive_timeout_seconds: 10 } },
  })
  assert.equal(client.sessionId, 'sess-123')
  client.disconnect()
  return new Promise((resolve) => setImmediate(() => { assert.equal(subscribed, true); resolve() }))
})

test('revocation disables the client with an error status', () => {
  const { client, events } = collect()
  client.active = true
  client.handleFrame({ metadata: { message_type: 'revocation' }, payload: {} })
  assert.equal(client.active, false)
  assert.equal(events.statuses.at(-1).state, 'error')
})

test('connect validates credentials without opening a socket', async () => {
  const { client } = collect()
  await assert.rejects(() => client.connect({ token: '', clientId: 'x', broadcasterId: '1' }), /Client ID/)
  await assert.rejects(() => client.connect({ token: 'x', clientId: 'x', broadcasterId: 'abc' }), /broadcaster ID/)
  assert.equal(client.active, false)
})

test('keepalives and unknown notifications are ignored', () => {
  const { client, events } = collect()
  client.handleFrame({ metadata: { message_type: 'session_keepalive' }, payload: {} })
  client.handleFrame({
    metadata: { message_type: 'notification', message_id: 'm-2' },
    payload: { subscription: { type: 'channel.raid' }, event: {} },
  })
  assert.equal(events.alerts.length, 0)
  client.disconnect()
})
