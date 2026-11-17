import assert from 'node:assert/strict'
import test from 'node:test'
import { YouTubeChatClient } from '../native/platforms.mjs'

function collect() {
  const events = { statuses: [], messages: [], alerts: [] }
  const client = new YouTubeChatClient({
    onStatus: (s) => events.statuses.push(s),
    onMessage: (m) => events.messages.push(m),
    onAlert: (m) => events.alerts.push(m),
  })
  return { client, events }
}

const baseItem = {
  id: 'msg-1',
  snippet: { type: 'textMessageEvent', publishedAt: '2026-11-17T12:00:00Z', textMessageDetails: { messageText: 'hello chat' } },
  authorDetails: { displayName: 'ViewerOne' },
}

test('text messages map to chat messages', () => {
  const { client, events } = collect()
  client.handleItem(baseItem)
  assert.equal(events.messages.length, 1)
  assert.equal(events.alerts.length, 0)
  const message = events.messages[0]
  assert.equal(message.platform, 'youtube')
  assert.equal(message.author, 'ViewerOne')
  assert.equal(message.text, 'hello chat')
  assert.equal(message.kind, 'message')
  assert.equal(message.timestamp, Date.parse('2026-11-17T12:00:00Z'))
})

test('super chat maps to a cheer message plus an alert with the amount', () => {
  const { client, events } = collect()
  client.handleItem({
    ...baseItem,
    id: 'sc-1',
    snippet: {
      type: 'superChatEvent',
      publishedAt: '2026-11-17T12:01:00Z',
      displayMessage: 'great stream',
      superChatDetails: { amountMicros: '5000000', amountDisplayString: '$5.00' },
    },
  })
  assert.equal(events.messages.length, 1)
  assert.equal(events.alerts.length, 1)
  assert.equal(events.messages[0].kind, 'cheer')
  assert.equal(events.messages[0].amount, 5)
  assert.match(events.alerts[0].text, /\$5\.00/)
})

test('membership events map to subscription alerts', () => {
  const { client, events } = collect()
  client.handleItem({
    ...baseItem,
    id: 'mem-1',
    snippet: { type: 'newSponsorEvent', publishedAt: '2026-11-17T12:02:00Z', displayMessage: 'ViewerOne became a member' },
  })
  assert.equal(events.messages.length, 1)
  assert.equal(events.alerts.length, 1)
  assert.equal(events.messages[0].kind, 'subscription')
})

test('connect validates the token and video ID without network', async () => {
  const { client } = collect()
  await assert.rejects(() => client.connect({ token: '' }), /access token/)
  await assert.rejects(() => client.connect({ token: 'x', videoId: 'not-an-id' }), /video ID/)
  assert.equal(client.active, false)
})
